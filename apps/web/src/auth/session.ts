import { createContext, useContext, useState } from 'react'

/** Text of one page, or its title, that the server may not have yet. */
export interface PageSaver {
  /** Which page, so that two showings of it, or its text and its title, count as one. */
  page: string
  unsaved(): boolean
  /** Saves it now, after what is under way. False when that failed. */
  settle(): Promise<boolean>
}

/** How long signing out waits for the saves before it asks. */
const SAVE_LIMIT_MS = 10_000

/**
 * The signed-in planner's account: what of it is still to be saved, and whether anything may
 * still be written for it. It is closed by signing out.
 */
export class Session {
  /** The pages with text to save, on screen or left behind. */
  readonly pages = new Set<PageSaver>()
  private state: 'open' | 'closing' | 'closed' = 'open'

  /** Nothing is written while this is not so. */
  get open(): boolean {
    return this.state === 'open'
  }

  /** Signed out: what is still unsaved is dropped. */
  hasEnded(): boolean {
    return this.state === 'closed'
  }

  /** While signing out is under way; `reopen` when it failed. */
  close(): void {
    this.state = 'closing'
  }

  reopen(): void {
    this.state = 'open'
  }

  end(): void {
    this.state = 'closed'
    this.pages.clear()
  }

  /** Saves every page, and returns how many could not be saved in time. */
  async saveAll(): Promise<number> {
    const unsaved = () => [...this.pages].filter((page) => page.unsaved())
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

export const SessionContext = createContext<Session | undefined>(undefined)

/** The planner's; a page drawn without one (in a test) keeps its own. */
export function useSession(): Session {
  const [own] = useState(() => new Session())
  return useContext(SessionContext) ?? own
}
