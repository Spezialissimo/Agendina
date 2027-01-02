import {
  DRAWER_EDGES,
  MIN_PANE_SIZE,
  setNodeSplitSizes,
  treesOf,
  type Edge,
  type GroupNode,
  type Layout,
  type LayoutNode,
  type NotePanel,
  type Panel,
  type PanelNode,
  type SplitNode,
} from './layout.ts'

export type LayoutProblem = 'no-editable-page' | 'duplicate-page'

/**
 * What a panel shows: a page (its kind and distance from the focused day), the calendar, the notes
 * browser or a pinned note.
 */
export type PanelContent =
  | Pick<NotePanel, 'kind' | 'offset'>
  | { kind: 'calendar' }
  | { kind: 'notesBrowser' }
  | { kind: 'pinnedNote'; noteKey: string }

export function panelContent(panel: Panel): PanelContent {
  if (panel.type === 'note') return { kind: panel.kind, offset: panel.offset }
  if (panel.type === 'pinnedNote') return { kind: panel.type, noteKey: panel.noteKey }
  return { kind: panel.type }
}

function panelWith(content: PanelContent): Panel {
  if ('offset' in content) return { type: 'note', kind: content.kind, offset: content.offset }
  if (content.kind === 'pinnedNote') return { type: content.kind, noteKey: content.noteKey }
  return { type: content.kind }
}

/** The panels of a tree, in reading order. */
function panelsIn(layout: LayoutNode): PanelNode[] {
  return layout.type === 'panel' ? [layout] : layout.children.flatMap((c) => panelsIn(c.node))
}

/**
 * Why a layout cannot be used, if so. A layout needs a page of the selected day or week to write in
 * (offset 0), and shows each page, the calendar, the notes browser and each pinned note once: a note
 * must never have two editors.
 */
export function layoutProblems(layout: Layout): LayoutProblem[] {
  const shown = panelsOf(layout).map(({ panel }) => contentKey(panelContent(panel)))
  const problems: LayoutProblem[] = []
  if (!shown.some((key) => key.endsWith(':0'))) problems.push('no-editable-page')
  if (new Set(shown).size !== shown.length) problems.push('duplicate-page')
  return problems
}

/** How a group lays out its pages: a split or an accordion, side by side or stacked. */
export interface Arrangement {
  type: GroupNode['type']
  direction: 'row' | 'column'
}

/**
 * Returns a copy of `layout` where group `groupId` is laid out as `arrangement`; its id,
 * children and sizes are kept. Throws when there is no such group.
 */
function arrangeGroupIn(layout: LayoutNode, groupId: string, arrangement: Arrangement): LayoutNode {
  const group = groupsIn(layout).find((g) => g.id === groupId)
  if (group === undefined) throw new Error(`Layout has no group "${groupId}"`)
  const { type, direction } = arrangement
  // An accordion, having no splitters, may have kept a size too small for a split.
  return replaceGroup(layout, groupId, withMinimumSizes({ ...group, type, direction }))
}

/** Returns a copy of `layout` where the panel `panelId` shows `content`. */
function setPanelContentIn(layout: LayoutNode, panelId: string, content: PanelContent): LayoutNode {
  return replacePanel(layout, panelId, (panel) => ({
    ...panel,
    panel: panelWith(content),
  }))
}

/** A side of a page: where another page goes, or the way the page moves. */
export type PanelSide = 'left' | 'right' | 'top' | 'bottom'

const axisOf = (side: PanelSide): SplitNode['direction'] =>
  side === 'left' || side === 'right' ? 'row' : 'column'

const placeOf = (side: PanelSide) => (side === 'left' || side === 'top' ? 'before' : 'after')

/**
 * Returns a copy of `layout` with a new page on `side` of the panel `panelId`. The two share the
 * space the panel had. The new page shows the day or week to write in if the layout has none,
 * else the nearest day not shown yet.
 */
function addPanelIn(
  layout: LayoutNode,
  panelId: string,
  side: PanelSide,
  others: LayoutNode[],
): LayoutNode {
  requirePanel(layout, panelId)
  const added: PanelNode = {
    type: 'panel',
    id: freeId([layout, ...others], 'panel'),
    panel: { type: 'note', ...freeContent([layout, ...others]) },
  }
  return insertNextTo(layout, panelId, added, axisOf(side), placeOf(side), others)
}

/**
 * Returns a copy of `layout` where the panel `panelId` is one step further towards `side`:
 * - past its neighbour on that side (a page or a whole group), each keeping its size;
 * - or, when its group is in the way, out of the group, between it and the neighbour;
 * - or, with nothing on that side, across the whole edge of the screen.
 * Throws when the page is at that edge already.
 */
function shiftPanelIn(
  layout: LayoutNode,
  panelId: string,
  side: PanelSide,
  others: LayoutNode[],
): LayoutNode {
  const moved = panelsIn(layout).find((p) => p.id === panelId)
  if (moved === undefined) throw new Error(`Layout has no panel "${panelId}"`)
  const axis = axisOf(side)
  const step = placeOf(side) === 'after' ? 1 : -1
  const path = pathTo(layout, panelId)

  // The nearest group laid out along the way that has something on that side.
  for (let depth = path.length - 1; depth >= 0; depth--) {
    const level = path[depth]
    if (level === undefined) break
    const { group: around, index } = level
    const neighbour = around.children[index + step]
    const self = around.children[index]
    if (around.direction !== axis || neighbour === undefined || self === undefined) continue
    // The page itself, or groups with nothing else in them (the API allows those).
    if (panelsIn(self.node).length === 1) {
      const children = [...around.children]
      children[index] = neighbour
      children[index + step] = self
      return replaceGroup(layout, around.id, { ...around, children })
    }
    // Its branch holds other pages too, so it stays when the page leaves.
    const rest = removePanelIn(layout, panelId)
    const group = groupsIn(rest).find((g) => g.id === around.id)
    const branch = group?.children[index]
    if (group === undefined || branch === undefined) {
      throw new Error(`Group "${around.id}" lost its branch when the page left it`)
    }
    const halves: GroupNode['children'] = [
      { node: branch.node, size: branch.size / 2 },
      { node: moved, size: branch.size / 2 },
    ]
    if (step < 0) halves.reverse()
    return replaceGroup(
      rest,
      group.id,
      withMinimumSizes({ ...group, children: group.children.toSpliced(index, 1, ...halves) }),
    )
  }

  // Nothing on that side. Unless every group on the way runs in that direction, the page is
  // not across the whole edge yet.
  if (path.every(({ group }) => group.direction === axis || group.children.length < 2)) {
    throw new Error('Cannot move the page further that way')
  }
  const rest = removePanelIn(layout, panelId)
  if (rest.type === 'split' && rest.direction === axis) {
    const share = 1 / (rest.children.length + 1)
    const others = rest.children.map((c) => ({ ...c, size: c.size * (1 - share) }))
    const edge = { node: moved, size: share }
    return withMinimumSizes({ ...rest, children: step > 0 ? [...others, edge] : [edge, ...others] })
  }
  return step > 0
    ? pair(freeId([rest, ...others], 'split'), axis, rest, moved)
    : pair(freeId([rest, ...others], 'split'), axis, moved, rest)
}

/**
 * Puts `added` before or after the panel `targetId`: as its neighbour in a split of the same
 * direction, else in a new split that takes the target's place. Either way the two share the
 * space the target had. `others` are the other areas, whose ids the new split must not take.
 */
function insertNextTo(
  layout: LayoutNode,
  targetId: string,
  added: PanelNode,
  direction: SplitNode['direction'],
  place: 'before' | 'after',
  others: LayoutNode[],
): LayoutNode {
  const inOrder = (target: LayoutNode): [LayoutNode, LayoutNode] =>
    place === 'before' ? [added, target] : [target, added]
  if (layout.type === 'panel') {
    return pair(freeId([layout, ...others], 'split'), direction, ...inOrder(layout))
  }

  const update = (node: GroupNode): GroupNode => {
    const index = node.children.findIndex((c) => c.node.type === 'panel' && c.node.id === targetId)
    const target = node.children[index]
    if (target === undefined) {
      return {
        ...node,
        children: node.children.map((c) =>
          c.node.type === 'panel' ? c : { ...c, node: update(c.node) },
        ),
      }
    }
    if (node.direction !== direction) {
      const inner = pair(freeId([layout, ...others], 'split'), direction, ...inOrder(target.node))
      return { ...node, children: node.children.with(index, { ...target, node: inner }) }
    }
    const halves = inOrder(target.node).map((child) => ({ node: child, size: target.size / 2 }))
    return withMinimumSizes({ ...node, children: node.children.toSpliced(index, 1, ...halves) })
  }
  return update(layout)
}

/**
 * Returns a copy of `layout` without the panel `panelId`. Its space goes to its neighbours, and a
 * group left with one page is replaced by that page.
 */
function removePanelIn(layout: LayoutNode, panelId: string): LayoutNode {
  requirePanel(layout, panelId)
  const remove = (node: LayoutNode): LayoutNode | undefined => {
    if (node.type === 'panel') return node.id === panelId ? undefined : node
    const children = node.children.flatMap((c) => {
      const kept = remove(c.node)
      return kept === undefined ? [] : [{ node: kept, size: c.size }]
    })
    if (children.length === node.children.length) return { ...node, children }
    const [only] = children
    if (only === undefined) return undefined
    if (children.length === 1) return only.node
    const total = children.reduce((sum, c) => sum + c.size, 0)
    return withMinimumSizes({
      ...node,
      children: children.map((c) => ({ ...c, size: c.size / total })),
    })
  }
  const remaining = remove(layout)
  if (remaining === undefined) throw new Error('Cannot remove the only page of a layout')
  return remaining
}

/** The groups from the top of the layout down to the panel, with the branch taken in each. */
function pathTo(layout: LayoutNode, panelId: string): { group: GroupNode; index: number }[] {
  if (layout.type === 'panel') return []
  for (const [index, child] of layout.children.entries()) {
    if (panelsIn(child.node).some((p) => p.id === panelId)) {
      return [{ group: layout, index }, ...pathTo(child.node, panelId)]
    }
  }
  return []
}

function groupsIn(layout: LayoutNode): GroupNode[] {
  return layout.type === 'panel'
    ? []
    : [layout, ...layout.children.flatMap((c) => groupsIn(c.node))]
}

function replaceGroup(layout: LayoutNode, groupId: string, replacement: GroupNode): LayoutNode {
  if (layout.type === 'panel') return layout
  if (layout.id === groupId) return replacement
  return {
    ...layout,
    children: layout.children.map((c) => ({
      ...c,
      node: replaceGroup(c.node, groupId, replacement),
    })),
  }
}

/** Names what a panel shows: two panels with the same key show the same page. */
export function contentKey(content: PanelContent): string {
  if ('offset' in content) return `${content.kind}:${String(content.offset)}`
  return content.kind === 'pinnedNote' ? `${content.kind}:${content.noteKey}` : content.kind
}

function replacePanel(
  layout: LayoutNode,
  panelId: string,
  replace: (panel: PanelNode) => LayoutNode,
): LayoutNode {
  requirePanel(layout, panelId)
  const update = (node: LayoutNode): LayoutNode => {
    if (node.type !== 'panel') {
      return { ...node, children: node.children.map((c) => ({ ...c, node: update(c.node) })) }
    }
    return node.id === panelId ? replace(node) : node
  }
  return update(layout)
}

function requirePanel(layout: LayoutNode, panelId: string): void {
  if (!panelsIn(layout).some((p) => p.id === panelId)) {
    throw new Error(`Layout has no panel "${panelId}"`)
  }
}

function pair(
  id: string,
  direction: SplitNode['direction'],
  first: LayoutNode,
  second: LayoutNode,
): SplitNode {
  return {
    type: 'split',
    id,
    direction,
    children: [
      { node: first, size: 0.5 },
      { node: second, size: 0.5 },
    ],
  }
}

/**
 * Raises the pages of a split that became too small to the floor `setSplitSizes` guarantees: the
 * minimum size, or less when the minimums of all its pages do not fit (7 pages or more); the
 * others keep their proportions. A split whose pages all have their minimum stays as it is. An
 * accordion has no splitters, so it is returned as it is.
 */
function withMinimumSizes(group: GroupNode): GroupNode {
  if (group.type === 'accordion') return group
  const sizes = group.children.map((c) => c.size)
  if (group.children.every(({ size }) => size >= MIN_PANE_SIZE)) return group
  return setNodeSplitSizes(group, group.id, sizes) as SplitNode
}

/** The page a new panel shows: a day or a week, as anything else is chosen on purpose. */
function freeContent(trees: LayoutNode[]): Pick<NotePanel, 'kind' | 'offset'> {
  const shown = new Set(trees.flatMap(panelsIn).map(({ panel }) => contentKey(panelContent(panel))))
  const free = (content: PanelContent) => !shown.has(contentKey(content))
  const editable: Pick<NotePanel, 'kind' | 'offset'>[] = [
    { kind: 'day', offset: 0 },
    { kind: 'week', offset: 0 },
  ]
  const missing = editable.find(free)
  if (missing !== undefined) return missing
  for (let distance = 1; ; distance++) {
    for (const offset of [distance, -distance]) {
      if (free({ kind: 'day', offset })) return { kind: 'day', offset }
    }
  }
}

/** The first `prefix-n` that no node of `trees` has. */
export function freeId(trees: LayoutNode[], prefix: 'panel' | 'split'): string {
  const used = new Set(trees.flatMap(idsOf))
  for (let n = 1; ; n++) {
    const id = `${prefix}-${String(n)}`
    if (!used.has(id)) return id
  }
}

function idsOf(layout: LayoutNode): string[] {
  if (layout.type === 'panel') return [layout.id]
  return [layout.id, ...layout.children.flatMap((c) => idsOf(c.node))]
}

/** The panels of a layout, in reading order: the main area, then the drawers. */
export function panelsOf(layout: Layout): PanelNode[] {
  return treesOf(layout).flatMap(panelsIn)
}

/** `layout` with `change` applied to the area that holds `has`; throws when none does. */
function inAreaOf(
  layout: Layout,
  has: (tree: LayoutNode) => boolean,
  change: (tree: LayoutNode) => LayoutNode,
  missing: string,
): Layout {
  if (has(layout.main)) return { ...layout, main: change(layout.main) }
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (drawer !== undefined && has(drawer.node)) {
      return {
        ...layout,
        drawers: { ...layout.drawers, [edge]: { ...drawer, node: change(drawer.node) } },
      }
    }
  }
  throw new Error(missing)
}

const holdsPanel = (panelId: string) => (tree: LayoutNode) =>
  panelsIn(tree).some((p) => p.id === panelId)

const inAreaOfPanel = (layout: Layout, panelId: string, change: (tree: LayoutNode) => LayoutNode) =>
  inAreaOf(layout, holdsPanel(panelId), change, `Layout has no panel "${panelId}"`)

/** The innermost group holding the page `panelId`; undefined for a page alone in its area. */
export function groupOf(layout: Layout, panelId: string): GroupNode | undefined {
  return treesOf(layout)
    .flatMap(groupsIn)
    .find((group) =>
      group.children.some(({ node }) => node.type === 'panel' && node.id === panelId),
    )
}

/**
 * Returns a copy of `layout` where group `groupId` is laid out as `arrangement`; its id,
 * children and sizes are kept. Throws when there is no such group.
 */
export function arrangeGroup(layout: Layout, groupId: string, arrangement: Arrangement): Layout {
  return inAreaOf(
    layout,
    (tree) => groupsIn(tree).some((g) => g.id === groupId),
    (tree) => arrangeGroupIn(tree, groupId, arrangement),
    `Layout has no group "${groupId}"`,
  )
}

/** Returns a copy of `layout` where the panel `panelId` shows `content`. */
export function setPanelContent(layout: Layout, panelId: string, content: PanelContent): Layout {
  return inAreaOfPanel(layout, panelId, (tree) => setPanelContentIn(tree, panelId, content))
}

const otherTrees = (layout: Layout, tree: LayoutNode) => treesOf(layout).filter((t) => t !== tree)

/** Returns a copy of `layout` with a new page on `side` of the panel `panelId`. */
export function addPanel(layout: Layout, panelId: string, side: PanelSide): Layout {
  return inAreaOfPanel(layout, panelId, (tree) =>
    addPanelIn(tree, panelId, side, otherTrees(layout, tree)),
  )
}

/**
 * Returns a copy of `layout` where the panel `panelId` is one step further towards `side`, inside
 * its own area: at the edge of a drawer's tree it throws.
 */
export function shiftPanel(layout: Layout, panelId: string, side: PanelSide): Layout {
  return inAreaOfPanel(layout, panelId, (tree) =>
    shiftPanelIn(tree, panelId, side, otherTrees(layout, tree)),
  )
}

/**
 * Returns a copy of `layout` where the panel `panelId` sits on `side` of the panel `targetId`,
 * which may be in another area. It leaves its old place as in `removePanel` and shares the
 * target's space.
 */
export function movePanel(
  layout: Layout,
  panelId: string,
  targetId: string,
  side: PanelSide,
): Layout {
  const moved = panelsOf(layout).find((p) => p.id === panelId)
  if (moved === undefined) throw new Error(`Layout has no panel "${panelId}"`)
  if (!panelsOf(layout).some((p) => p.id === targetId)) {
    throw new Error(`Layout has no panel "${targetId}"`)
  }
  if (panelId === targetId) throw new Error('Cannot move a page next to itself')
  const rest = removePanel(layout, panelId)
  return inAreaOfPanel(rest, targetId, (tree) =>
    insertNextTo(tree, targetId, moved, axisOf(side), placeOf(side), otherTrees(rest, tree)),
  )
}

/**
 * Returns a copy of `layout` without the panel `panelId`: its space goes to its neighbours, and a
 * group left with one page is replaced by that page. The last page of a drawer takes the drawer
 * with it; the last page of the main area cannot be removed.
 */
export function removePanel(layout: Layout, panelId: string): Layout {
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (
      drawer !== undefined &&
      holdsPanel(panelId)(drawer.node) &&
      panelsIn(drawer.node).length === 1
    ) {
      return withoutDrawer(layout, edge)
    }
  }
  return inAreaOfPanel(layout, panelId, (tree) => removePanelIn(tree, panelId))
}

/** Returns a copy of `layout` with the week strip switched on or off. */
export function setWeekStrip(layout: Layout, shown: boolean): Layout {
  return { ...layout, weekStrip: shown }
}

/** `layout` without the drawer on `edge`. */
export function withoutDrawer(layout: Layout, edge: Edge): Layout {
  return {
    ...layout,
    drawers: Object.fromEntries(Object.entries(layout.drawers).filter(([e]) => e !== edge)),
  }
}

/** The id and the page a drawer opens with: free over the whole layout. */
export function newPanelFor(layout: Layout): PanelNode {
  const trees = treesOf(layout)
  return {
    type: 'panel',
    id: freeId(trees, 'panel'),
    panel: { type: 'note', ...freeContent(trees) },
  }
}
