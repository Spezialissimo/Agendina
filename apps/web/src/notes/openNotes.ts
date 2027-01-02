import { NoteId } from '@agendina/contract'
import {
  ROOT_NOTE,
  coversOn,
  withoutCover,
  type Covers,
  type DayKey,
  type NoteTree,
  type NoteView,
  type OpenNotes,
  type ResolvedLayout,
  type ShownNote,
} from '@agendina/core'
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router'
import { z } from 'zod'
import { useCurrentPath, useCurrentState, useOnNavigation } from '../app/AppProviders.tsx'
import { useSession } from '../auth/session.ts'

const STORAGE_KEY = 'agendina.notes'

/** Layout id → the note its browser stands on. Each is checked when it is read. */
const Stored = z.record(z.string(), z.unknown())
type Stored = z.infer<typeof Stored>

/** Where the browser of each layout stands in this tab: what another tab stores does not move it. */
const inThisTab = new Map<string, string>()
const listeners = new Set<() => void>()

/**
 * What lay over the pages of each layout in the last history entry that says so: for one that does
 * not yet, as when Settings opens.
 */
const lastCovers = new Map<string, Covers>()

function readStored(): Stored {
  try {
    const parsed = Stored.safeParse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

function readBrowser(layoutId: string): string {
  let note = inThisTab.get(layoutId)
  if (note === undefined) {
    const stored = NoteId.safeParse(readStored()[layoutId])
    note = stored.success ? stored.data : ROOT_NOTE
    inThisTab.set(layoutId, note)
  }
  return note
}

function writeBrowser(layoutId: string, note: string): void {
  if (readBrowser(layoutId) === note) return
  inThisTab.set(layoutId, note)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), [layoutId]: note }))
  } catch {
    // Blocked or full: it lasts as long as the tab.
  }
  for (const listener of listeners) listener()
}

/**
 * Forgets what this tab has open and where it saw notes: they are those of the account that signed
 * out. (Tests, which share this module, use it as a reload.)
 */
export function forgetOpenNotes(): void {
  inThisTab.clear()
  lastCovers.clear()
  takingBack = undefined
  parents.clear()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** What is open in layout `layoutId`: in its browser, and over its pages in the entry on screen. */
export function useOpenNotes(layoutId: string): OpenNotes {
  const browser = useSyncExternalStore(subscribe, () => readBrowser(layoutId))
  const { state } = useLocation() as { state: unknown }
  return useMemo(() => ({ browser, covers: coversIn(state, layoutId) }), [browser, state, layoutId])
}

/** How many levels above a note its history entry holds. Browsers limit the size of an entry. */
const MOST_LEVELS = 50

/** What a history entry holds of the notes that were open, beside what others keep in it. */
const EntryState = z.object({
  openNotes: z.object({
    layout: z.string(),
    browser: NoteId,
    covers: z.record(z.string(), z.object({ note: NoteId, over: z.string() })),
    /** This entry was added to open a note: the one before it is what that was opened from. */
    added: z.literal(true).optional(),
    /** Where the note in the browser was, the nearest level first: for once it is deleted. */
    above: z.array(NoteId).optional().catch(undefined),
  }),
})

const notesInEntry = (state: unknown) => EntryState.safeParse(state).data?.openNotes

/** `state` without the notes it holds. */
export const withoutNotes = (state: unknown): unknown =>
  typeof state === 'object' && state !== null ? { ...state, openNotes: undefined } : state

/** What lies over the pages of layout `layoutId` in the history entry that holds `state`. */
function coversIn(state: unknown, layoutId: string): Covers {
  const found = notesInEntry(state)
  return found?.layout === layoutId ? found.covers : (lastCovers.get(layoutId) ?? {})
}

/**
 * What is open in layout `layoutId` once `layout`, that layout on some day, is on screen; `state` is
 * what the present entry holds. With `side`, that page is asked for (`coversOn`).
 */
export const openNotesOn = (
  layoutId: string,
  state: unknown,
  layout: ResolvedLayout,
  side?: NoteView['kind'],
): OpenNotes => ({
  browser: readBrowser(layoutId),
  covers: coversOn(layout, coversIn(state, layoutId), side),
})

/**
 * `state` with the notes it holds changed: everything else in it stays, `added` too. Where the note
 * was is what this tab knows of it by now.
 */
function entryWith(state: unknown, layout: string, { browser, covers }: OpenNotes) {
  const others = typeof state === 'object' ? state : {}
  const added = notesInEntry(state)?.added
  const above = placeOf(browser)
  return { ...others, openNotes: { layout, browser, covers, above, ...(added && { added }) } }
}

/** The layout in use, and what it shows on a day. */
interface LayoutInUse {
  id: string
  hasBrowser: boolean
  on: (day: DayKey) => ResolvedLayout
}

const isEmpty = (covers: Covers) => Object.keys(covers).length === 0

let layoutInUse: LayoutInUse | undefined

/**
 * What to write an entry for `day` with, so that it holds the notes open then without another call:
 * a new one, or, with `replace`, the present one. `state` is what that holds. A page that was asked
 * for (`side`) under a note is uncovered, which Back undoes: that takes a new entry in any case.
 */
export function entryForDay(
  state: unknown,
  day: DayKey,
  { replace, side }: { replace: boolean; side: NoteView['kind'] | undefined },
): { replace: boolean; state: unknown } {
  if (layoutInUse === undefined) return { replace, state: replace ? state : undefined }
  const { id, hasBrowser, on } = layoutInUse
  const layout = on(day)
  const open = openNotesOn(id, state, layout, side)
  const covered = Object.keys(openNotesOn(id, state, layout).covers).length
  const stays = replace && Object.keys(open.covers).length === covered
  if (!hasBrowser && isEmpty(coversIn(state, id))) {
    return { replace, state: replace ? state : undefined }
  }
  return { replace: stays, state: entryWith(stays ? state : undefined, id, open) }
}

/** Whether a note lies over the page that shows for `day` in the layout in use, on that day. */
export function isDayCovered(state: unknown, day: DayKey): boolean {
  if (layoutInUse === undefined) return false
  const { id, on } = layoutInUse
  const layout = on(day)
  const count = (side?: 'day') => Object.keys(openNotesOn(id, state, layout, side).covers).length
  return count('day') < count()
}

/**
 * The note that `takeBack` is going back from. Until that arrives, which can take a moment, the
 * browser already stands where it should, and a page still has the note over it.
 */
let takingBack: string | undefined

/**
 * Opens again what was open whenever Back, Forward or a reload arrives at a history entry. Every
 * entry holds what the browser of the layout in use showed there, and what lay over its pages: one
 * that comes without is filled, unless there is neither. In place of a note for which `isGone` the
 * browser opens the nearest one above; one that lies over a page takes itself off (`dropCover`).
 * `onReturned` hears of a step from one entry of a day to another, with what was and is open.
 */
export function useOpenNotesHistory(
  layout: LayoutInUse | undefined,
  isGone: (key: string) => boolean,
  onReturned: (before: OpenNotes, after: OpenNotes) => void,
): void {
  const returned = useEffectEvent(onReturned)
  const layoutId = layout?.id
  const hasBrowser = layout?.hasBrowser === true
  const location = useLocation()
  const arrivedBy = useNavigationType()
  const navigate = useNavigate()
  useLayoutEffect(() => {
    layoutInUse = layout
    return () => {
      layoutInUse = undefined
    }
  }, [layout])
  const lastEntry = useRef<{ pathname: string; covers: Covers }>(undefined)
  useLayoutEffect(() => {
    const last = lastEntry.current
    lastEntry.current = {
      pathname: location.pathname,
      covers: notesInEntry(location.state)?.covers ?? {},
    }
    if (arrivedBy !== NavigationType.Pop) return
    const found = notesInEntry(location.state)
    const left = takingBack
    takingBack = undefined
    if (found === undefined) return
    // From before a reload: what this tab has learnt since is newer.
    for (const [i, above] of (found.above ?? []).entries()) {
      const note = found.above?.[i - 1] ?? found.browser
      if (!parents.has(note)) parents.set(note, above)
    }
    // After a step of its own the browser stands where it should: the note of this entry may have
    // turned out to be gone meanwhile.
    const note = left !== undefined ? readBrowser(found.layout) : found.browser
    const browser = isGone(note) ? nearestAbove(note, (key) => !isGone(key)) : note
    const before = readBrowser(found.layout)
    writeBrowser(found.layout, browser)
    // The step can end on the note it was to leave, when another entry was added meanwhile.
    const covers =
      left !== undefined && isGone(left)
        ? Object.fromEntries(Object.entries(found.covers).filter(([, { note }]) => note !== left))
        : found.covers
    if (last?.pathname === location.pathname) {
      returned({ browser: before, covers: last.covers }, { browser, covers })
    }
    const isAsFound = Object.keys(covers).length === Object.keys(found.covers).length
    if (browser === found.browser && isAsFound) return
    const state = entryWith(location.state, found.layout, { browser, covers })
    void navigate(location.pathname, { replace: true, state })
  }, [location, arrivedBy, navigate, isGone])

  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  const onNavigation = useOnNavigation()
  const session = useSession()
  useEffect(() => {
    if (layoutId === undefined) return
    const remember = () => {
      const found = notesInEntry(currentState())
      if (found !== undefined) lastCovers.set(found.layout, found.covers)
      return found !== undefined
    }
    const fill = () => {
      // Once signed out, an entry is not to say what was open.
      if (remember() || session.hasEnded()) return
      const state = currentState()
      const open = { browser: readBrowser(layoutId), covers: coversIn(state, layoutId) }
      if (!hasBrowser && isEmpty(open.covers)) return
      void navigate(currentPath(), { replace: true, state: entryWith(state, layoutId, open) })
    }
    fill()
    // Not from the rendered location: of two quick changes of day, only the last is rendered.
    // After the router is done with the navigation it tells about.
    return onNavigation(({ historyAction }) => {
      // An entry gone back to that does not say had nothing over its pages.
      if (!remember() && historyAction === NavigationType.Pop) lastCovers.delete(layoutId)
      queueMicrotask(fill)
    })
  }, [layoutId, hasBrowser, navigate, currentPath, currentState, onNavigation, session])

  // An entry made before the notes were loaded learns where its note is.
  useEffect(() => {
    const learn = () => {
      // Back or Forward that is not rendered yet comes first: it still has to open its notes.
      if (currentState() !== location.state) return
      const found = notesInEntry(location.state)
      if (found === undefined || (found.above ?? []).length > 0) return
      if (placeOf(found.browser).length === 0) return
      const state = entryWith(location.state, found.layout, found)
      void navigate(currentPath(), { replace: true, state })
    }
    learn()
    placeListeners.add(learn)
    return () => {
      placeListeners.delete(learn)
    }
  }, [location, navigate, currentPath, currentState])
}

/** Note → the note it was in when it was last seen: where to go once it is gone. */
const parents = new Map<string, string>()

/** Told when this tab has learnt where notes are. */
const placeListeners = new Set<() => void>()

/** Keeps where every note of `tree` is, also of those that were not opened yet. */
export function rememberTree(tree: NoteTree): void {
  for (const key of tree.within(ROOT_NOTE)) {
    const parent = tree.parentOf(key)
    if (parent !== undefined) parents.set(key, parent)
  }
  for (const listener of placeListeners) listener()
}

/** Keeps where note `key` is: in the last of `levels`, each of which is in the one before. */
export function rememberPlace(key: string, levels: readonly { key: string }[]): void {
  const path = [...levels.map((level) => level.key), key]
  for (const [i, note] of path.entries()) {
    const parent = path[i - 1]
    if (parent !== undefined) parents.set(note, parent)
  }
}

/** Where `note` is or was, the nearest level first. */
function levelsAbove(note: string): string[] {
  // Moves elsewhere can leave a loop in what this tab knows.
  const levels = new Set<string>()
  let above = parents.get(note)
  while (above !== undefined && above !== note && !levels.has(above)) {
    levels.add(above)
    above = parents.get(above)
  }
  return [...levels]
}

/** As a history entry holds it. */
const placeOf = (note: string) => levelsAbove(note).slice(0, MOST_LEVELS)

const nearestAbove = (note: string, isThere: (key: string) => boolean): string =>
  levelsAbove(note).find(isThere) ?? ROOT_NOTE

interface OpenNotesHere {
  layoutId: string
  /** What each panel on screen shows, by panel id. */
  shown: ReadonlyMap<string, ShownNote>
  /** The day open right now. */
  currentDay: () => DayKey
  /** Note `key` turned out to be deleted, and was taken off the screen. */
  onGone: (key: string) => void
  /** The pinned notes that turned out to be deleted: their panels say so. */
  deletedPins: ReadonlySet<string>
  setPinDeleted: (key: string, isDeleted: boolean) => void
}

export const OpenNotesContext = createContext<OpenNotesHere | undefined>(undefined)

export function useOpenNotesHere(): OpenNotesHere {
  const context = useContext(OpenNotesContext)
  if (context === undefined) throw new Error('Missing <OpenNotesContext>')
  return context
}

/** Where a note is open: in the notes browser, or over the page of a panel, by its id. */
type Place = 'browser' | { over: string }

const noteAt = ({ browser, covers }: OpenNotes, place: Place) =>
  place === 'browser' ? browser : covers[place.over]?.note

function withNoteAt(open: OpenNotes, place: Place, note: string): OpenNotes {
  if (place === 'browser') return { ...open, browser: note }
  const cover = open.covers[place.over]
  if (cover === undefined) return open
  return { ...open, covers: { ...open.covers, [place.over]: { ...cover, note } } }
}

export function useOpenNotesActions() {
  const { layoutId, currentDay } = useOpenNotesHere()
  return useOpenNotesActionsIn(layoutId, currentDay)
}

/** Moves around the notes open in layout `layoutId`. */
export function useOpenNotesActionsIn(layoutId: string, currentDay: () => DayKey) {
  const navigate = useNavigate()
  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  return useMemo(() => {
    /** At call time: of two quick presses the second comes before the first is rendered. */
    const now = (): OpenNotes => {
      const state = currentState()
      return layoutInUse?.id === layoutId
        ? openNotesOn(layoutId, state, layoutInUse.on(currentDay()))
        : { browser: readBrowser(layoutId), covers: coversIn(state, layoutId) }
    }
    const replaceEntry = (open: OpenNotes) => {
      const state = entryWith(currentState(), layoutId, open)
      void navigate(currentPath(), { replace: true, state })
    }
    const inEntry = () => {
      const found = notesInEntry(currentState())
      return found?.layout === layoutId ? found : undefined
    }
    /** Shows `next`; unless it is to `replace` it, Back returns to what is open now. */
    const show = (next: OpenNotes, { replace = false, added = false } = {}) => {
      if (replace) {
        writeBrowser(layoutId, next.browser)
        replaceEntry(next)
        return
      }
      replaceEntry(now())
      writeBrowser(layoutId, next.browser)
      const { openNotes } = entryWith(undefined, layoutId, next)
      void navigate(currentPath(), {
        state: { openNotes: { ...openNotes, ...(added && { added }) } },
      })
    }
    return {
      now,
      /** Shows `next`, which opens a note. Back returns to what is open now. */
      open: (next: OpenNotes, { replace = false } = {}) => {
        show(next, { replace, added: true })
      },
      /** Shows `note` where another one is open. */
      showAt: (place: Place, note: string) => {
        const open = now()
        const at = noteAt(open, place)
        if (at === undefined || at === note) return
        show(withNoteAt(open, place, note), { added: true })
      },
      /** Takes the note off the page in panel `panelId`; Back returns to it. */
      uncover: (panelId: string) => {
        const open = now()
        if (open.covers[panelId] !== undefined) show(withoutCover(open, panelId))
      },
      /**
       * The same for `note`, which is gone: Back does not return to it. False when `takeBack` is
       * about to put the note there that it came from.
       */
      dropCover: (panelId: string, note: string): boolean => {
        if (takingBack === note) return false
        const open = now()
        if (open.covers[panelId]?.note === note)
          show(withoutCover(open, panelId), { replace: true })
        return true
      },
      /**
       * Moves the browser from `note`, which is gone, to the nearest place above for which
       * `isThere`, and returns that. Back does not return to `note`.
       */
      leave: (note: string, isThere: (key: string) => boolean): string => {
        const next = { ...now(), browser: nearestAbove(note, isThere) }
        writeBrowser(layoutId, next.browser)
        if (inEntry() !== undefined) replaceEntry(next)
        return next.browser
      },
      /**
       * Undoes `showAt(place, note)` from `before`, unless another note was opened there since.
       * Returns the note that is there.
       */
      takeBack: (place: Place, note: string, before: string): string => {
        const open = now()
        if (noteAt(open, place) !== note) return noteAt(open, place) ?? before
        const back = withNoteAt(open, place, before)
        writeBrowser(layoutId, back.browser)
        const entry = inEntry()
        if (entry?.added === true && noteAt(entry, place) === note) {
          takingBack = note
          void navigate(-1)
        } else {
          // Another day was opened meanwhile.
          replaceEntry(back)
        }
        return before
      },
    }
  }, [layoutId, navigate, currentDay, currentPath, currentState])
}
