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

/** The id of the open child: the stored one if it still is a child, else the first. */
export function openChildId(
  accordion: { id: string; children: { node: { id: string } }[] },
  open: OpenChildren,
): string {
  const stored = open[accordion.id]
  if (stored !== undefined && accordion.children.some((child) => child.node.id === stored))
    return stored
  return accordion.children[0]?.node.id ?? ''
}

/**
 * `open` changed so that `page` is in an open child of every accordion around it; `open` itself
 * (same object) when nothing needs to change or the layout does not show the page.
 */
export function revealPage(
  layout: ResolvedLayout,
  page: Pick<NoteView, 'kind' | 'key'>,
  open: OpenChildren,
): OpenChildren {
  return revealView(layout, isPage(page), open)
}

const isPage = (page: Pick<NoteView, 'kind' | 'key'>) => (view: PanelView) =>
  view.type === 'note' && view.kind === page.kind && view.key === page.key
const isWeekStrip = (view: PanelView) => view.type === 'weekStrip'

/** The drawer whose tree holds `page`; none when it is in the main area or not shown. */
export function drawerWithPage(
  layout: ResolvedLayout,
  page: Pick<NoteView, 'kind' | 'key'>,
): Edge | undefined {
  return drawerWith(layout, isPage(page))
}

/** The drawer holding the first week strip; none when it is in the main area or not shown. */
export function drawerWithWeekStrip(layout: ResolvedLayout): Edge | undefined {
  return drawerWith(layout, isWeekStrip)
}

function drawerWith(
  layout: ResolvedLayout,
  matches: (view: PanelView) => boolean,
): Edge | undefined {
  // The main area comes first, as in `revealView`: a view in both is "in" the main area.
  if (accordionsAround(layout.main, matches) !== undefined) return undefined
  return DRAWER_EDGES.find((edge) => {
    const drawer = layout.drawers[edge]
    return drawer !== undefined && accordionsAround(drawer.node, matches) !== undefined
  })
}

/** `open` changed so that the first week strip is in an open child, as `revealPage` does. */
export function revealWeekStrip(layout: ResolvedLayout, open: OpenChildren): OpenChildren {
  return revealView(layout, isWeekStrip, open)
}

function revealView(
  layout: ResolvedLayout,
  matches: (view: PanelView) => boolean,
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

/**
 * The accordions around the first panel whose view `matches`, outermost first, each with its
 * child holding the panel.
 */
function accordionsAround(
  layout: ResolvedNode,
  matches: (view: PanelView) => boolean,
): { accordion: Accordion; child: string }[] | undefined {
  if (layout.type === 'panel') return matches(layout.view) ? [] : undefined
  for (const { node } of layout.children) {
    const inner = accordionsAround(node, matches)
    if (inner === undefined) continue
    return layout.type === 'accordion' ? [{ accordion: layout, child: node.id }, ...inner] : inner
  }
  return undefined
}
