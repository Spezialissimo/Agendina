import { openChildId, type OpenChildren } from './accordions.ts'
import {
  DRAWER_EDGES,
  type Edge,
  type PanelView,
  type ResolvedLayout,
  type ResolvedNode,
} from './layout.ts'

/** Which notes are open where in a layout, on one device (ADR 0016). */
export interface OpenNotes {
  /** The note the notes browser stands on. */
  browser: string
  /** Panel id → the note that lies over its page, and that page. */
  covers: Readonly<Record<string, { note: string; over: string }>>
}

export interface ShownNote {
  note: string
  /** False where the same note is edited in another panel: a note has one editor. */
  editable: boolean
}

/**
 * The note that each panel on screen shows, by panel id. A note in more than one is edited in the
 * notes browser rather than over a page, and in the first of the pages it lies over.
 */
export function shownNotes(
  layout: ResolvedLayout,
  onScreen: { children: OpenChildren; drawers: readonly Edge[] },
  { browser, covers }: OpenNotes,
): ReadonlyMap<string, ShownNote> {
  const main = panelsOnScreen(layout.main, onScreen.children)
  const inDrawers = DRAWER_EDGES.flatMap((edge) => {
    const drawer = onScreen.drawers.includes(edge) ? layout.drawers[edge] : undefined
    return drawer === undefined ? [] : panelsOnScreen(drawer.node, onScreen.children)
  })
  const panels = [...main, ...inDrawers]
  const showing = (type: PanelView['type'], noteIn: (panel: string) => string | undefined) =>
    panels.flatMap(({ id, view }) => {
      const note = view.type === type ? noteIn(id) : undefined
      return note === undefined ? [] : [{ panel: id, note }]
    })
  // Those that come first are edited.
  const inOrder = [
    ...showing('notesBrowser', () => browser),
    ...showing('note', (panel) => covers[panel]?.note),
  ]

  const edited = new Set<string>()
  const shown = new Map<string, ShownNote>()
  for (const { panel, note } of inOrder) {
    shown.set(panel, { note, editable: !edited.has(note) })
    edited.add(note)
  }
  return shown
}

function panelsOnScreen(node: ResolvedNode, open: OpenChildren): { id: string; view: PanelView }[] {
  if (node.type === 'panel') return [node]
  const children =
    node.type === 'accordion'
      ? node.children.filter((child) => child.node.id === openChildId(node, open))
      : node.children
  return children.flatMap((child) => panelsOnScreen(child.node, open))
}
