import type { Note } from '@agendina/contract'
import { ROOT_NOTE, ROOT_TITLE } from '@agendina/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { useSession, type PageSaver } from '../auth/session.ts'
import { SAVE_DELAY_MS, noteQuery, retryDelay, type SaveStatus } from '../editor/useNoteDocument.ts'
import { placeToComeBack, storeNote } from './useNoteTree.ts'

const MAX_TITLE_LENGTH = 200
const characters = new Intl.Segmenter('und', { granularity: 'grapheme' })

/** `typed` as a title can be (`NoteTitle`): one line, cut between characters. */
export function cleanTitle(typed: string): string {
  const line = typed
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    // Halves of characters, which cannot be stored.
    .replace(/\p{Cs}/gu, '')
  if (line.length <= MAX_TITLE_LENGTH) return line
  let end = 0
  for (const { index, segment } of characters.segment(line)) {
    if (index + segment.length > MAX_TITLE_LENGTH) break
    end = index + segment.length
  }
  // Marks can be piled on one letter without end: such a character is cut after all.
  return line.slice(0, end === 0 ? MAX_TITLE_LENGTH : end).replace(/\p{Cs}$/u, '')
}

interface Sync {
  /** What the server has, as of `revision`. */
  saved: string
  revision: number
  /** What the user sees. */
  title: string
  inflight: boolean
  /** Settles when the save under way has. */
  running: Promise<void>
  /** Whether the last save failed. */
  failed: boolean
  retries: number
  timer: ReturnType<typeof setTimeout> | undefined
}

/**
 * The title of note `key`, kept in sync with the server like a page's text: saved shortly after
 * typing, again after a failure, and when the note is left. The last change wins, so one from
 * elsewhere waits while another is being typed. The top note's title is fixed.
 *
 * Another `key` needs another component (React's `key`), as with `useNoteDocument`.
 */
export function useNoteTitle(key: string): {
  title: string
  status: SaveStatus
  edit: (value: string) => void
} {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const { data: note } = useQuery(noteQuery(api, 'note', key))
  const [title, setTitle] = useState('')
  const [status, setStatus] = useState<SaveStatus>('loading')
  // The note before it was gone.
  const seen = useRef<Note>(undefined)
  const sync = useRef<Sync>({
    saved: '',
    revision: 0,
    title: '',
    inflight: false,
    running: Promise.resolve(),
    failed: false,
    retries: 0,
    timer: undefined,
  })

  // Retries and follow-up saves call the latest `save` through this ref.
  const saveLater = useRef<() => Promise<void>>(() => Promise.resolve())

  const [saver] = useState<PageSaver>(() => {
    const unsaved = () => sync.current.inflight || sync.current.title !== sync.current.saved
    return {
      page: `note/${key}`,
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
    }
  })

  // Adopts the server's title while none is being typed. Also checked when the status changes: a
  // newer one may have arrived while this one was being saved.
  useEffect(() => {
    if (note == null) return
    seen.current = note
    const s = sync.current
    if (s.inflight || s.title !== s.saved || note.revision <= s.revision) return
    s.revision = note.revision
    s.saved = note.title ?? ''
    s.title = s.saved
    setTitle(s.title)
    setStatus('saved')
  }, [note, status])

  const save = useCallback(
    async ({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> => {
      const s = sync.current
      clearTimeout(s.timer)
      if (s.inflight || session.hasEnded()) return
      if (s.title === s.saved) {
        // Typed and erased again.
        session.pages.delete(saver)
        setStatus(s.revision === 0 ? 'loading' : 'saved')
        return
      }

      /** Text typed wins over a deletion elsewhere, also a title: the note comes back with it. */
      const bringBack = async (title: string): Promise<Note> => {
        // With the text it had. If text typed here or elsewhere was first, this is a conflict, and
        // the note is there again for the title to be saved as usual.
        const { content = '', revision = 0 } = seen.current ?? {}
        const { parentKey } = placeToComeBack(queryClient, key, seen.current)
        const options = { keepalive, title, parentKey }
        const result = await api.saveNote('note', key, content, revision, options)
        return result.status === 'conflict' ? result.current : result.note
      }

      s.inflight = true
      s.failed = false
      session.pages.add(saver)
      let done: () => void = () => undefined
      s.running = new Promise((resolve) => {
        done = resolve
      })
      const sent = s.title
      setStatus('saving')
      try {
        const saved = await api
          .updateNote(key, { title: sent }, { keepalive })
          .catch((error: unknown) => {
            if (error instanceof ApiError && error.status === 404) return bringBack(sent)
            throw error
          })
        s.saved = saved.title ?? ''
        s.revision = saved.revision
        s.retries = 0
        storeNote(queryClient, saved)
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
      // Typed on meanwhile, or the note came back with another title.
      if (s.title !== s.saved) void saveLater.current()
      else {
        session.pages.delete(saver)
        setStatus('saved')
      }
    },
    [api, key, queryClient, session, saver],
  )

  useEffect(() => {
    saveLater.current = () => save()
  }, [save])

  const edit = useCallback(
    (value: string) => {
      if (key === ROOT_NOTE) return
      const s = sync.current
      s.title = cleanTitle(value)
      setTitle(s.title)
      session.pages.add(saver)
      setStatus(s.inflight ? 'saving' : 'dirty')
      clearTimeout(s.timer)
      s.timer = setTimeout(() => void save(), SAVE_DELAY_MS)
    },
    [key, save, session, saver],
  )

  // Save right away when coming back online, when leaving the note, and warn before closing it.
  useEffect(() => {
    const online = () => void save()
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!saver.unsaved()) return
      void save({ keepalive: true })
      event.preventDefault()
    }
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', beforeUnload)
      void save({ keepalive: true })
    }
  }, [save, saver])

  return key === ROOT_NOTE ? { title: ROOT_TITLE, status: 'saved', edit } : { title, status, edit }
}
