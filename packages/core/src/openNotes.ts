import { openChildId, type OpenChildren } from './accordions.ts'
import {
  DRAWER_EDGES,
  selectedNote,
  treesOf,
  type Edge,
  type NoteView,
  type PageRef,
  type PanelView,
  type ResolvedLayout,
  type ResolvedNode,
} from './layout.ts'

/** Panel id → the note that lies over its page, and that page (`pageId`). */
export type Covers = Readonly<Record<string, { note: string; over: string }>>

/** Which notes are open where in a layout, on one device (ADR 0016). */
export interface OpenNotes {
  /** The note the notes browser stands on. */
  browser: string
  covers: Covers
}

/** What of a layout is on screen, beside its main area. */
export interface OnScreen {
  openChildren: OpenChildren
  openDrawers: readonly Edge[]
}

export interface ShownNote {
  note: string
  role: 'pinned' | 'browser' | 'cover'
  /** False where the same note is edited in another panel: a note has one editor. */
  editable: boolean
}

type ResolvedPanel = Extract<ResolvedNode, { type: 'panel' }>

export const pageId = ({ kind, key }: PageRef): string => `${kind}/${key}`

/** The panels of `layout` in reading order: the main area, then the drawers. */
export const resolvedPanels = (layout: ResolvedLayout): ResolvedPanel[] =>
  treesOf(layout).flatMap((tree) => panelsIn(tree))

/** Those of `node`; only the ones on screen if it is said what is `open`. */
function panelsIn(node: ResolvedNode, open?: OpenChildren): ResolvedPanel[] {
  if (node.type === 'panel') return [node]
  const children =
    node.type === 'accordion' && open !== undefined
      ? node.children.filter((child) => child.node.id === openChildId(node, open))
      : node.children
  return children.flatMap((child) => panelsIn(child.node, open))
}

function panelsOnScreen(layout: ResolvedLayout, on: OnScreen): ResolvedPanel[] {
  return [
    ...panelsIn(layout.main, on.openChildren),
    ...DRAWER_EDGES.flatMap((edge) => {
      const drawer = on.openDrawers.includes(edge) ? layout.drawers[edge] : undefined
      return drawer === undefined ? [] : panelsIn(drawer.node, on.openChildren)
    }),
  ]
}

/** Whether `cover` lies over the page that its panel shows: once that is another one, it is gone. */
const fits = (view: PanelView, cover: Covers[string] | undefined) =>
  view.type === 'note' && cover?.over === pageId(view)

/**
 * The notes that still lie over a page when `layout` shows. With `side`, a link or the week strip
 * has asked for the selected day or week: whatever lies over the page that shows for it goes.
 */
export function coversOn(layout: ResolvedLayout, covers: Covers, side?: NoteView['kind']): Covers {
  const other = side === 'day' ? 'week' : 'day'
  const asked =
    side === undefined ? undefined : (selectedNote(layout, side) ?? selectedNote(layout, other))
  const left: Record<string, Covers[string]> = {}
  for (const { id, view } of resolvedPanels(layout)) {
    const cover = covers[id]
    if (cover === undefined || !fits(view, cover)) continue
    if (asked !== undefined && cover.over === pageId(asked)) continue
    left[id] = cover
  }
  return left
}

/** The note that each of `panels` shows, by panel id; those that come first are edited. */
function notesIn(
  panels: readonly ResolvedPanel[],
  { browser, covers }: OpenNotes,
): ReadonlyMap<string, ShownNote> {
  const inOrder = [
    ...panels.flatMap(({ id, view }) =>
      view.type === 'notesBrowser' ? [{ id, note: browser, role: 'browser' as const }] : [],
    ),
    ...panels.flatMap(({ id, view }) => {
      const cover = covers[id]
      return cover !== undefined && fits(view, cover)
        ? [{ id, note: cover.note, role: 'cover' as const }]
        : []
    }),
  ]
  const edited = new Set<string>()
  const shown = new Map<string, ShownNote>()
  for (const { id, note, role } of inOrder) {
    shown.set(id, { note, role, editable: !edited.has(note) })
    edited.add(note)
  }
  return shown
}

/**
 * The note that each panel on screen shows, by panel id. A note in more than one is edited in the
 * notes browser rather than over a page, and in the first of the pages it lies over.
 */
export const shownNotes = (
  layout: ResolvedLayout,
  open: OpenNotes,
  on: OnScreen,
): ReadonlyMap<string, ShownNote> => notesIn(panelsOnScreen(layout, on), open)

/** Where a note opens: `focus` if it is there already, or else in the browser or over a page. */
export interface Opening {
  panelId: string
  action: 'focus' | 'browse' | 'cover'
}

/**
 * Where `note` opens: where it is already, on screen or not; or else in the notes browser; or else
 * over the page in panel `from`, which it was opened from. Without such a page, over the selected
 * one, or any other on screen. Undefined only for a layout without a page.
 */
export function whereNoteOpens(
  layout: ResolvedLayout,
  open: OpenNotes,
  on: OnScreen,
  note: string,
  from: string | undefined,
): Opening | undefined {
  const all = resolvedPanels(layout)
  for (const shown of [shownNotes(layout, open, on), notesIn(all, open)]) {
    const there = [...shown].find(([, each]) => each.note === note && each.editable)
    if (there !== undefined) return { panelId: there[0], action: 'focus' }
  }
  const browser = all.find(({ view }) => view.type === 'notesBrowser')
  if (browser !== undefined) return { panelId: browser.id, action: 'browse' }

  const pages = (panels: ResolvedPanel[]) => panels.filter(({ view }) => view.type === 'note')
  const visible = pages(panelsOnScreen(layout, on))
  const selected = (kind: NoteView['kind']) =>
    visible.find(({ view }) => view.type === 'note' && view.selected && view.kind === kind)
  const page =
    pages(all).find(({ id }) => id === from) ??
    selected('day') ??
    selected('week') ??
    visible[0] ??
    pages(all)[0]
  return page && { panelId: page.id, action: 'cover' }
}

/** What is open once `note` has opened at `opening`. */
export function openNoteAt(
  layout: ResolvedLayout,
  open: OpenNotes,
  { panelId, action }: Opening,
  note: string,
): OpenNotes {
  if (action === 'focus') return open
  if (action === 'browse') return { ...open, browser: note }
  const view = resolvedPanels(layout).find(({ id }) => id === panelId)?.view
  if (view?.type !== 'note') return open
  return { ...open, covers: { ...open.covers, [panelId]: { note, over: pageId(view) } } }
}
