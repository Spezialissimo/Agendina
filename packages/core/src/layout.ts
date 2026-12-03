import { addDays, weekStart, type DayKey, type WeekRule } from './calendar.ts'

/**
 * What a panel shows, relative to the focused day: `note(day, -1)` is the day before,
 * `note(week, 0)` the week containing the focused day.
 */
export interface NotePanel {
  type: 'note'
  kind: 'day' | 'week'
  offset: number
}

/** A month calendar to pick a day from: always the month of the focused day at first. */
export interface CalendarPanel {
  type: 'calendar'
}

/** The days of the focused week, to pick one, with the week arrows and the month pop-up. */
export interface WeekStripPanel {
  type: 'weekStrip'
}

export type Panel = NotePanel | CalendarPanel | WeekStripPanel

export interface PanelNode {
  type: 'panel'
  id: string
  panel: Panel
}

export interface SplitNode {
  type: 'split'
  id: string
  direction: 'row' | 'column'
  /** Sizes are relative to their siblings. */
  children: { node: LayoutNode; size: number }[]
}

/** Panels of which one is open at a time; the others show as title bars. Sizes are kept only so
 * that turning it back into a split restores them. */
export interface AccordionNode {
  type: 'accordion'
  id: string
  /** 'column': bars one above the other; 'row': bars side by side (vertical). */
  direction: 'row' | 'column'
  children: { node: LayoutNode; size: number }[]
}

export type GroupNode = SplitNode | AccordionNode

/** A tree of groups whose leaves are panels. */
export type LayoutNode = PanelNode | GroupNode

export type Edge = 'top' | 'left' | 'right' | 'bottom'

/** Reading order of the drawers. */
export const DRAWER_EDGES: readonly Edge[] = ['top', 'left', 'right', 'bottom']

/** A tree of pages kept behind a strip at one edge of the pages area. */
export interface Drawer {
  node: LayoutNode
  /** Share of the pages area along the drawer's axis, between MIN and MAX_DRAWER_SIZE. */
  size: number
  /** Whether it closes when focus leaves it. */
  closeOnBlur: boolean
}

export type Drawers = Partial<Record<Edge, Drawer>>

export const MIN_DRAWER_SIZE = 0.1
export const MAX_DRAWER_SIZE = 0.45
export const DEFAULT_DRAWER_SIZE = 0.3

/** The pages area below the top bar: the main area, and up to one drawer on each edge. */
export interface Layout {
  main: LayoutNode
  drawers: Drawers
}

export function layoutOf(main: LayoutNode, drawers: Drawers = {}): Layout {
  return { main, drawers }
}

/**
 * The trees of a layout, resolved or not: the main area, then the drawers in `DRAWER_EDGES`
 * order.
 */
export function treesOf<Node>(layout: {
  main: Node
  drawers: Partial<Record<Edge, { node: Node }>>
}): Node[] {
  return [
    layout.main,
    ...DRAWER_EDGES.flatMap((edge) => {
      const drawer = layout.drawers[edge]
      return drawer === undefined ? [] : [drawer.node]
    }),
  ]
}

export interface NoteView {
  type: 'note'
  kind: 'day' | 'week'
  /** The note's key: the day, or the first day of the week. */
  key: DayKey
  /** Offset 0: the page of the selected day. Every note page is written in where it is. */
  selected: boolean
}

export interface CalendarView {
  type: 'calendar'
  /** The focused day: the calendar opens on its month and marks it. */
  focus: DayKey
}

export interface WeekStripView {
  type: 'weekStrip'
  /** The focused day: the strip shows its week and marks it. */
  focus: DayKey
}

export type PanelView = NoteView | CalendarView | WeekStripView

export type ResolvedNode =
  | { type: 'panel'; id: string; view: PanelView }
  | {
      type: 'split'
      id: string
      direction: 'row' | 'column'
      children: { node: ResolvedNode; size: number }[]
    }
  | {
      type: 'accordion'
      id: string
      direction: 'row' | 'column'
      children: { node: ResolvedNode; size: number }[]
    }

export interface ResolvedDrawer {
  node: ResolvedNode
  size: number
  closeOnBlur: boolean
}

export interface ResolvedLayout {
  main: ResolvedNode
  drawers: Partial<Record<Edge, ResolvedDrawer>>
}

export const MIN_PANE_SIZE = 0.15

/**
 * The least share of a week strip: the page keeps it no smaller than its content, which is
 * readable at any share, so it only needs to stay above 0.
 */
export const MIN_STRIP_SIZE = 0.02

/**
 * The phone's layout: the week strip on top, always there, and below it the day and the week
 * folded into an accordion, one open at a time.
 */
export const PHONE_JOURNAL: Layout = layoutOf({
  type: 'split',
  id: 'phone-journal',
  direction: 'column',
  children: [
    // As low as it can be: its content keeps it as tall as it needs.
    { size: MIN_STRIP_SIZE, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
    {
      size: 1 - MIN_STRIP_SIZE,
      node: {
        type: 'accordion',
        id: 'phone-pages',
        direction: 'column',
        children: [
          {
            size: 0.5,
            node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
          },
          {
            size: 0.5,
            node: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
          },
        ],
      },
    },
  ],
})

/** The default layout: the week strip on top, the week page on the left, the day on the right. */
export const OPEN_PLANNER: Layout = layoutOf({
  type: 'split',
  id: 'planner',
  direction: 'column',
  children: [
    // A low strip: its content keeps it as tall as it needs.
    { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
    {
      size: 0.9,
      node: {
        type: 'split',
        id: 'pages',
        direction: 'row',
        children: [
          {
            size: 0.45,
            node: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
          },
          {
            size: 0.55,
            node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
          },
        ],
      },
    },
  ],
})

export function resolveLayout(layout: Layout, focus: DayKey, rule: WeekRule): ResolvedLayout {
  const drawers: ResolvedLayout['drawers'] = {}
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (drawer !== undefined) {
      drawers[edge] = { ...drawer, node: resolveNode(drawer.node, focus, rule) }
    }
  }
  return { main: resolveNode(layout.main, focus, rule), drawers }
}

export function resolveNode(layout: LayoutNode, focus: DayKey, rule: WeekRule): ResolvedNode {
  if (layout.type === 'panel') {
    const view: PanelView =
      layout.panel.type === 'note'
        ? resolveNote(layout.panel, focus, rule)
        : { type: layout.panel.type, focus }
    return { type: 'panel', id: layout.id, view }
  }
  return {
    ...layout,
    children: layout.children.map(({ node, size }) => ({
      node: resolveNode(node, focus, rule),
      size,
    })),
  }
}

/**
 * Returns a copy of `layout` where the split `splitId` has the given sizes, as fractions that
 * add up to 1 and are at least `MIN_PANE_SIZE` each (`MIN_STRIP_SIZE` for a week strip). When
 * those minimums do not fit (7 pages or more), each is lowered to at most 1 / (2 × panes). Panes
 * above that floor keep the proportions asked for.
 */
export function setSplitSizes(layout: Layout, splitId: string, sizes: number[]): Layout {
  const holds = (tree: LayoutNode) => collectSplitIds(tree).includes(splitId)
  if (!treesOf(layout).some(holds)) throw new Error(`Layout has no split "${splitId}"`)
  const resize = (tree: LayoutNode) =>
    holds(tree) ? setNodeSplitSizes(tree, splitId, sizes) : tree
  const drawers: Drawers = {}
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (drawer !== undefined) drawers[edge] = { ...drawer, node: resize(drawer.node) }
  }
  return { main: resize(layout.main), drawers }
}

/** `setSplitSizes` for one tree. */
export function setNodeSplitSizes(tree: LayoutNode, splitId: string, sizes: number[]): LayoutNode {
  if (!collectSplitIds(tree).includes(splitId)) {
    throw new Error(`Layout has no split "${splitId}"`)
  }
  const update = (node: LayoutNode): LayoutNode => {
    if (node.type === 'panel') return node
    if (node.id !== splitId) {
      return {
        ...node,
        children: node.children.map((child) => ({ ...child, node: update(child.node) })),
      }
    }
    if (sizes.length !== node.children.length) {
      throw new Error(`Split "${splitId}" needs ${node.children.length} sizes, got ${sizes.length}`)
    }
    const fractions = clampFractions(
      sizes,
      node.children.map((child) => minimumSize(child.node)),
    )
    return {
      ...node,
      children: node.children.map((child, i) => ({ ...child, size: fractions[i] as number })),
    }
  }
  return update(tree)
}

/** The selected page of `kind` (offset 0), if the layout shows one, in any area. */
export function selectedNote(layout: ResolvedLayout, kind: NoteView['kind']): NoteView | undefined {
  for (const tree of treesOf(layout)) {
    const found = selectedInNode(tree, kind)
    if (found !== undefined) return found
  }
  return undefined
}

function selectedInNode(node: ResolvedNode, kind: NoteView['kind']): NoteView | undefined {
  if (node.type === 'panel') {
    const { view } = node
    return view.type === 'note' && view.kind === kind && view.selected ? view : undefined
  }
  for (const child of node.children) {
    const found = selectedInNode(child.node, kind)
    if (found !== undefined) return found
  }
  return undefined
}

function resolveNote(panel: NotePanel, focus: DayKey, rule: WeekRule): NoteView {
  const days = panel.kind === 'day' ? panel.offset : panel.offset * 7
  const target = addDays(focus, days)
  const key = panel.kind === 'day' ? target : weekStart(target, rule)
  return { type: 'note', kind: panel.kind, key, selected: panel.offset === 0 }
}

/** The least share of a split a node may have. */
export function minimumSize(node: LayoutNode): number {
  return node.type === 'panel' && node.panel.type === 'weekStrip' ? MIN_STRIP_SIZE : MIN_PANE_SIZE
}

/**
 * The least share each child of a split gets: its minimum size, or, when the minimums of all
 * children add up to 1 or more, at most 1 / (2 × children), so they always fit.
 */
function splitFloors(minimums: number[]): number[] {
  if (minimums.reduce((a, b) => a + b, 0) < 1) return minimums
  return minimums.map((minimum) => Math.min(minimum, 1 / (2 * minimums.length)))
}

/**
 * Normalizes sizes to fractions of 1, raising any pane below its floor (see `splitFloors`) to
 * that floor; the others keep the proportions asked for.
 */
function clampFractions(sizes: number[], minimums: number[]): number[] {
  const floors = splitFloors(minimums)
  const least = (i: number) => floors[i] ?? MIN_PANE_SIZE

  const clamped = new Set<number>()
  for (;;) {
    const free = sizes.reduce((sum, s, i) => (clamped.has(i) ? sum : sum + Math.max(s, 0)), 0)
    const remaining = 1 - [...clamped].reduce((sum, i) => sum + least(i), 0)
    const fractions = sizes.map((s, i) =>
      clamped.has(i)
        ? least(i)
        : free > 0
          ? (Math.max(s, 0) / free) * remaining
          : remaining / (sizes.length - clamped.size),
    )
    const tooSmall = fractions.findIndex((f, i) => !clamped.has(i) && f < least(i))
    if (tooSmall === -1) return fractions
    clamped.add(tooSmall)
  }
}

function collectSplitIds(layout: LayoutNode): string[] {
  if (layout.type === 'panel') return []
  const own = layout.type === 'split' ? [layout.id] : []
  return [...own, ...layout.children.flatMap((child) => collectSplitIds(child.node))]
}
