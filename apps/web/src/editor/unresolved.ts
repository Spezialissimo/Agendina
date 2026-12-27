import type { PageKind } from '@agendina/contract'
import { createContext, useContext, useState } from 'react'
import type { Choice } from './conflictViews.ts'

/** The choices made on a conflict screen, and which clashes they were made on. */
export interface Answers {
  choices: Choice[]
  decided: number[]
}

/** What is kept of a conflict beside its versions. */
interface Unresolved {
  answers?: Answers
}

/**
 * The pages whose conflict still needs a decision, on screen or not, with the choices made on it so
 * far; the versions are with the text (`PageDocument`). In memory only: nothing is stored on the
 * device, and it belongs to one account's session, so that another account never sees it.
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

  /** A new conflict, or another one: no choice is made on it yet. */
  add(kind: PageKind, key: string): void {
    this.pages.set(`${kind}/${key}`, {})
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
