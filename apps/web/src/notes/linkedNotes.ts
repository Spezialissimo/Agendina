import type { Note } from '@agendina/contract'
import { pageLink, ROOT_NOTE } from '@agendina/core'
import type { QueryClient } from '@tanstack/react-query'
import { ApiError, type Api } from '../api/client.ts'
import { withinTime } from '../app/timeLimit.ts'
import type { PageSaver, Session } from '../auth/session.ts'
import { retryDelay } from '../editor/autosave.ts'
import type { Linking } from '../editor/linkMenu.ts'
import type { PageDocument } from '../editor/pageDocument.ts'
import { linkRemovals, withoutLinksTo, type WrittenLink } from '../editor/pageLinks.ts'
import { draftNote, forgetDraft, isDraft, isWritten, newNoteKey } from './newNote.ts'
import { addToTree, refreshNoteLists, removeFromTree, storeNote, treeNow } from './useNoteTree.ts'

/** How long the server may take to answer, and how often it is asked. */
const CREATE_LIMIT_MS = 10_000
const TRIES = 3

interface Desk {
  api: Api
  queryClient: QueryClient
  session: Session
}

interface NewNote {
  key: string
  title: string
  parentKey: string
}

/** A note that links were already written to: until the server has it, or they are taken back. */
class NoteBeingMade implements PageSaver {
  readonly page: string
  private readonly links = new Map<PageDocument, { written: WrittenLink[]; release: () => void }>()
  private ended = false
  private readonly outcome: Promise<boolean>

  constructor(
    private readonly note: NewNote,
    private readonly desk: Desk,
    /** Not made: `written` were the links to it on `page`. */
    private readonly onTakenBack: (page: PageDocument, written: WrittenLink[]) => void,
    private readonly onEnd: () => void,
  ) {
    this.page = `note/${note.key}`
    desk.session.pages.add(this)
    // Shown and written in at once, like a note made with "New note here".
    const { key, title, parentKey } = note
    desk.queryClient.setQueryData<Note | null>(
      ['note', 'note', key],
      draftNote(key, parentKey, title),
    )
    addToTree(desk.queryClient, note)
    this.outcome = this.create()
  }

  get key(): string {
    return this.note.key
  }

  /** Made, taken back, or no longer wanted. */
  private readonly isOver = (): boolean => this.ended

  unsaved = (): boolean => !this.isOver()

  settle = (): Promise<boolean> => this.outcome

  discard(): void {
    this.end()
  }

  /** The text with the link is saved then too, and must not lead to nothing. */
  saveOnClosing(): void {
    void this.desk.api.createNote(this.note, { keepalive: true }).catch(() => undefined)
  }

  /** A link to it was written on `page`, which is kept until it is known whether it stays. */
  linkedFrom(page: PageDocument, link: WrittenLink): void {
    const on = this.links.get(page) ?? { written: [], release: page.hold() }
    on.written.push(link)
    this.links.set(page, on)
  }

  /** It was made from `page`, which has no link to it, and is kept to say so if it fails. */
  madeFrom(page: PageDocument): void {
    this.links.set(page, { written: [], release: page.hold() })
  }

  /** Never rejects. Returns whether the note is there, or will be. */
  private async create(): Promise<boolean> {
    const { api, queryClient, session } = this.desk
    const { key, title, parentKey } = this.note
    for (let tries = 1; !this.isOver(); tries++) {
      try {
        const note = await withinTime(CREATE_LIMIT_MS, (signal) =>
          api.createNote(this.note, { keepalive: true, signal }),
        )
        // Signed out or deleted meanwhile.
        if (this.isOver()) return false
        storeNote(queryClient, note)
        this.end()
        return true
      } catch (error) {
        if (tries === TRIES || this.isRefused(error, parentKey)) break
        await new Promise((resolve) => setTimeout(resolve, retryDelay(tries - 1)))
      }
    }
    if (this.isOver()) return false
    session.pages.delete(this)
    const isStored = (treeNow(queryClient)?.get(key)?.revision ?? 0) > 0
    if (isStored || isWritten(queryClient, session, key)) {
      if (isStored) forgetDraft(queryClient, key)
      this.end()
      return true
    }
    queryClient.setQueryData<Note | null>(['note', 'note', key], null)
    removeFromTree(queryClient, key)
    // It may be there after all, with only the answers lost.
    refreshNoteLists(queryClient)
    for (const [page, { written }] of this.links) {
      if (written.length === 0) page.sayNotMade(title)
      else page.takeBack((text) => withoutLinksTo(text, key, written), title)
      this.onTakenBack(page, written)
    }
    this.end()
    return false
  }

  /** Asking again would change nothing, unless the note it goes into is itself only being made. */
  private isRefused(error: unknown, parentKey: string): boolean {
    if (!(error instanceof ApiError) || error.status >= 500) return false
    const parent = ['note', 'note', parentKey]
    return !isDraft(this.desk.queryClient.getQueryData<Note | null>(parent))
  }

  private end(): void {
    if (this.isOver()) return
    this.ended = true
    this.desk.session.pages.delete(this)
    this.onEnd()
    for (const { release } of this.links.values()) release()
    this.links.clear()
  }
}

type NotMade = Parameters<Linking['whenNotMade']>[0]

/** The notes made from a page: for the links written with `[[`, and by "New note here" on a day. */
export class LinkedNotes {
  private readonly making = new Map<string, NoteBeingMade>()
  private readonly listeners = new Map<PageDocument, Set<NotMade>>()

  constructor(private readonly desk: Desk) {}

  /** Makes a note, and returns the link to it, which is to be written now in place of `typed`. */
  make(note: Omit<NewNote, 'key'>, page: PageDocument, typed: string): string {
    const making = this.begin(note)
    const link = pageLink(note.title, { kind: 'note', key: making.key })
    making.linkedFrom(page, { link, typed })
    return link
  }

  /** Makes a note without a title in the top one, and returns its key. */
  makeUntitled(page: PageDocument): string {
    const making = this.begin({ title: '', parentKey: ROOT_NOTE })
    making.madeFrom(page)
    return making.key
  }

  private begin(note: Omit<NewNote, 'key'>): NoteBeingMade {
    const key = newNoteKey()
    const making = new NoteBeingMade(
      { ...note, key },
      this.desk,
      (on, written) => {
        const removals = (text: string) => linkRemovals(text, key, written)
        for (const listener of this.listeners.get(on) ?? []) listener(removals)
      },
      () => {
        this.making.delete(key)
      },
    )
    this.making.set(key, making)
    return making
  }

  /** `link` to note `key` is being written on `page`: it goes too if that note is not made. */
  linked(key: string, page: PageDocument, link: WrittenLink): void {
    this.making.get(key)?.linkedFrom(page, link)
  }

  /** As `Linking` has it, for `page`. */
  whenNotMade(page: PageDocument, listener: NotMade): () => void {
    const ofPage = this.listeners.get(page) ?? new Set()
    this.listeners.set(page, ofPage.add(listener))
    return () => {
      ofPage.delete(listener)
      if (ofPage.size === 0) this.listeners.delete(page)
    }
  }
}

const ofSessions = new WeakMap<Session, LinkedNotes>()

export function linkedNotesOf(desk: Desk): LinkedNotes {
  let notes = ofSessions.get(desk.session)
  if (notes === undefined) {
    notes = new LinkedNotes(desk)
    ofSessions.set(desk.session, notes)
  }
  return notes
}
