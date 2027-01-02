import type { Note } from '@agendina/contract'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'
import { ApiError, type Api } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { useSession, type PageSaver, type Session } from '../auth/session.ts'
import { SAVE_DELAY_MS, retryDelay, type SaveStatus } from '../editor/autosave.ts'
import { savePageText } from '../editor/savePageText.ts'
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

/** What everything that shows a title shows of it. */
interface Shown {
  title: string
  status: SaveStatus
}

/**
 * The title of one note, for everything that shows it, and its only saver: saved shortly after
 * typing, and again after a failure, also when the note is no longer on screen. The last change
 * wins, so one from elsewhere waits while another is being typed.
 */
export class NoteTitleDocument implements PageSaver {
  readonly page: string
  private shown: Shown = { title: '', status: 'loading' }
  private readonly listeners = new Set<() => void>()
  /** The title that the server has, as of `revision`. */
  private saved = ''
  private revision = 0
  /** The last save failed, perhaps only on the way back: the server may have it all the same. */
  private failed = false
  private retries = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** The save under way. */
  private running: Promise<void> | undefined
  /** The note before it was gone. */
  private seen: Note | undefined

  constructor(
    private readonly key: string,
    private readonly api: Api,
    private readonly queryClient: QueryClient,
    private readonly session: Session,
  ) {
    this.page = `note/${key}`
  }

  get = (): Shown => this.shown

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  unsaved = (): boolean =>
    this.running !== undefined || this.failed || this.shown.title !== this.saved

  async settle(): Promise<boolean> {
    while (this.unsaved()) {
      if (this.session.hasEnded()) return false
      await (this.running ?? this.save())
      if (this.failed) return false
    }
    return true
  }

  /**
   * A safeguard: a title is saved before its note is deleted, and cannot be typed in until that is
   * done, so there should be nothing left to drop.
   */
  discard(): void {
    clearTimeout(this.timer)
    this.failed = false
    this.show({ title: this.saved })
    this.settled()
  }

  /** Its account signed out: nothing of the note stays here. */
  forget(): void {
    clearTimeout(this.timer)
    this.stopWatching()
    this.shown = { title: '', status: 'loading' }
    this.saved = ''
    this.revision = 0
    this.seen = undefined
  }

  /** Takes in the note as read from the server; its title only while none is being typed. */
  take(note: Note): void {
    if (note.revision >= (this.seen?.revision ?? 0)) this.seen = note
    if (this.unsaved() || note.revision <= this.revision) return
    this.revision = note.revision
    this.saved = note.title ?? ''
    this.show({ title: this.saved, status: 'saved' })
  }

  edit(typed: string): void {
    this.show({
      title: cleanTitle(typed),
      status: this.running === undefined ? 'dirty' : 'saving',
    })
    this.session.pages.add(this)
    window.addEventListener('online', this.onOnline)
    window.addEventListener('beforeunload', this.onBeforeUnload)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), SAVE_DELAY_MS)
  }

  /** Saves what is unsaved now, unless a save is under way, which goes on with it. */
  async save({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> {
    clearTimeout(this.timer)
    if (this.session.hasEnded()) {
      this.stopWatching()
      return
    }
    if (this.running !== undefined) return
    if (!this.unsaved()) {
      this.settled()
      return
    }
    this.running = this.send(this.shown.title, keepalive)
    this.show({ status: 'saving' })
    await this.running
  }

  /** Never rejects. */
  private async send(title: string, keepalive: boolean): Promise<void> {
    try {
      const note = await this.api
        .updateNote(this.key, { title }, { keepalive })
        .catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) {
            return this.bringBack(title, keepalive)
          }
          throw error
        })
      this.running = undefined
      this.failed = false
      this.retries = 0
      this.saved = note.title ?? ''
      this.revision = note.revision
      storeNote(this.queryClient, note)
    } catch {
      this.running = undefined
      this.failed = true
      if (this.session.hasEnded()) {
        this.stopWatching()
        return
      }
      this.show({ status: 'offline' })
      this.timer = setTimeout(() => void this.save(), retryDelay(this.retries))
      this.retries += 1
      return
    }
    // Typed on meanwhile, or the note came back with another title.
    if (this.unsaved()) void this.save()
    else this.settled()
  }

  /** What is typed wins over a deletion elsewhere, also a title: the note comes back with it. */
  private async bringBack(title: string, keepalive: boolean): Promise<Note> {
    // With the text it had. If text typed here or elsewhere was first, this is a conflict, and the
    // note is there again for the title to be saved as usual.
    const { content = '', revision = 0 } = this.seen ?? {}
    const { parentKey } = placeToComeBack(this.queryClient, this.key, this.seen)
    const options = { keepalive, title, parentKey }
    const result = await savePageText(this.api, 'note', this.key, content, revision, options)
    return result.status === 'conflict' ? result.current : result.note
  }

  private settled(): void {
    this.session.pages.delete(this)
    this.stopWatching()
    this.show({ status: this.revision === 0 ? 'loading' : 'saved' })
  }

  private readonly onOnline = () => void this.save()

  private readonly onBeforeUnload = (event: BeforeUnloadEvent) => {
    // While another account is signed in, it is not for them to know.
    const atRisk = this.unsaved() && !this.session.hasEnded() && !this.session.isAway()
    void this.save({ keepalive: true })
    if (atRisk) event.preventDefault()
  }

  private stopWatching(): void {
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('beforeunload', this.onBeforeUnload)
  }

  private show(change: Partial<Shown>): void {
    this.shown = { ...this.shown, ...change }
    for (const listener of this.listeners) listener()
  }
}

const titles = new WeakMap<Session, Map<string, NoteTitleDocument>>()

/** The title of note `key`: the same one for everything in this session that shows it. */
function noteTitleOf(
  key: string,
  api: Api,
  queryClient: QueryClient,
  session: Session,
): NoteTitleDocument {
  let ofSession = titles.get(session)
  if (ofSession === undefined) {
    const documents = new Map<string, NoteTitleDocument>()
    ofSession = documents
    titles.set(session, documents)
    session.whenEnded(() => {
      for (const document of documents.values()) document.forget()
      titles.delete(session)
    })
  }
  let title = ofSession.get(key)
  if (title === undefined) {
    title = new NoteTitleDocument(key, api, queryClient, session)
    ofSession.set(key, title)
  }
  return title
}

/** The title of note `key`, or of none. */
export function useNoteTitleDocument(key: string): NoteTitleDocument
export function useNoteTitleDocument(key: string | undefined): NoteTitleDocument | undefined
export function useNoteTitleDocument(key: string | undefined) {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  return useMemo(
    () => (key === undefined ? undefined : noteTitleOf(key, api, queryClient, session)),
    [key, api, queryClient, session],
  )
}

const noTitle = () => () => undefined

/** Whether the title of note `key` is still to be saved (or being saved), wherever it was typed. */
export function useTitleUnsaved(key: string | undefined): boolean {
  const document = useNoteTitleDocument(key)
  return useSyncExternalStore(
    document?.subscribe ?? noTitle,
    () => document !== undefined && document.unsaved(),
  )
}
