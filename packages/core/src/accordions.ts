import type { NoteView, ResolvedLayout } from './layout.ts'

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
  const path = accordionsAround(layout, page)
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

type Accordion = Extract<ResolvedLayout, { type: 'accordion' }>

/** The accordions around `page`, outermost first, each with its child holding the page. */
function accordionsAround(
  layout: ResolvedLayout,
  page: Pick<NoteView, 'kind' | 'key'>,
): { accordion: Accordion; child: string }[] | undefined {
  if (layout.type === 'panel') {
    const { view } = layout
    return view.type === 'note' && view.kind === page.kind && view.key === page.key ? [] : undefined
  }
  for (const { node } of layout.children) {
    const inner = accordionsAround(node, page)
    if (inner === undefined) continue
    return layout.type === 'accordion' ? [{ accordion: layout, child: node.id }, ...inner] : inner
  }
  return undefined
}
