import { CLOSED_BAR_SHARE, openChildId, type OpenChildren } from './accordions.ts'
import {
  DRAWER_EDGES,
  type Edge,
  type NoteView,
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

interface PlacedPage {
  view: NoteView
  rect: Rect
}

/** Share of the pages area a closed drawer's strip takes; the pages in it are reached past it. */
export const DRAWER_STRIP_SHARE = 0.02

// Fractions from sizes are not exact: panels that touch may be a rounding error apart.
const EPSILON = 1e-9

/**
 * The note page next to page `from` in `direction` on screen, if there is one: the nearest page
 * on that side that is level with it, the one overlapping it most when several are as near.
 * Panels without a page to write in (the calendar) are passed over. A closed accordion child counts
 * as its bar, so its pages can be reached too; so does a closed drawer (its strip), unless its
 * edge is in `openDrawers`.
 */
export function pageInDirection(
  layout: ResolvedLayout,
  from: Pick<NoteView, 'kind' | 'key'>,
  direction: Direction,
  open: OpenChildren = {},
  openDrawers: readonly Edge[] = [],
): NoteView | undefined {
  const pages = placeAllPages(layout, open, openDrawers)
  const start = pages.find((p) => p.view.kind === from.kind && p.view.key === from.key)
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
  return best?.page.view
}

/**
 * Every area's pages. The top and bottom drawers span the full width; the left and right ones sit
 * between them; the main area has the rest. A closed drawer's pages are placed as if it were open,
 * moved outwards so that its inner side is on the edge of the pages area.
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
  const top = thickness('top')
  const bottom = 1 - thickness('bottom')
  const left = thickness('left')
  const right = 1 - thickness('right')

  const rects: Record<Edge, Rect> = {
    top: isOpen('top')
      ? { left: 0, right: 1, top: 0, bottom: top }
      : { left: 0, right: 1, top: -size('top'), bottom: 0 },
    bottom: isOpen('bottom')
      ? { left: 0, right: 1, top: bottom, bottom: 1 }
      : { left: 0, right: 1, top: 1, bottom: 1 + size('bottom') },
    left: isOpen('left')
      ? { left: 0, right: left, top, bottom }
      : { left: -size('left'), right: 0, top, bottom },
    right: isOpen('right')
      ? { left: right, right: 1, top, bottom }
      : { left: 1, right: 1 + size('right'), top, bottom },
  }
  return [
    ...placePages(layout.main, { left, top, right, bottom }, open),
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

/** The note pages of `layout` in reading order, each with its place inside `rect`. */
function placePages(layout: ResolvedNode, rect: Rect, open: OpenChildren): PlacedPage[] {
  if (layout.type === 'panel')
    return layout.view.type === 'note' ? [{ view: layout.view, rect }] : []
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
