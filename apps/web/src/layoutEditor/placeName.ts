import { groupOf, panelsOf, type Layout, type LayoutNode, type PanelSide } from '@agendina/core'
import { pageName } from './pageChoices.ts'

const BESIDE: Record<PanelSide, string> = {
  left: 'Left of',
  right: 'Right of',
  top: 'Above',
  bottom: 'Below',
}

/** Where a page would be on `side` of the page `targetId`: "Below Selected day". */
export function sideName(layout: Layout, targetId: string, side: PanelSide): string {
  return `${BESIDE[side]} ${pageName(layout, targetId)}`
}

/** "A", "A and B", "A, B and C". */
export function listNames(names: string[]): string {
  const last = names.at(-1) ?? ''
  return names.length < 2 ? last : `${names.slice(0, -1).join(', ')} and ${last}`
}

/** The names of the pages in `node`, but for the page `except`. */
export function namesIn(layout: Layout, node: LayoutNode, except?: string): string[] {
  if (node.type !== 'panel') {
    return node.children.flatMap((child) => namesIn(layout, child.node, except))
  }
  return node.id === except ? [] : [pageName(layout, node.id)]
}

/**
 * Where the page `panelId` is, told from the neighbour it has just passed going towards `toward`,
 * or else the one on its other side.
 */
export function placeName(layout: Layout, panelId: string, toward: PanelSide): string {
  const group = groupOf(layout, panelId)
  const index = group?.children.findIndex((c) => c.node.id === panelId) ?? -1
  if (group === undefined || panelsOf(layout).length < 2) return 'Alone here'
  const before = group.children[index - 1]?.node
  const after = group.children[index + 1]?.node
  const row = group.direction === 'row'
  const forward = toward === 'right' || toward === 'bottom'
  const passed = forward ? (before ?? after) : (after ?? before)
  if (passed === undefined) return 'Alone here'
  const side: PanelSide = passed === before ? (row ? 'right' : 'bottom') : row ? 'left' : 'top'
  return `${BESIDE[side]} ${listNames(namesIn(layout, passed))}`
}
