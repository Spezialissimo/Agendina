import {
  layoutOf,
  setNodeSplitSizes,
  type Drawers,
  type Edge,
  type Layout,
  type LayoutNode,
  type Panel,
} from './layout.ts'
import { freeId } from './layoutEdit.ts'

export type LegacyPanel = Panel | { type: 'weekStrip' }

export type LegacyNode =
  | { type: 'panel'; id: string; panel: LegacyPanel }
  | {
      type: 'split' | 'accordion'
      id: string
      direction: 'row' | 'column'
      children: { node: LegacyNode; size: number }[]
    }

export type LegacyEdge = Edge | 'top' | 'bottom'

/** A layout as stored before the week strip became a switch and drawers were left and right. */
export interface LegacyLayout {
  main: LegacyNode
  drawers: Partial<Record<LegacyEdge, { node: LegacyNode; size: number; closeOnBlur: boolean }>>
}

/**
 * The layout of today for a stored one of before (ADR 0005). Week strip panels become the switch;
 * the pages of top and bottom drawers go above and below the main area; a main area left empty is
 * filled from the drawers. No page is added or lost, so a usable layout stays usable.
 */
export function upgradeLayout(legacy: LegacyLayout): Layout {
  let weekStrip = false
  const withoutStrips = (node: LegacyNode): LayoutNode | undefined => {
    if (node.type === 'panel') {
      const { panel } = node
      if (panel.type !== 'weekStrip') return { ...node, panel }
      weekStrip = true
      return undefined
    }
    const children = node.children.flatMap(({ node: child, size }) => {
      const kept = withoutStrips(child)
      return kept === undefined ? [] : [{ node: kept, size }]
    })
    if (children.length === node.children.length) return { ...node, children }
    const [only] = children
    if (only === undefined) return undefined
    return children.length === 1 ? only.node : { ...node, children: asFractions(children) }
  }
  const area = (edge: LegacyEdge) => {
    const drawer = legacy.drawers[edge]
    const node = drawer === undefined ? undefined : withoutStrips(drawer.node)
    return drawer === undefined || node === undefined ? undefined : { ...drawer, node }
  }

  let main = withoutStrips(legacy.main)
  const top = area('top')
  const bottom = area('bottom')
  const sides = (['left', 'right'] as const).flatMap((edge) => {
    const drawer = area(edge)
    return drawer === undefined ? [] : [{ edge, drawer }]
  })

  const stacked = [
    ...(top === undefined ? [] : [{ node: top.node, size: top.size }]),
    ...(main === undefined
      ? []
      : [{ node: main, size: 1 - (top?.size ?? 0) - (bottom?.size ?? 0) }]),
    ...(bottom === undefined ? [] : [{ node: bottom.node, size: bottom.size }]),
  ]
  if (stacked.length > 1) {
    const others = sides.map(({ drawer }) => drawer.node)
    const id = freeId([...stacked.map((child) => child.node), ...others], 'split')
    // Two large drawers leave the main area less than a page may have.
    main = setNodeSplitSizes(
      { type: 'split', id, direction: 'column', children: stacked },
      id,
      stacked.map((child) => child.size),
    )
  } else {
    main = stacked[0]?.node
  }

  // A main area still empty takes the pages of the first side drawer, which then goes.
  const drawers: Drawers = {}
  for (const { edge, drawer } of sides) {
    if (main === undefined) main = drawer.node
    else drawers[edge] = drawer
  }
  // Only a layout of nothing but strips has no page at all. It was never usable, and a calendar
  // alone is reported as such by `layoutProblems`.
  return layoutOf(
    main ?? { type: 'panel', id: 'calendar', panel: { type: 'calendar' } },
    drawers,
    weekStrip,
  )
}

/**
 * The sizes as fractions that add up to 1; as they were when that would turn one into 0, as
 * sizes of extreme proportions do.
 */
function asFractions<Child extends { size: number }>(children: Child[]): Child[] {
  const total = children.reduce((sum, child) => sum + child.size, 0)
  const fractions = children.map((child) => ({ ...child, size: child.size / total }))
  return fractions.every((child) => child.size > 0) ? fractions : children
}
