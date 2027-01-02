import {
  CLOSED_BAR_SHARE,
  isPage,
  openChildId,
  type OpenChildren,
  type PageAt,
} from './accordions.ts'
import {
  DRAWER_EDGES,
  type Edge,
  type NotesBrowserView,
  type NoteView,
  type PinnedNoteView,
  type ResolvedLayout,
  type ResolvedNode,
} from './layout.ts'

export type Direction = 'left' | 'right' | 'up' | 'down'

/** A panel's place on screen, as fractions of the pages area. */
interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** A panel with a page to write in: a day, a week, the notes browser or a pinned note. */
export interface PagePanel {
  panel: string
  view: NoteView | NotesBrowserView | PinnedNoteView
}

interface PlacedPage extends PagePanel {
  rect: Rect
}

/** Share of the pages area a closed drawer's strip takes; the pages in it are reached past it. */
export const DRAWER_STRIP_SHARE = 0.02

// Fractions from sizes are not exact: panels that touch may be a rounding error apart.
const EPSILON = 1e-9

/**
 * The page next to page `from` in `direction` on screen, if there is one: the nearest page
 * on that side that is level with it, the one overlapping it most when several are as near.
 * Panels without a page to write in (the calendar) are passed over. A closed accordion child
 * counts as its bar, so its pages can be reached too; so does a closed drawer (its strip), unless
 * its edge is in `openDrawers`.
 */
export function pageInDirection(
  layout: ResolvedLayout,
  from: PageAt,
  direction: Direction,
  open: OpenChildren = {},
  openDrawers: readonly Edge[] = [],
): PagePanel | undefined {
  const pages = placeAllPages(layout, open, openDrawers)
  const start = pages.find(({ panel, view }) => isPage(from)({ id: panel, view }))
  if (start === undefined) return undefined

  let best: { page: PlacedPage; gap: number; overlap: number } | undefined
  for (const page of pages) {
    if (page === start) continue
    const gap = gapTowards(start.rect, page.rect, direction)
    const overlap = levelOverlap(start.rect, page.rect, direction)
    if (gap < -EPSILON || overlap <= EPSILON) continue
    // Pages come in reading order, so on a tie the first (top, left) one stays.
    if (
      best === undefined ||
      gap < best.gap - EPSILON ||
      (gap <= best.gap + EPSILON && overlap > best.overlap + EPSILON)
    )
      best = { page, gap, overlap }
  }
  return best && { panel: best.page.panel, view: best.page.view }
}

/** The first page in `node`, in reading order. */
export function firstPage(node: ResolvedNode): PagePanel | undefined {
  if (node.type === 'panel') return pagePanel(node)
  for (const child of node.children) {
    const found = firstPage(child.node)
    if (found !== undefined) return found
  }
  return undefined
}

function pagePanel({ id, view }: Extract<ResolvedNode, { type: 'panel' }>): PagePanel | undefined {
  return view.type === 'calendar' ? undefined : { panel: id, view }
}

/**
 * Every area's pages. The drawers are at the sides, the main area between them. A closed drawer's
 * pages are placed as if it were open, moved outwards so that its inner side is on the edge of the
 * pages area.
 */
function placeAllPages(
  layout: ResolvedLayout,
  open: OpenChildren,
  openDrawers: readonly Edge[],
): PlacedPage[] {
  const { drawers } = layout
  const isOpen = (edge: Edge) => openDrawers.includes(edge)
  const size = (edge: Edge) => drawers[edge]?.size ?? 0
  const thickness = (edge: Edge) =>
    drawers[edge] === undefined ? 0 : isOpen(edge) ? size(edge) : DRAWER_STRIP_SHARE
  const left = thickness('left')
  const right = 1 - thickness('right')
  const full = { top: 0, bottom: 1 }

  const rects: Record<Edge, Rect> = {
    left: isOpen('left')
      ? { left: 0, right: left, ...full }
      : { left: -size('left'), right: 0, ...full },
    right: isOpen('right')
      ? { left: right, right: 1, ...full }
      : { left: 1, right: 1 + size('right'), ...full },
  }
  return [
    ...placePages(layout.main, { left, right, ...full }, open),
    ...DRAWER_EDGES.flatMap((edge) => {
      const drawer = drawers[edge]
      return drawer === undefined ? [] : placePages(drawer.node, rects[edge], open)
    }),
  ]
}

/** How far `to` lies beyond `from` in `direction`; negative when it is not on that side. */
function gapTowards(from: Rect, to: Rect, direction: Direction): number {
  switch (direction) {
    case 'left':
      return from.left - to.right
    case 'right':
      return to.left - from.right
    case 'up':
      return from.top - to.bottom
    case 'down':
      return to.top - from.bottom
  }
}

/** How much of `from` and `to` lie level with each other, across `direction`. */
function levelOverlap(from: Rect, to: Rect, direction: Direction): number {
  return direction === 'left' || direction === 'right'
    ? Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top)
    : Math.min(from.right, to.right) - Math.max(from.left, to.left)
}

/** The pages of `layout` in reading order, each with its place inside `rect`. */
function placePages(layout: ResolvedNode, rect: Rect, open: OpenChildren): PlacedPage[] {
  if (layout.type === 'panel') {
    const page = pagePanel(layout)
    return page === undefined ? [] : [{ ...page, rect }]
  }
  const shares =
    layout.type === 'split' ? splitShares(layout.children) : accordionShares(layout, open)
  const across = layout.direction === 'row'
  const length = across ? rect.right - rect.left : rect.bottom - rect.top
  let start = across ? rect.left : rect.top
  return layout.children.flatMap((child, i) => {
    const end = start + length * (shares[i] ?? 0)
    const childRect = across
      ? { ...rect, left: start, right: end }
      : { ...rect, top: start, bottom: end }
    start = end
    return placePages(child.node, childRect, open)
  })
}

function splitShares(children: { size: number }[]): number[] {
  const total = children.reduce((sum, child) => sum + child.size, 0)
  return children.map((child) => child.size / total)
}

/** A bar for each closed child, the rest for the open one. */
function accordionShares(
  accordion: Extract<ResolvedNode, { type: 'accordion' }>,
  open: OpenChildren,
): number[] {
  const { children } = accordion
  const bar = Math.min(CLOSED_BAR_SHARE, 1 / (2 * children.length))
  const openId = openChildId(accordion, open)
  return children.map((child) => (child.node.id === openId ? 1 - bar * (children.length - 1) : bar))
}
