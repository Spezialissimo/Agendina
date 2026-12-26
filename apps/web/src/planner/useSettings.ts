import type { UserSettings } from '@agendina/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApi } from '../app/AppProviders.tsx'

const SETTINGS_QUERY = ['settings'] as const
const SAVE_DELAY_MS = 400
const RETRY_DELAY_MS = 5000

/**
 * The user's settings, and an `update` that applies immediately and saves shortly after. A change
 * that could not be saved is kept and retried (`saveFailed` meanwhile), also when the connection
 * comes back.
 */
export function useSettings() {
  const api = useApi()
  const queryClient = useQueryClient()
  const loaded = useQuery({ queryKey: SETTINGS_QUERY, queryFn: () => api.settings() })
  // The change not saved yet. It is shown instead of the loaded settings, so that settings
  // fetched again meanwhile (e.g. on window focus) do not undo it on screen.
  const [unsaved, setUnsaved] = useState<UserSettings | undefined>(undefined)
  const [saveFailed, setSaveFailed] = useState(false)
  const latest = useRef<UserSettings | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // The requests run one at a time: of two under way, the older could arrive last and undo the
  // other.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)
  const inTurn = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    waiting.current += 1
    const run = queue.current.then(task).finally(() => {
      waiting.current -= 1
    })
    queue.current = run.catch(() => undefined)
    return run
  }, [])

  // The turn asked for and not yet taken: it will send the newest, so one is enough. Without it
  // the retries of a server that does not answer would pile up.
  const nextFlush = useRef<Promise<void>>(undefined)
  const savesAsked = useRef(0)

  /** Sends one version of the settings. A change made meanwhile stays unsaved, for its turn. */
  const send = useCallback(
    async (settings: UserSettings, { keepalive = false } = {}): Promise<boolean> => {
      try {
        const saved = await api.saveSettings(settings, { keepalive })
        if (latest.current !== undefined && latest.current !== settings) return true
        latest.current = undefined
        queryClient.setQueryData(SETTINGS_QUERY, saved)
        setUnsaved(undefined)
        setSaveFailed(false)
        return true
      } catch {
        if (latest.current === settings) setSaveFailed(true)
        return false
      }
    },
    [api, queryClient],
  )

  /** Saves the unsaved change right away. Never rejects: a failure is retried later. */
  const flush = useCallback(
    async ({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> => {
      clearTimeout(timer.current)
      timer.current = undefined
      const settings = latest.current
      // A closing page cannot wait for its turn.
      if (keepalive && settings !== undefined) {
        const busy = waiting.current > 0
        const sent = send(settings, { keepalive })
        // What is under way may arrive after this one: if the page lives on, send it again.
        if (busy) void inTurn(async () => ((await sent) ? send(settings) : false))
        await sent
        return
      }
      if (nextFlush.current !== undefined) return nextFlush.current
      const asked = savesAsked.current
      const run: Promise<void> = inTurn(async () => {
        if (nextFlush.current === run) nextFlush.current = undefined
        // A `save` asked for meanwhile has what was waiting then, and what was changed after it
        // must not be sent before it.
        if (savesAsked.current !== asked) return
        // Read at its turn: the newest, or nothing when that has been saved meanwhile.
        if (latest.current !== undefined) await send(latest.current)
      })
      nextFlush.current = run
      return run
    },
    [send, inTurn],
  )

  // A change made just before leaving the planner or closing the page is still saved.
  useEffect(() => {
    const pageHide = () => void flush({ keepalive: true })
    const online = () => void flush()
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('pagehide', pageHide)
      window.removeEventListener('online', online)
      void flush({ keepalive: true })
    }
  }, [flush])

  useEffect(() => {
    if (!saveFailed) return
    const retry = setInterval(() => void flush(), RETRY_DELAY_MS)
    return () => {
      clearInterval(retry)
    }
  }, [saveFailed, flush])

  const update = useCallback(
    (next: UserSettings) => {
      latest.current = next
      setUnsaved(next)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS)
    },
    [flush],
  )

  /**
   * Saves `next` now, after what is under way, and shows it only once the server has it. False,
   * with nothing of it kept to retry, when that failed: the caller still has the change. A change
   * made meanwhile is kept and sent after.
   */
  const save = useCallback(
    (next: UserSettings): Promise<boolean> => {
      // Part of `next`, which was made from what is on show: replaced by it.
      const before = latest.current
      clearTimeout(timer.current)
      savesAsked.current += 1
      nextFlush.current = undefined
      return inTurn(async () => {
        try {
          const saved = await api.saveSettings(next)
          queryClient.setQueryData(SETTINGS_QUERY, saved)
          if (latest.current === before) {
            latest.current = undefined
            setUnsaved(undefined)
            setSaveFailed(false)
          }
          return true
        } catch {
          // What waited before is still to be saved.
          if (before !== undefined && latest.current === before) void flush()
          return false
        }
      })
    },
    [api, queryClient, inTurn, flush],
  )

  return {
    settings: unsaved ?? loaded.data,
    isError: loaded.isError,
    saveFailed,
    update,
    save,
    flush,
  }
}
