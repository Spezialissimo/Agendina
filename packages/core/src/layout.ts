import { addDays, weekStart, type DayKey, type WeekRule } from './calendar.ts'

/** Which page: a day, a week (by its first day) or a note without a date (by its key). */
export interface PageRef {
  kind: 'day' | 'week' | 'note'
  key: string
}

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

/** Any note of the tree, with its path to move around; which one is kept on the device. */
export interface NotesBrowserPanel {
  type: 'notesBrowser'
}

/** Always the same note, which may have been deleted since. */
export interface PinnedNotePanel {
  type: 'pinnedNote'
  noteKey: string
}

export type Panel = NotePanel | CalendarPanel | NotesBrowserPanel | PinnedNotePanel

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
  /** The id of the child open when nothing is remembered; without it the first. */
  initial?: string
  children: { node: LayoutNode; size: number }[]
}

export type GroupNode = SplitNode | AccordionNode

/** A tree of groups whose leaves are panels. */
export type LayoutNode = PanelNode | GroupNode

export type Edge = 'left' | 'right'

/** Reading order of the drawers. */
export const DRAWER_EDGES: readonly Edge[] = ['left', 'right']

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

/**
 * What a screen shows: in the pages area, the main area and up to one drawer on each side; and
 * whether the week strip (the days of the focused week) is on.
 */
export interface Layout {
  weekStrip: boolean
  main: LayoutNode
  drawers: Drawers
}

export function layoutOf(main: LayoutNode, drawers: Drawers = {}, weekStrip = true): Layout {
  return { weekStrip, main, drawers }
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

export interface NotesBrowserView {
  type: 'notesBrowser'
}

export interface PinnedNoteView {
  type: 'pinnedNote'
  noteKey: string
}

export type PanelView = NoteView | CalendarView | NotesBrowserView | PinnedNoteView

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
      initial?: string
      children: { node: ResolvedNode; size: number }[]
    }

export interface ResolvedDrawer {
  node: ResolvedNode
  size: number
  closeOnBlur: boolean
}

export interface ResolvedLayout {
  weekStrip: boolean
  main: ResolvedNode
  drawers: Partial<Record<Edge, ResolvedDrawer>>
}

export const MIN_PANE_SIZE = 0.15

/** The phone's layout: the notes, the day and the week in an accordion, one open at a time. */
export const PHONE_JOURNAL: Layout = layoutOf({
  type: 'accordion',
  id: 'phone-pages',
  direction: 'column',
  initial: 'day',
  children: [
    { size: 0.5, node: { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } } },
    {
      size: 0.5,
      node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
    },
    {
      size: 0.5,
      node: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
    },
  ],
})

/** The default layout: the week page on the left, the day on the right. */
export const OPEN_PLANNER: Layout = layoutOf({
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
})

export function resolveLayout(layout: Layout, focus: DayKey, rule: WeekRule): ResolvedLayout {
  const drawers: ResolvedLayout['drawers'] = {}
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (drawer !== undefined) {
      drawers[edge] = { ...drawer, node: resolveNode(drawer.node, focus, rule) }
    }
  }
  return { weekStrip: layout.weekStrip, main: resolveNode(layout.main, focus, rule), drawers }
}

export function resolveNode(layout: LayoutNode, focus: DayKey, rule: WeekRule): ResolvedNode {
  if (layout.type === 'panel') {
    return { type: 'panel', id: layout.id, view: resolvePanel(layout.panel, focus, rule) }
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
 * add up to 1 and are at least `MIN_PANE_SIZE` each. When those minimums do not fit (7 pages or
 * more), each is lowered to at most 1 / (2 × panes). Panes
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
  return { ...layout, main: resize(layout.main), drawers }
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
    const fractions = clampFractions(sizes)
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

function resolvePanel(panel: Panel, focus: DayKey, rule: WeekRule): PanelView {
  switch (panel.type) {
    case 'note':
      return resolveNote(panel, focus, rule)
    case 'calendar':
      return { type: 'calendar', focus }
    case 'notesBrowser':
      return { type: 'notesBrowser' }
    case 'pinnedNote':
      return { type: 'pinnedNote', noteKey: panel.noteKey }
  }
}

function resolveNote(panel: NotePanel, focus: DayKey, rule: WeekRule): NoteView {
  const days = panel.kind === 'day' ? panel.offset : panel.offset * 7
  const target = addDays(focus, days)
  const key = panel.kind === 'day' ? target : weekStart(target, rule)
  return { type: 'note', kind: panel.kind, key, selected: panel.offset === 0 }
}

/**
 * Normalizes sizes to fractions of 1, raising any pane below the floor to it; the others keep the
 * proportions asked for. The floor is `MIN_PANE_SIZE`, or, when that many minimums add up to 1 or
 * more, at most 1 / (2 × panes), so they always fit.
 */
function clampFractions(sizes: number[]): number[] {
  const least =
    sizes.length * MIN_PANE_SIZE < 1
      ? MIN_PANE_SIZE
      : Math.min(MIN_PANE_SIZE, 1 / (2 * sizes.length))

  const clamped = new Set<number>()
  for (;;) {
    const free = sizes.reduce((sum, s, i) => (clamped.has(i) ? sum : sum + Math.max(s, 0)), 0)
    const remaining = 1 - clamped.size * least
    const fractions = sizes.map((s, i) =>
      clamped.has(i)
        ? least
        : free > 0
          ? (Math.max(s, 0) / free) * remaining
          : remaining / (sizes.length - clamped.size),
    )
    const tooSmall = fractions.findIndex((f, i) => !clamped.has(i) && f < least)
    if (tooSmall === -1) return fractions
    clamped.add(tooSmall)
  }
}

function collectSplitIds(layout: LayoutNode): string[] {
  if (layout.type === 'panel') return []
  const own = layout.type === 'split' ? [layout.id] : []
  return [...own, ...layout.children.flatMap((child) => collectSplitIds(child.node))]
}
