/** How a page and its title are saved while they are written. */

export type SaveStatus = 'loading' | 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict'

/** How long after the last key press. */
export const SAVE_DELAY_MS = 700
const RETRY_DELAYS_MS = [1000, 3000, 10_000]
const LONGEST_RETRY_MS = 30_000

/** How long to wait before trying again, after `retries` attempts to do so. */
export const retryDelay = (retries: number) => RETRY_DELAYS_MS[retries] ?? LONGEST_RETRY_MS
