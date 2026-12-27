import type { Note, PageKind } from '@agendina/contract'
import { ROOT_NOTE, merge3, type MergeChunk } from '@agendina/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Api } from '../api/client.ts'
import { type PageSaver, useSession } from '../auth/session.ts'
import { useApi } from '../app/AppProviders.tsx'
import { isDraft } from '../notes/newNote.ts'
import { useTitleUnsaved } from '../notes/noteTitle.ts'
import { placeToComeBack, storeNote, useKnownNote, type NotePlace } from '../notes/useNoteTree.ts'
import { useTemplateFor } from '../templates/useTemplate.ts'
import { SAVE_DELAY_MS, retryDelay, type SaveStatus } from './autosave.ts'
import { resolvedText } from './conflictViews.ts'
import { savePageText } from './savePageText.ts'
import { type Base, type Unresolved, useOwner, useUnresolvedPages } from './unresolved.ts'

interface Sync {
  /** The revision the local text is based on (0 before the note exists). */
  base: number
  /** The content of `base`, i.e. what the server has; the template for a page not written yet. */
  saved: string
  /** The template revision shown on a page not written yet; recorded when it is first saved. */
  templateRevision: number | undefined
  /** What the user sees. */
  text: string
  loaded: boolean
  inflight: boolean
  /** Settles when the save under way has. */
  running: Promise<void>
  /** Whether the last save failed. */
  failed: boolean
  conflicted: boolean
  retries: number
  timer: ReturnType<typeof setTimeout> | undefined
}

/**
 * The saved note of a page, shared by everything that shows the page. One just made here is not
 * asked for before the server has answered with it: that would find nothing, as if it were gone.
 */
export const noteQuery = (api: Api, kind: PageKind, key: string) => ({
  queryKey: ['note', kind, key],
  queryFn: () => api.getNote(kind, key),
  enabled: ({ state }: { state: { data?: Note | null | undefined } }) => !isDraft(state.data),
})

/** Two changes to `base` as one text; lines that both changed are both kept. */
function together(base: string, first: string, second: string): string {
  if (first === second) return first
  const merged = merge3(base, first, second)
  if (merged.status === 'clean') return merged.text
  return resolvedText(
    merged.chunks,
    merged.chunks.map(() => 'both'),
  )
}

/**
 * One page's text, kept in sync with the server: autosaves shortly after typing, merges in
 * changes saved elsewhere, and never overwrites text typed after a save was sent.
 *
 * `gone` is for a note that is not there (any more), with neither text nor a title still to be
 * saved: it is not an empty page to write in, and what shows it can leave. Text or a title still
 * to be saved brings a deleted note back.
 */
export function useNoteDocument(kind: PageKind, key: string) {
  const api = useApi()
  const queryClient = useQueryClient()
  const query = noteQuery(api, kind, key)
  const { queryKey } = query
  const note = useQuery(query)
  const known = useKnownNote(key, note)
  const template = useTemplateFor(kind, key)
  const unresolved = useUnresolvedPages()
  const owner = useOwner()
  // Days, weeks and the top note are there without being stored; any other note is not.
  const canBeGone = kind === 'note' && key !== ROOT_NOTE
  const titleUnsaved = useTitleUnsaved(canBeGone ? key : undefined)
  // What the note was called and where it was, before it was gone.
  const seen = useRef<NotePlace>(undefined)
  const session = useSession()
  // A conflict of this page that another showing of it kept: one left behind, or its last save.
  const kept = useSyncExternalStore(unresolved.subscribe, () => unresolved.get(kind, key))
  const [text, setText] = useState('')
  const [status, setStatus] = useState<SaveStatus>('loading')
  // `id` is new for each screen to show: what was chosen on another does not count for it.
  const [conflict, setConflict] = useState<
    { id: number; current: Note; chunks: MergeChunk[] } | undefined
  >(undefined)
  const screens = useRef(0)
  const sync = useRef<Sync>({
    base: 0,
    saved: '',
    templateRevision: undefined,
    text: '',
    loaded: false,
    inflight: false,
    running: Promise.resolve(),
    failed: false,
    conflicted: false,
    retries: 0,
    timer: undefined,
  })

  const show = (value: string) => {
    sync.current.text = value
    setText(value)
  }

  // Retries and follow-up saves call the latest `save` through this ref.
  const saveLater = useRef<() => Promise<void>>(() => Promise.resolve())

  // What signing out saves first. It stays listed when the page is left with text to save.
  const [saver] = useState<PageSaver>(() => {
    const unsaved = () => {
      const s = sync.current
      return s.inflight || (s.loaded && !s.conflicted && s.text !== s.saved)
    }
    const own: PageSaver = {
      page: `${kind}/${key}`,
      unsaved,
      settle: async () => {
        const s = sync.current
        while (unsaved()) {
          if (session.hasEnded()) return false
          await (s.inflight ? s.running : saveLater.current())
          if (s.failed) return false
        }
        return true
      },
      discard: () => {
        const s = sync.current
        clearTimeout(s.timer)
        s.conflicted = false
        setConflict(undefined)
        show(s.saved)
        setStatus('saved')
        session.pages.delete(own)
      },
    }
    return own
  })

  /** Shows that `mine` and `current`, both changes to `base`, need a decision, or merges them. */
  const merge = (base: Base, mine: string, current: Note, taken?: Unresolved) => {
    const s = sync.current
    // Another showing of the page kept a version that this one has not seen: it goes in too.
    const other = unresolved.get(kind, key)
    if (other !== undefined && other !== taken && other.owner !== owner) {
      // The older of the two bases is common to both; a newer one would hide what came between.
      if (other.base.revision <= base.revision) {
        base = other.base
        mine = together(base.content, other.mine, mine)
      } else {
        mine = together(base.content, mine, other.mine)
      }
      if (other.current.revision > current.revision) current = other.current
      s.text = mine
      setText(mine)
    }
    const merged = merge3(base.content, mine, current.content)
    if (merged.status === 'clean') {
      unresolved.delete(kind, key)
      s.conflicted = false
      setConflict(undefined)
      show(merged.text)
      return false
    }
    s.conflicted = true
    clearTimeout(s.timer)
    // Also one taken over from another showing: until it is decided, this holds the text.
    session.pages.add(saver)
    // Choices made about another version do not carry over.
    const same = taken?.current.revision === current.revision && taken.mine === mine
    const answers = same ? taken.answers : undefined
    unresolved.set(kind, key, { base, mine, current, answers, owner })
    setConflict({ id: ++screens.current, current, chunks: merged.chunks })
    setStatus('conflict')
    return true
  }

  // Load the note (or the template for a page not written yet), and later adopt newer revisions
  // from the server while the page is clean. Also checked again when the page becomes clean (the
  // status turns to saved): a newer revision may have arrived while it was not.
  useEffect(() => {
    const s = sync.current
    if (note.data != null) seen.current = note.data
    if (!s.loaded && unresolved.get(kind, key) !== undefined) return
    if (note.data === undefined || template.data === undefined) return
    if (note.data === null && canBeGone) return
    const fromTemplate = note.data === null ? (template.data ?? undefined) : undefined
    const revision = note.data?.revision ?? 0
    const content = note.data?.content ?? fromTemplate?.content ?? ''
    const clean = s.text === s.saved && !s.inflight
    const newTemplate =
      revision === 0 && s.base === 0 && fromTemplate?.revision !== s.templateRevision
    if (!s.loaded || (clean && (revision > s.base || newTemplate))) {
      s.loaded = true
      s.base = revision
      s.saved = content
      s.templateRevision = fromTemplate?.revision
      show(content)
      setStatus('saved')
    }
  }, [note.data, template.data, status, unresolved, kind, key, canBeGone])

  /** Takes `note` as the new base: the user's text now builds on top of it. */
  const adopt = (current: Note) => {
    const s = sync.current
    s.base = current.revision
    s.saved = current.content
    s.retries = 0
    if (kind === 'note') {
      storeNote(queryClient, current)
      return
    }
    // A late answer must not replace a newer revision fetched meanwhile; the page adopts that one
    // once it is clean.
    queryClient.setQueryData<Note | null>(queryKey, (cached) =>
      cached != null && cached.revision > current.revision ? cached : current,
    )
  }

  const save = useCallback(
    async ({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> => {
      const s = sync.current
      clearTimeout(s.timer)
      if (!s.loaded || s.inflight || s.conflicted || session.hasEnded()) return
      if (s.text === s.saved) {
        // Typed and erased again: nothing to save, and the page is clean once more.
        session.pages.delete(saver)
        setStatus('saved')
        return
      }
      s.inflight = true
      s.failed = false
      session.pages.add(saver)
      let done: () => void = () => undefined
      s.running = new Promise((resolve) => {
        done = resolve
      })
      const sent = s.text
      setStatus('saving')
      try {
        const result = await savePageText(api, kind, key, sent, s.base, {
          keepalive,
          templateRevision: s.base === 0 ? s.templateRevision : undefined,
          ...(canBeGone ? placeToComeBack(queryClient, key, seen.current) : {}),
        })
        if (result.status === 'conflict') {
          // Re-merge against what is on screen now (the user may have typed since sending).
          const base = { content: s.saved, revision: s.base }
          adopt(result.current)
          if (merge(base, s.text, result.current)) return
        } else {
          adopt(result.note)
          if (kind === 'day') void queryClient.invalidateQueries({ queryKey: ['notes'] })
          // Merged with changes from elsewhere: show them, unless the user typed meanwhile.
          if (s.text === sent && result.note.content !== sent) show(result.note.content)
        }
      } catch {
        s.failed = true
        if (session.hasEnded()) return
        setStatus('offline')
        s.timer = setTimeout(() => {
          void saveLater.current()
        }, retryDelay(s.retries))
        s.retries += 1
        return
      } finally {
        s.inflight = false
        done()
      }
      if (s.text !== s.saved) void saveLater.current()
      else {
        session.pages.delete(saver)
        setStatus('saved')
      }
    },
    // queryKey is derived from kind and key; `merge` from what does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, kind, key, queryClient, session, saver],
  )

  useEffect(() => {
    saveLater.current = () => save()
  }, [save])

  // Takes over a conflict kept for this page, on top of the newest version of the note.
  useEffect(() => {
    const s = sync.current
    // Not during a save from here, whose answer is to be merged with what that save was based on.
    if (kept === undefined || kept.owner === owner || s.inflight) return
    // What has just been asked for may be newer than what the cache held; offline it is not.
    if (!s.loaded && !note.isFetchedAfterMount && note.fetchStatus !== 'paused') return
    const current =
      note.data != null && note.data.revision > kept.current.revision ? note.data : kept.current
    // Typed here and not saved yet: kept as well.
    seen.current ??= current
    const typed = s.loaded && !s.conflicted && s.text !== s.saved
    const mine = typed ? together(kept.base.content, kept.mine, s.text) : kept.mine
    s.loaded = true
    s.base = current.revision
    s.saved = current.content
    s.text = mine
    setText(mine)
    if (!merge(kept.base, mine, current, kept)) {
      setStatus('dirty')
      void saveLater.current()
    }
    // `merge` is made anew on each render, from what does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kept, owner, note.data, note.isFetchedAfterMount, note.fetchStatus, status])

  const edit = useCallback(
    (value: string) => {
      const s = sync.current
      show(value)
      if (s.conflicted) return
      session.pages.add(saver)
      setStatus(s.inflight ? 'saving' : 'dirty')
      clearTimeout(s.timer)
      s.timer = setTimeout(() => void save(), SAVE_DELAY_MS)
    },
    [save, session, saver],
  )

  // Save right away when coming back online, when leaving the page, and warn before closing it.
  useEffect(() => {
    const s = sync.current
    const online = () => void save()
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (s.text !== s.saved && !s.conflicted) {
        void save({ keepalive: true })
        event.preventDefault()
      }
    }
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', beforeUnload)
      void save({ keepalive: true })
    }
  }, [save])

  /** Ends a conflict with `resolved` as the page text (saved on top of the other version). */
  const resolve = useCallback(
    (resolved: string) => {
      const s = sync.current
      unresolved.delete(kind, key)
      s.conflicted = false
      setConflict(undefined)
      show(resolved)
      if (resolved === s.saved) {
        session.pages.delete(saver)
        setStatus('saved')
      } else {
        setStatus('dirty')
        void saveLater.current()
      }
    },
    [unresolved, kind, key, session, saver],
  )

  /** Ends a conflict by taking the other version as it is. */
  const discard = useCallback(() => {
    unresolved.delete(kind, key)
    saver.discard()
  }, [unresolved, kind, key, saver])

  const isError = note.isError || template.isError
  const textUnsaved = status !== 'saved' && (status !== 'loading' || kept !== undefined)
  const gone = canBeGone && known === null && !textUnsaved && !titleUnsaved
  return { text, status, conflict, edit, resolve, discard, isError, gone }
}
