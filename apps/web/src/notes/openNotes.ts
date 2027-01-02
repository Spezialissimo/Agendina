import { NoteId } from '@agendina/contract'
import {
  ROOT_NOTE,
  type DayKey,
  type NoteTree,
  type OpenNotes,
  type ShownNote,
} from '@agendina/core'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react'
import { NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router'
import { z } from 'zod'
import { useCurrentPath, useCurrentState, useOnNavigation } from '../app/AppProviders.tsx'

const STORAGE_KEY = 'agendina.notes'

/** Layout id → the note its browser stands on. Each is checked when it is read. */
const Stored = z.record(z.string(), z.unknown())
type Stored = z.infer<typeof Stored>

/** What this tab has open, by layout id: what another tab stores later does not move it. */
const inThisTab = new Map<string, OpenNotes>()
const listeners = new Set<() => void>()

function readStored(): Stored {
  try {
    const parsed = Stored.safeParse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export function readOpenNotes(layoutId: string): OpenNotes {
  let open = inThisTab.get(layoutId)
  if (open === undefined) {
    const browser = NoteId.safeParse(readStored()[layoutId])
    open = { browser: browser.success ? browser.data : ROOT_NOTE, covers: {} }
    inThisTab.set(layoutId, open)
  }
  return open
}

function writeOpenNotes(layoutId: string, open: OpenNotes): void {
  inThisTab.set(layoutId, open)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), [layoutId]: open.browser }))
  } catch {
    // Blocked or full: it lasts as long as the tab.
  }
  for (const listener of listeners) listener()
}

/** Forgets what this tab has open, as a reload does (for tests, which share this module). */
export function forgetOpenNotes(): void {
  inThisTab.clear()
  takingBack = false
  parents.clear()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOpenNotes(layoutId: string): OpenNotes {
  return useSyncExternalStore(subscribe, () => readOpenNotes(layoutId))
}

/** How many levels above a note its history entry holds. Browsers limit the size of an entry. */
const MOST_LEVELS = 50

/** What a history entry holds of the notes that were open, beside what others keep in it. */
const EntryState = z.object({
  openNotes: z.object({
    layout: z.string(),
    browser: NoteId,
    covers: z.record(z.string(), z.object({ note: NoteId, over: z.string() })),
    /** This entry was added by `browse`: the one before it is what it was opened from. */
    added: z.literal(true).optional(),
    /** Where the note in the browser was, the nearest level first: for once it is deleted. */
    above: z.array(NoteId).optional().catch(undefined),
  }),
})

const notesInEntry = (state: unknown) => EntryState.safeParse(state).data?.openNotes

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

/** The layout on screen, if it has a notes browser. */
let layoutWithBrowser: string | undefined

/**
 * What to write an entry with, so that it holds the notes open now without another call: a new one,
 * or the present one, of which `state` is what it holds.
 */
export const stateWithNotes = (state?: unknown): unknown =>
  layoutWithBrowser === undefined
    ? state
    : entryWith(state, layoutWithBrowser, readOpenNotes(layoutWithBrowser))

/** Whether `takeBack` is going back: the browser stands where it should before it arrives. */
let takingBack = false

/**
 * Opens again what was open whenever Back, Forward or a reload arrives at a history entry. Every
 * entry holds what the browser of layout `layoutId` showed there: one that comes without is filled;
 * without a browser in the layout (`undefined`) entries are left as they are. In place of a note
 * for which `isGone` it opens the nearest one above.
 */
export function useOpenNotesHistory(
  layoutId: string | undefined,
  isGone: (key: string) => boolean,
): void {
  const location = useLocation()
  const arrivedBy = useNavigationType()
  const navigate = useNavigate()
  useLayoutEffect(() => {
    if (arrivedBy !== NavigationType.Pop) return
    const found = notesInEntry(location.state)
    const ownStep = takingBack
    takingBack = false
    if (found === undefined) return
    // From before a reload: what this tab has learnt since is newer.
    for (const [i, above] of (found.above ?? []).entries()) {
      const note = found.above?.[i - 1] ?? found.browser
      if (!parents.has(note)) parents.set(note, above)
    }
    if (!ownStep) {
      const note = found.browser
      const browser = isGone(note) ? nearestAbove(note, (key) => !isGone(key)) : note
      const open = { browser, covers: found.covers }
      writeOpenNotes(found.layout, open)
      if (browser === note) return
      const state = entryWith(location.state, found.layout, open)
      void navigate(location.pathname, { replace: true, state })
      return
    }
    // The note of this entry may have turned out to be gone meanwhile, and the browser moved on.
    const open = readOpenNotes(found.layout)
    if (open.browser === found.browser) return
    const state = entryWith(location.state, found.layout, open)
    void navigate(location.pathname, { replace: true, state })
  }, [location, arrivedBy, navigate, isGone])

  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  const onNavigation = useOnNavigation()
  useEffect(() => {
    layoutWithBrowser = layoutId
    if (layoutId === undefined) return
    const fill = () => {
      const state = currentState()
      if (notesInEntry(state) !== undefined) return
      const filled = entryWith(state, layoutId, readOpenNotes(layoutId))
      void navigate(currentPath(), { replace: true, state: filled })
    }
    fill()
    // Not from the rendered location: of two quick changes of day, only the last is rendered.
    // After the router is done with the navigation it tells about.
    const stop = onNavigation(() => {
      queueMicrotask(fill)
    })
    return () => {
      layoutWithBrowser = undefined
      stop()
    }
  }, [layoutId, navigate, currentPath, currentState, onNavigation])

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
}

export const OpenNotesContext = createContext<OpenNotesHere | undefined>(undefined)

export function useOpenNotesHere(): OpenNotesHere {
  const context = useContext(OpenNotesContext)
  if (context === undefined) throw new Error('Missing <OpenNotesContext>')
  return context
}

export const useOpenNotesActions = () => useOpenNotesActionsIn(useOpenNotesHere().layoutId)

/** Moves around the notes open in layout `layoutId`. */
export function useOpenNotesActionsIn(layoutId: string) {
  const navigate = useNavigate()
  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  return useMemo(() => {
    const replaceEntry = (open: OpenNotes) => {
      const state = entryWith(currentState(), layoutId, open)
      void navigate(currentPath(), { replace: true, state })
    }
    const inEntry = () => {
      const found = notesInEntry(currentState())
      return found?.layout === layoutId ? found : undefined
    }
    return {
      /** Shows note `browser` in the browser. Back returns to what is open now. */
      browse: (browser: string) => {
        const open = readOpenNotes(layoutId)
        if (open.browser === browser) return
        const next = { ...open, browser }
        replaceEntry(open)
        writeOpenNotes(layoutId, next)
        const { openNotes } = entryWith(undefined, layoutId, next)
        void navigate(currentPath(), { state: { openNotes: { ...openNotes, added: true } } })
      },
      /**
       * Moves the browser from `note`, which is gone, to the nearest place above for which
       * `isThere`, and returns that. Back does not return to `note`.
       */
      leave: (note: string, isThere: (key: string) => boolean): string => {
        const next = { ...readOpenNotes(layoutId), browser: nearestAbove(note, isThere) }
        writeOpenNotes(layoutId, next)
        if (inEntry() !== undefined) replaceEntry(next)
        return next.browser
      },
      /**
       * Undoes `browse(note)` from `before`, unless the browser has moved on since. Returns where
       * the browser is.
       */
      takeBack: (note: string, before: string): string => {
        const open = readOpenNotes(layoutId)
        if (open.browser !== note) return open.browser
        writeOpenNotes(layoutId, { ...open, browser: before })
        const entry = inEntry()
        if (entry?.browser === note && entry.added === true) {
          takingBack = true
          void navigate(-1)
        } else {
          // Another day was opened meanwhile.
          replaceEntry({ ...open, browser: before })
        }
        return before
      },
    }
  }, [layoutId, navigate, currentPath, currentState])
}
