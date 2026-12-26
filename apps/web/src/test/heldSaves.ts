import { act } from '@testing-library/react'
import type { TestServer } from './server.ts'

/**
 * Holds back the saving of settings until released: for what happens while a save is under way.
 * Call it before rendering. `sent` has the settings of each request, in the order they were sent.
 */
export function holdSaves(server: TestServer) {
  const real = server.fetch
  const waiting: ((arrives: boolean) => void)[] = []
  const sent: unknown[] = []
  server.fetch = async (input, init) => {
    if (init?.method === 'PUT' && input === '/api/settings') {
      sent.push(JSON.parse(init.body as string))
      const arrives = await new Promise<boolean>((resolve) => waiting.push(resolve))
      if (!arrives) throw new TypeError('Failed to fetch')
    }
    return real(input, init)
  }
  return {
    sent,
    /** Lets the oldest held request arrive, or fail. */
    release: (arrives = true) =>
      act(async () => {
        waiting.shift()?.(arrives)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }),
  }
}
