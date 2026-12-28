import {
  DRAWER_EDGES,
  treesOf,
  type Edge,
  type NoteView,
  type PanelView,
  type ResolvedLayout,
  type ResolvedNode,
} from './layout.ts'

/** Accordion id → id of its open child. Ids that no longer exist are ignored. */
export type OpenChildren = Readonly<Record<string, string>>

/** The id of the open child: the stored one if it still is a child, else the initial, else the first. */
export function openChildId(
  { id, initial, children }: { id: string; initial?: string; children: { node: { id: string } }[] },
  open: OpenChildren,
): string {
  const found = [open[id], initial].find((wanted) =>
    children.some(({ node }) => node.id === wanted),
  )
  return found ?? children[0]?.node.id ?? ''
}

/** A page of a layout: the day or week it is, or the panel that shows it. */
export type PageAt = Pick<NoteView, 'kind' | 'key'> | { panel: string }

/**
 * `open` changed so that `page` is in an open child of every accordion around it; `open` itself
 * (same object) when nothing needs to change or the layout does not show the page.
 */
export function revealPage(layout: ResolvedLayout, page: PageAt, open: OpenChildren): OpenChildren {
  return revealPanel(layout, isPage(page), open)
}

export const isPage =
  (page: PageAt) =>
  ({ id, view }: { id: string; view: PanelView }): boolean =>
    'panel' in page
      ? id === page.panel
      : view.type === 'note' && view.kind === page.kind && view.key === page.key

/** The drawer whose tree holds `page`; none when it is in the main area or not shown. */
export function drawerWithPage(layout: ResolvedLayout, page: PageAt): Edge | undefined {
  const matches = isPage(page)
  // The main area comes first, as in `revealPanel`: a page in both is "in" the main area.
  if (accordionsAround(layout.main, matches) !== undefined) return undefined
  return DRAWER_EDGES.find((edge) => {
    const drawer = layout.drawers[edge]
    return drawer !== undefined && accordionsAround(drawer.node, matches) !== undefined
  })
}

function revealPanel(
  layout: ResolvedLayout,
  matches: (panel: ResolvedPanel) => boolean,
  open: OpenChildren,
): OpenChildren {
  const path = treesOf(layout)
    .map((tree) => accordionsAround(tree, matches))
    .find((found) => found !== undefined)
  if (path === undefined) return open
  let revealed = open
  for (const { accordion, child } of path) {
    if (openChildId(accordion, revealed) !== child)
      revealed = { ...revealed, [accordion.id]: child }
  }
  return revealed
}

/**
 * Share of an accordion's length a closed child's bar takes, for page moves only; with many
 * children, at most 1 / (2 × children), so that the open child always keeps the most.
 */
export const CLOSED_BAR_SHARE = 0.05

type Accordion = Extract<ResolvedNode, { type: 'accordion' }>
type ResolvedPanel = Extract<ResolvedNode, { type: 'panel' }>

/**
 * The accordions around the first panel that `matches`, outermost first, each with its child
 * holding the panel.
 */
function accordionsAround(
  layout: ResolvedNode,
  matches: (panel: ResolvedPanel) => boolean,
): { accordion: Accordion; child: string }[] | undefined {
  if (layout.type === 'panel') return matches(layout) ? [] : undefined
  for (const { node } of layout.children) {
    const inner = accordionsAround(node, matches)
    if (inner === undefined) continue
    return layout.type === 'accordion' ? [{ accordion: layout, child: node.id }, ...inner] : inner
  }
  return undefined
}
