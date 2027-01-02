import type { Note, PageKind, Template } from '@agendina/contract'
import { ROOT_NOTE, merge3, type MergeChunk } from '@agendina/core'
import type { QueryClient } from '@tanstack/react-query'
import type { Api } from '../api/client.ts'
import type { PageSaver, Session } from '../auth/session.ts'
import { isDraft } from '../notes/newNote.ts'
import { placeToComeBack, storeNote, treeNow, type NotePlace } from '../notes/useNoteTree.ts'
import { SAVE_DELAY_MS, retryDelay, type SaveStatus } from './autosave.ts'
import { savePageText } from './savePageText.ts'
import { mayBeStored, withUnanswered } from './unanswered.ts'
import type { UnresolvedPages } from './unresolved.ts'

/** Two versions of the page to decide between. */
interface Conflict {
  /** New for each screen to show: what was chosen on another does not count for it. */
  id: number
  /** The text that both versions started from. */
  base: string
  /** The other version, as the server had it. */
  current: Note
  chunks: MergeChunk[]
}

/** What an editor shows of the page. */
interface Shown {
  text: string
  /** `text`, when it was changed from elsewhere last, not typed. */
  merged: string | undefined
  status: SaveStatus
  conflict: Conflict | undefined
  /** The conflict was left behind: it is not shown before `renew`. */
  waits: boolean
  /** The title of the note that was to be made for a link in the text, but could not be. */
  notMade: string | undefined
}

/** What was read from the server for a page: `undefined` is not known yet, `null` not there. */
interface Read {
  note: Note | null | undefined
  template: Pick<Template, 'content' | 'revision'> | null | undefined
}

const NOTHING: Shown = {
  text: '',
  merged: undefined,
  status: 'loading',
  conflict: undefined,
  waits: false,
  notMade: undefined,
}

/** The number of the last conflict screen, of any page. */
let screens = 0

/**
 * The text of one page, for the editor that shows it, and its only saver: saved shortly after
 * typing, and again after a failure, also when the page is no longer on screen. An editor that
 * shows the page again goes on with what is still to be saved or decided. It merges in changes
 * saved elsewhere, and overwrites neither them nor text typed after a save was sent.
 */
export class PageDocument implements PageSaver {
  readonly page: string
  private shown = NOTHING
  private readonly listeners = new Set<() => void>()
  /** How many editors show it. */
  private editors = 0
  /** Those that wait for it without showing it. */
  private readonly holders = new Set<object>()
  private loaded = false
  /** The revision that the text is based on (0 before the note exists). */
  private base = 0
  /** The content of `base`, i.e. what the server has; the template for a page not written yet. */
  private saved = ''
  /** The template revision shown on a page not written yet; recorded when it is first saved. */
  private templateRevision: number | undefined
  /** The save under way. */
  private running: Promise<void> | undefined
  /** The texts sent on top of `base` without an answer: the server may have them all the same. */
  private unanswered: string[] = []
  /** Whether the last save failed. */
  private failed = false
  private retries = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** What an editor read last: it may be newer than the text, and wait for that to be saved. */
  private read: Read | undefined
  /** What the note was called and where it was, before it was gone. */
  private seen: NotePlace | undefined
  /** Days, weeks and the top note are there without being stored; any other note is not. */
  private readonly canBeGone: boolean

  constructor(
    private readonly kind: PageKind,
    private readonly key: string,
    private readonly api: Api,
    private readonly queryClient: QueryClient,
    private readonly session: Session,
    private readonly unresolved: UnresolvedPages,
  ) {
    this.page = `${kind}/${key}`
    this.canBeGone = kind === 'note' && key !== ROOT_NOTE
  }

  get = (): Shown => this.shown

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The tab is about to close. */
  saveOnClosing(): void {
    void this.save({ keepalive: true })
  }

  /** An editor shows it, until it calls what this returns: then it is saved right away. */
  open(): () => void {
    this.editors += 1
    return () => {
      this.editors -= 1
      if (this.editors === 0) {
        this.show({ waits: this.shown.conflict !== undefined, notMade: undefined })
      }
      void this.save({ keepalive: true })
    }
  }

  /** Its text is kept, on screen or not, until what this returns is called. */
  hold(): () => void {
    const holder = {}
    this.holders.add(holder)
    return () => {
      if (this.holders.delete(holder)) void this.save()
    }
  }

  /**
   * Note `title` could not be made: `change` takes the links to it out of the text as it is by now,
   * and the page says so, once it is on screen.
   */
  takeBack(change: (text: string) => string, title: string): void {
    const { text, conflict } = this.shown
    const without = change(text)
    if (!this.loaded || without === text) return
    // Saving it would bring the note back. Text still to be saved does so in any case.
    if (this.canBeGone && !this.unsaved() && conflict === undefined && this.isDeleted()) return
    this.show({ notMade: title })
    if (conflict === undefined) {
      this.edit(without)
      return
    }
    if (this.merge(conflict.base, without, conflict.current)) return
    this.show({ status: 'dirty' })
    void this.save()
  }

  /** A note made from here, without a link to it, could not be made. */
  sayNotMade(title: string): void {
    this.show({ notMade: title })
  }

  private isDeleted(): boolean {
    const note = this.queryClient.getQueryData<Note | null>(['note', 'note', this.key])
    return note === null || (!isDraft(note) && treeNow(this.queryClient)?.has(this.key) === false)
  }

  /** The note was deleted: nothing here waits for it any more, or brings it back. */
  drop(): void {
    this.holders.clear()
    this.discard()
  }

  unsaved(): boolean {
    return this.running !== undefined || (this.shown.conflict === undefined && this.isPending())
  }

  async settle(): Promise<boolean> {
    while (this.unsaved()) {
      if (this.session.hasEnded()) return false
      await (this.running ?? this.save())
      if (this.failed) return false
    }
    return true
  }

  /** Drops what is unsaved, or takes the other version of a conflict as it is. */
  discard = (): void => {
    this.unresolved.delete(this.kind, this.key)
    this.show({ text: this.saved, conflict: undefined })
    this.unanswered = []
    // Read anew after a save under way, whose answer is not about the text shown from now on.
    if (this.running !== undefined) this.loaded = false
    this.settled()
  }

  /** Its account signed out: nothing of the page stays here. */
  forget(): void {
    this.unlist()
    this.empty()
    this.show(NOTHING)
  }

  /**
   * Takes in what was read from the server: loads the page, or, while nothing here is unsaved,
   * adopts a newer revision.
   */
  take(read: Read): void {
    this.read = read
    if (read.note != null) this.seen = read.note
    this.adoptRead()
  }

  /**
   * An editor shows a conflict that was left behind, with `note` as the server has it now: one that
   * is newer than the other version takes its place.
   */
  renew(note: Note | null | undefined): void {
    this.show({ waits: false })
    const { conflict, text } = this.shown
    if (conflict === undefined || note == null || note.revision <= conflict.current.revision) return
    this.base = note.revision
    this.saved = note.content
    if (this.merge(conflict.base, text, note)) return
    this.show({ status: 'dirty' })
    void this.save()
  }

  edit = (text: string): void => {
    if (this.shown.conflict !== undefined) {
      this.show({ text })
      return
    }
    this.show({ text, merged: undefined, status: this.running === undefined ? 'dirty' : 'saving' })
    this.session.pages.add(this)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), SAVE_DELAY_MS)
  }

  /** Ends a conflict with `text` for the page (saved on top of the other version). */
  resolve = (text: string): void => {
    this.unresolved.delete(this.kind, this.key)
    this.show({ text, merged: undefined, conflict: undefined, status: 'dirty' })
    void this.save()
  }

  private isChanged(): boolean {
    return this.loaded && this.shown.text !== this.saved
  }

  /** Whether the server may have another text than the one on screen. */
  private isPending(): boolean {
    return this.isChanged() || (this.loaded && this.unanswered.length > 0)
  }

  /** Saves what is unsaved now, unless a save is under way, which goes on with it. */
  private async save({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> {
    clearTimeout(this.timer)
    if (!this.loaded || this.running !== undefined || this.shown.conflict !== undefined) return
    if (!this.isPending()) {
      // Typed and erased again: nothing to save, and the page is clean once more.
      this.settled()
      return
    }
    this.session.pages.add(this)
    this.failed = false
    this.running = this.send(this.shown.text, keepalive)
    this.show({ status: 'saving' })
    await this.running
  }

  /** Never rejects. */
  private async send(sent: string, keepalive: boolean): Promise<void> {
    try {
      const result =
        sent === this.saved ? await this.readBack() : await this.sendText(sent, keepalive)
      // The answer to an earlier save was lost, and there is nothing else in this one.
      const isOwn = (theirs: string) =>
        mayBeStored(theirs, { sent, unanswered: this.unanswered, base: this.storedBase() })
      if (result.status === 'nothing arrived') {
        this.unanswered = []
        this.retries = 0
        this.running = undefined
      } else if (!this.loaded) {
        // Discarded meanwhile.
        this.adopt(result.status === 'conflict' ? result.current : result.note)
        this.running = undefined
      } else if (result.status === 'conflict') {
        const base = this.saved
        const own = isOwn(result.current.content)
        this.adopt(result.current)
        this.running = undefined
        // With what is on screen now: the user may have typed since it was sent.
        if (!own && this.merge(base, this.shown.text, result.current)) return
      } else {
        const own = isOwn(result.note.content)
        this.adopt(result.note)
        this.running = undefined
        if (this.kind === 'day') void this.queryClient.invalidateQueries({ queryKey: ['notes'] })
        // Merged with changes from elsewhere: they go into the text on screen, which may have been
        // typed on since. That builds on the text sent, not on the merged one, which has them.
        if (!own && this.merge(sent, this.shown.text, result.note)) return
      }
    } catch {
      this.running = undefined
      this.failed = true
      if (!this.loaded) {
        // Discarded or signed out meanwhile: nothing of it stays here.
        this.settled()
        return
      }
      this.unanswered = withUnanswered(this.unanswered, sent)
      this.show({ status: 'offline' })
      this.timer = setTimeout(() => void this.save(), retryDelay(this.retries))
      this.retries += 1
      return
    }
    if (this.isPending()) void this.save()
    else this.settled()
  }

  private sendText(text: string, keepalive: boolean) {
    return savePageText(this.api, this.kind, this.key, text, this.base, {
      keepalive,
      templateRevision: this.base === 0 ? this.templateRevision : undefined,
      ...(this.canBeGone ? placeToComeBack(this.queryClient, this.key, this.seen) : {}),
    })
  }

  /**
   * In place of a save, when what was typed is taken out again but may be stored: asks, as sending
   * the old text would write on a page that nobody wrote on.
   */
  private async readBack() {
    const current = await this.api.getNote(this.kind, this.key)
    return current === null || current.revision <= this.base
      ? ({ status: 'nothing arrived' } as const)
      : ({ status: 'conflict', current } as const)
  }

  /** The text that the server merges a save from: it knows nothing of the template on screen. */
  private storedBase(): string {
    return this.base === 0 ? '' : this.saved
  }

  /** Takes `note` as the new base: the user's text now builds on top of it. */
  private adopt(note: Note): void {
    this.base = note.revision
    this.saved = note.content
    this.unanswered = []
    this.retries = 0
    if (this.kind === 'note') {
      storeNote(this.queryClient, note)
      return
    }
    // A late answer must not replace a newer revision fetched meanwhile; the page adopts that one
    // once it is clean.
    this.queryClient.setQueryData<Note | null>(['note', this.kind, this.key], (cached) =>
      cached != null && cached.revision > note.revision ? cached : note,
    )
  }

  /** Merges `mine` and `current`, both changes to `base`. True when that needs a decision. */
  private merge(base: string, mine: string, current: Note): boolean {
    const merged = merge3(base, mine, current.content)
    if (merged.status === 'clean') {
      this.unresolved.delete(this.kind, this.key)
      this.show({ text: merged.text, merged: merged.text, conflict: undefined })
      return false
    }
    clearTimeout(this.timer)
    // It stays listed, with text that only exists here, but is not saved until it is decided.
    // Choices made about another version do not carry over.
    this.unresolved.add(this.kind, this.key)
    const conflict = { id: ++screens, base, current, chunks: merged.chunks }
    this.show({
      text: mine,
      merged: undefined,
      conflict,
      status: 'conflict',
      waits: this.editors === 0,
    })
    return true
  }

  private adoptRead(): void {
    const { note, template } = this.read ?? {}
    if (note === undefined || template === undefined) return
    if (note === null && this.canBeGone) return
    if (!this.loaded && this.running !== undefined) return
    const fromTemplate = note === null ? (template ?? undefined) : undefined
    const revision = note?.revision ?? 0
    if (this.loaded) {
      if (this.shown.conflict !== undefined || this.unsaved()) return
      const newTemplate =
        revision === 0 && this.base === 0 && fromTemplate?.revision !== this.templateRevision
      if (revision <= this.base && !newTemplate) return
    }
    this.loaded = true
    this.base = revision
    this.saved = note?.content ?? fromTemplate?.content ?? ''
    this.templateRevision = fromTemplate?.revision
    this.show({ text: this.saved, merged: this.saved, status: 'saved' })
  }

  /** Nothing is left to be saved or decided. */
  private settled(): void {
    this.unlist()
    if (this.editors + this.holders.size === 0) {
      // The next editor reads the page anew.
      this.empty()
      this.show({ ...NOTHING, notMade: this.shown.notMade })
      return
    }
    this.show({ status: this.loaded ? 'saved' : 'loading' })
    // A newer revision may have arrived while it was not clean.
    this.adoptRead()
  }

  private empty(): void {
    this.loaded = false
    this.base = 0
    this.saved = ''
    this.templateRevision = undefined
    this.unanswered = []
    this.failed = false
    this.retries = 0
    this.read = undefined
    this.seen = undefined
  }

  private unlist(): void {
    clearTimeout(this.timer)
    this.session.pages.delete(this)
  }

  private show(change: Partial<Shown>): void {
    this.shown = { ...this.shown, ...change }
    for (const listener of this.listeners) listener()
  }
}

const documents = new WeakMap<Session, Map<string, PageDocument>>()

/** Forgets the text of those of the notes `keys`, which were deleted, that this session has. */
export function dropPages(session: Session, keys: ReadonlySet<string>): void {
  for (const key of keys) documents.get(session)?.get(`note/${key}`)?.drop()
}

/** The text of a page: the same one for everything in this session that shows it. */
export function pageDocumentOf(
  kind: PageKind,
  key: string,
  {
    api,
    queryClient,
    session,
    unresolved,
  }: { api: Api; queryClient: QueryClient; session: Session; unresolved: UnresolvedPages },
): PageDocument {
  let ofSession = documents.get(session)
  if (ofSession === undefined) {
    const pages = new Map<string, PageDocument>()
    ofSession = pages
    documents.set(session, pages)
    session.whenEnded(() => {
      for (const page of pages.values()) page.forget()
      documents.delete(session)
    })
  }
  let page = ofSession.get(`${kind}/${key}`)
  if (page === undefined) {
    page = new PageDocument(kind, key, api, queryClient, session, unresolved)
    ofSession.set(page.page, page)
  }
  return page
}
