import type { Note, PageKind } from '@agendina/contract'
import { createContext, useContext, useState } from 'react'
import type { Choice } from './conflictViews.ts'

/** The choices made on a conflict screen, and which clashes they were made on. */
export interface Answers {
  choices: Choice[]
  decided: number[]
}

export interface Base {
  content: string
  revision: number
}

/** What it takes to show a page's conflict again, and to merge it with what came after. */
export interface Unresolved {
  /** The text both versions started from, and its revision. */
  base: Base
  mine: string
  /** The other version, as the server had it. */
  current: Note
  answers?: Answers | undefined
  /** The page on screen that shows it, or showed it last. */
  owner: symbol
}

/**
 * The pages whose conflict still needs a decision, kept while their editors are not on screen. In
 * memory only: nothing is stored on the device, and it belongs to one account's session, so that
 * another account never sees it.
 *
 * A page is on screen at most once (the contract refuses a layout with a page twice). Two showings
 * of one conflicted page would take it over from each other without end.
 */
export class UnresolvedPages {
  private readonly pages = new Map<string, Unresolved>()
  private readonly listeners = new Set<() => void>()

  get size(): number {
    return this.pages.size
  }

  get(kind: PageKind, key: string): Unresolved | undefined {
    return this.pages.get(`${kind}/${key}`)
  }

  set(kind: PageKind, key: string, page: Unresolved): void {
    this.pages.set(`${kind}/${key}`, page)
    this.notify()
  }

  /** Keeps the choices made so far; nothing on screen depends on them. */
  answer(kind: PageKind, key: string, answers: Answers): void {
    const page = this.get(kind, key)
    if (page !== undefined) page.answers = answers
  }

  delete(kind: PageKind, key: string): void {
    if (this.pages.delete(`${kind}/${key}`)) this.notify()
  }

  clear(): void {
    this.pages.clear()
    this.notify()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const UnresolvedContext = createContext<UnresolvedPages | undefined>(undefined)

/** The planner's; a page drawn without one (in a test) keeps its own, and only while it is up. */
export function useUnresolvedPages(): UnresolvedPages {
  const [own] = useState(() => new UnresolvedPages())
  return useContext(UnresolvedContext) ?? own
}

/** A name for this page on screen, which tells its own conflicts from those it takes over. */
export function useOwner(): symbol {
  const [owner] = useState(() => Symbol('page'))
  return owner
}
