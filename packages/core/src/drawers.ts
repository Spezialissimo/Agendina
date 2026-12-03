import {
  DEFAULT_DRAWER_SIZE,
  MAX_DRAWER_SIZE,
  MIN_DRAWER_SIZE,
  DRAWER_EDGES,
  type Drawer,
  type Edge,
  type Layout,
} from './layout.ts'
import { newPanelFor, panelsOf, withoutDrawer } from './layoutEdit.ts'

function requireDrawer(layout: Layout, edge: Edge): Drawer {
  const drawer = layout.drawers[edge]
  if (drawer === undefined) throw new Error(`Layout has no drawer on the ${edge}`)
  return drawer
}

/** Returns a copy of `layout` with a closed drawer on `edge`, holding one page not shown yet. */
export function addDrawer(layout: Layout, edge: Edge): Layout {
  if (layout.drawers[edge] !== undefined) throw new Error(`Layout has a drawer on the ${edge}`)
  const drawer: Drawer = {
    node: newPanelFor(layout),
    size: DEFAULT_DRAWER_SIZE,
    closeOnBlur: true,
  }
  return { ...layout, drawers: { ...layout.drawers, [edge]: drawer } }
}

/** Returns a copy of `layout` without the drawer on `edge`; its pages leave the layout. */
export function removeDrawer(layout: Layout, edge: Edge): Layout {
  requireDrawer(layout, edge)
  return withoutDrawer(layout, edge)
}

/** Returns a copy of `layout` where the drawer on `edge` has `size`, kept within its bounds. */
export function setDrawerSize(layout: Layout, edge: Edge, size: number): Layout {
  const drawer = requireDrawer(layout, edge)
  const clamped = Math.min(MAX_DRAWER_SIZE, Math.max(MIN_DRAWER_SIZE, size))
  return { ...layout, drawers: { ...layout.drawers, [edge]: { ...drawer, size: clamped } } }
}

export function setDrawerCloseOnBlur(layout: Layout, edge: Edge, closeOnBlur: boolean): Layout {
  const drawer = requireDrawer(layout, edge)
  return { ...layout, drawers: { ...layout.drawers, [edge]: { ...drawer, closeOnBlur } } }
}

/** The area that holds the panel: the main area or the edge of its drawer. */
export function areaOf(layout: Layout, panelId: string): 'main' | Edge {
  if (panelsOf({ main: layout.main, drawers: {} }).some((p) => p.id === panelId)) return 'main'
  for (const edge of DRAWER_EDGES) {
    const drawer = layout.drawers[edge]
    if (
      drawer !== undefined &&
      panelsOf({ main: drawer.node, drawers: {} }).some((p) => p.id === panelId)
    ) {
      return edge
    }
  }
  throw new Error(`Layout has no panel "${panelId}"`)
}
