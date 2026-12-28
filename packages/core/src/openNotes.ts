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
  /** The pinned notes that are known to be deleted: their panels only say so. */
  deleted?: ReadonlySet<string>
}

export interface ShownNote {
  note: string
  role: 'pinned' | 'browser' | 'cover'
  /** False where the same note is edited in another panel: a note has one editor. */
  editable: boolean
}

type ResolvedPanel = Extract<ResolvedNode, { type: 'panel' }>

export const pageId = ({ kind, key }: PageRef): string => `${kind}/${key}`

/** The page that a note in a panel lies over; undefined where none can. */
export function pageUnder(view: PanelView): string | undefined {
  if (view.type === 'note') return pageId(view)
  if (view.type === 'pinnedNote') return pageId({ kind: 'note', key: view.noteKey })
  return undefined
}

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
  cover !== undefined && cover.over === pageUnder(view) && !isPinned(view, cover.note)

const isPinned = (view: PanelView, note: string) =>
  view.type === 'pinnedNote' && view.noteKey === note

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
  deleted?: ReadonlySet<string>,
): ReadonlyMap<string, ShownNote> {
  const inOrder = [
    ...panels.flatMap(({ id, view }) =>
      view.type === 'pinnedNote' && !fits(view, covers[id]) && deleted?.has(view.noteKey) !== true
        ? [{ id, note: view.noteKey, role: 'pinned' as const }]
        : [],
    ),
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
 * The note that each panel on screen shows, by panel id. A note in more than one is edited where it
 * is pinned, or else in the notes browser, or else in the first of the pages it lies over.
 */
export const shownNotes = (
  layout: ResolvedLayout,
  open: OpenNotes,
  on: OnScreen,
): ReadonlyMap<string, ShownNote> => notesIn(panelsOnScreen(layout, on), open, on.deleted)

/**
 * Where a note opens: `focus` if it is there already, `uncover` if it is pinned there under another
 * one, or else in the browser or over a page.
 */
export interface Opening {
  panelId: string
  action: 'focus' | 'uncover' | 'browse' | 'cover'
}

/**
 * Where `note` opens: where it is already, on screen or not; or else in the notes browser; or else
 * over a pinned note, that in panel `from`, which it was opened from, or the first; or else over the
 * page in panel `from`. Without such a page, over the selected one, or any other on screen.
 * Undefined only for a layout without a page. With `overItsPage`, as on the phone, a note that is
 * opened from a page lies over that, also with a notes browser.
 */
export function whereNoteOpens(
  layout: ResolvedLayout,
  open: OpenNotes,
  on: OnScreen,
  note: string,
  from: string | undefined,
  { overItsPage = false }: { overItsPage?: boolean } = {},
): Opening | undefined {
  const all = resolvedPanels(layout)
  for (const shown of [shownNotes(layout, open, on), notesIn(all, open)]) {
    const there = [...shown].find(([, each]) => each.note === note && each.editable)
    if (there !== undefined) return { panelId: there[0], action: 'focus' }
  }
  const pinned = all.find(({ view }) => isPinned(view, note))
  if (pinned !== undefined) return { panelId: pinned.id, action: 'uncover' }
  const pages = (panels: ResolvedPanel[]) => panels.filter(({ view }) => view.type === 'note')
  const source = pages(all).find(({ id }) => id === from)
  if (overItsPage && source !== undefined) return { panelId: source.id, action: 'cover' }
  const browser = all.find(({ view }) => view.type === 'notesBrowser')
  if (browser !== undefined) return { panelId: browser.id, action: 'browse' }

  const pins = all.filter(({ view }) => view.type === 'pinnedNote')
  const over = pins.find(({ id }) => id === from) ?? pins[0]
  if (over !== undefined) return { panelId: over.id, action: 'cover' }

  const visible = pages(panelsOnScreen(layout, on))
  const selected = (kind: NoteView['kind']) =>
    visible.find(({ view }) => view.type === 'note' && view.selected && view.kind === kind)
  const page = source ?? selected('day') ?? selected('week') ?? visible[0] ?? pages(all)[0]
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
  if (action === 'uncover') return withoutCover(open, panelId)
  const view = resolvedPanels(layout).find(({ id }) => id === panelId)?.view
  const over = view && pageUnder(view)
  if (over === undefined) return open
  return { ...open, covers: { ...open.covers, [panelId]: { note, over } } }
}

/** The panels of `layout`, on screen or not, that show something else with `after` than `before`. */
export function changedPanels(layout: ResolvedLayout, before: OpenNotes, after: OpenNotes) {
  const noteAt = ({ id, view }: ResolvedPanel, { browser, covers }: OpenNotes) =>
    view.type === 'notesBrowser' ? browser : covers[id]?.note
  return resolvedPanels(layout)
    .filter((panel) => noteAt(panel, before) !== noteAt(panel, after))
    .map(({ id }) => id)
}

/** `open` without the note that lies over the page in panel `panelId`. */
export function withoutCover(open: OpenNotes, panelId: string): OpenNotes {
  const covers = Object.entries(open.covers).filter(([id]) => id !== panelId)
  return { ...open, covers: Object.fromEntries(covers) }
}
