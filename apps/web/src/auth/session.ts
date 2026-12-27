import type { QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useState } from 'react'
import type { Api } from '../api/client.ts'
import { newQueryClient } from '../app/AppProviders.tsx'
import { UnresolvedPages } from '../editor/unresolved.ts'

/** Text of one page, or its title, that the server may not have yet. */
export interface PageSaver {
  /** Which page, so that two showings of it, or its text and its title, count as one. */
  page: string
  unsaved(): boolean
  /** Saves it now, after what is under way. False when that failed. */
  settle(): Promise<boolean>
  /** Drops what is unsaved or undecided: the page is deleted, and nothing brings it back. */
  discard(): void
  /** Sends it so that it outlasts the tab; not there for one that listens for that by itself. */
  saveOnClosing?(): void
}

/** How long signing out, or deleting a note, waits for the saves. */
const SAVE_LIMIT_MS = 10_000

/**
 * The signed-in planner's account: what of it is still to be saved or decided, and whether
 * anything may still be written for it. It is closed by signing out. A login that only expires
 * leaves it open, for when the same account signs in again.
 */
export class Session {
  /** The pages with text to save, on screen or left behind. */
  readonly pages = new Set<PageSaver>()
  /** The pages whose conflict still needs a decision. */
  readonly unresolved = new UnresolvedPages()
  /** What would be lost if the planner went: changes that only a Save button saves. */
  readonly drafts = new Set<object>()
  /** What else is to be forgotten with it. */
  private readonly atEnd = new Set<() => void>()
  private state: 'open' | 'closing' | 'away' | 'closed' = 'open'

  /** Nothing is written while this is not so. */
  get open(): boolean {
    return this.state === 'open'
  }

  /** Another account is signed in: what is unsaved here waits, unsent, for this one. */
  isAway(): boolean {
    return this.state === 'away'
  }

  leave(): void {
    if (!this.hasEnded()) this.state = 'away'
  }

  /** Signed out: what is still unsaved is dropped. */
  hasEnded(): boolean {
    return this.state === 'closed'
  }

  /** Its account is signed in, again or still. */
  enter(): void {
    if (!this.hasEnded()) this.state = 'open'
  }

  /** While signing out is under way; `reopen` when it failed. */
  close(): void {
    this.state = 'closing'
  }

  /** Not once another account is signed in: that can come before the failure. */
  reopen(): void {
    if (this.state === 'closing') this.state = 'open'
  }

  /** Signs out for good: nothing of the account stays in memory. */
  end(): void {
    this.state = 'closed'
    // Their retries would keep the text for as long as they wait.
    for (const saver of [...this.pages]) saver.discard()
    this.pages.clear()
    this.unresolved.clear()
    for (const forget of this.atEnd) forget()
    this.atEnd.clear()
  }

  whenEnded(forget: () => void): void {
    this.atEnd.add(forget)
  }

  /** The tab is about to close: saves what it can, and says whether something may be lost. */
  saveOnClosing(): boolean {
    // While another account is signed in, it is not for them to know.
    if (this.hasEnded() || this.isAway()) return false
    const unsaved = [...this.pages].filter((page) => page.unsaved())
    for (const page of unsaved) page.saveOnClosing?.()
    return unsaved.length > 0
  }

  /** Saves every page, and returns how many could not be saved in time. */
  saveAll(): Promise<number> {
    return this.save(() => true)
  }

  /** The same for the pages for which `which`. */
  async save(which: (saver: PageSaver) => boolean): Promise<number> {
    const unsaved = () => [...this.pages].filter((page) => which(page) && page.unsaved())
    const failed = new Set<PageSaver>()
    // Again after each round: a save can leave another page, or more text, to be saved.
    const save = async () => {
      for (;;) {
        const pending = unsaved().filter((page) => !failed.has(page))
        if (pending.length === 0) return
        await Promise.all(
          pending.map(async (page) => {
            if (!(await page.settle())) failed.add(page)
          }),
        )
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SAVE_LIMIT_MS)
    })
    await Promise.race([save(), limit])
    clearTimeout(timer)
    return new Set(unsaved().map(({ page }) => page)).size
  }
}

/** A session with the API client that writes for it, and what was read or answered for it. */
interface Account {
  session: Session
  api: Api
  /** Its own, so that an answer that comes once another account is signed in is not shown to it. */
  queryClient: QueryClient
}

/** The accounts signed in to in this tab, at most one at a time. */
export class Accounts {
  private readonly known = new Map<string, Account>()

  /**
   * Whether closing the tab would lose something. Not while another account is signed in: it is not
   * for them to know.
   */
  unsaved(): boolean {
    return [...this.known.values()].some(
      ({ session }) => session.open && [...session.pages].some((page) => page.unsaved()),
    )
  }

  /**
   * Account `userId` is signed in: the same session as before, unless that was signed out, so that
   * what is unsaved in it still has its one saver. What was read before is read again. `refused` is
   * told when the server says that the account is no longer the one signed in.
   */
  enter(userId: string, api: Api, refused: () => void = () => undefined): Account {
    for (const [id, { session }] of this.known) {
      if (id !== userId) session.leave()
    }
    let account = this.known.get(userId)
    if (account === undefined) {
      const session = new Session()
      const queryClient = newQueryClient()
      const ownApi = api.forAccount(
        userId,
        () => session.open,
        () => session.hasEnded(),
        () => {
          // A draft stays on screen, where it can be saved once the account is signed in again in
          // another tab. The live updates soon find out again.
          if (session.open && session.drafts.size === 0) refused()
        },
      )
      account = { session, api: ownApi, queryClient }
      this.known.set(userId, account)
      session.whenEnded(() => {
        this.known.delete(userId)
        queryClient.clear()
      })
    }
    account.queryClient.clear()
    account.session.enter()
    return account
  }
}

export const SessionContext = createContext<Session | undefined>(undefined)

/** The planner's; a page drawn without one (in a test) keeps its own. */
export function useSession(): Session {
  const [own] = useState(() => new Session())
  return useContext(SessionContext) ?? own
}
