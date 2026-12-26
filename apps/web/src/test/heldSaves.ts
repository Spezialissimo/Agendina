import { act } from '@testing-library/react'
import type { TestServer } from './server.ts'

/** What becomes of a held request: it arrives, fails, or arrives and its answer is lost. */
type Outcome = 'arrive' | 'fail' | 'arrive unanswered'

/**
 * Holds back the saving of settings until released: for what happens while a save is under way.
 * A request given up (aborted) fails like a browser's would. Call it before rendering. `sent` has
 * the settings of each request, in the order they were sent.
 */
export function holdSaves(server: TestServer) {
  const real = server.fetch
  const waiting: ((outcome: Outcome) => void)[] = []
  const sent: unknown[] = []
  server.fetch = async (input, init) => {
    if (init?.method !== 'PUT' || input !== '/api/settings') return real(input, init)
    sent.push(JSON.parse(init.body as string))
    const { signal } = init
    let settle: (outcome: Outcome) => void = () => undefined
    const givenUp = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        const held = waiting.indexOf(settle)
        if (held !== -1) waiting.splice(held, 1)
        reject(new DOMException('The request was aborted.', 'AbortError'))
      })
    })
    const released = new Promise<Outcome>((resolve) => {
      settle = resolve
      waiting.push(settle)
    })
    const outcome = await Promise.race([released, givenUp])
    if (outcome === 'fail') throw new TypeError('Failed to fetch')
    const response = await real(input, init)
    return outcome === 'arrive' ? response : givenUp
  }
  const settleOldest = (outcome: Outcome) =>
    act(async () => {
      waiting.shift()?.(outcome)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  return {
    sent,
    /** Lets the oldest held request arrive, or fail. */
    release: (arrives = true) => settleOldest(arrives ? 'arrive' : 'fail'),
    /** Lets the oldest held request arrive, and never answers it. */
    deliverWithoutAnswer: () => settleOldest('arrive unanswered'),
  }
}
