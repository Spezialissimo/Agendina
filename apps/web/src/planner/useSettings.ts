import type { UserSettings } from '@agendina/contract'
import { mergeSettings } from '@agendina/core'
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { withinTime } from '../app/timeLimit.ts'

const SETTINGS_QUERY = ['settings'] as const
const SAVE_DELAY_MS = 400
const RETRY_DELAY_MS = 5000
/** How long reading them may take: a save waits for it. */
const READ_LIMIT_MS = 10_000

/**
 * The user's settings, and an `update` that applies immediately and saves shortly after. A change
 * that could not be saved is kept and retried (`saveFailed` meanwhile), also when the connection
 * comes back.
 *
 * All settings are stored at once, so each change is first merged into what the server has by then:
 * another device may have changed them since they were read here. They are also read again when the
 * window comes back, unless a change is unsaved or a layout `isBeingEdited`.
 */
export function useSettings({ isBeingEdited }: { isBeingEdited: boolean }) {
  const api = useApi()
  const queryClient = useQueryClient()
  const loaded = useQuery({ queryKey: SETTINGS_QUERY, queryFn: () => api.settings() })
  // The change not saved yet. It is shown instead of the loaded settings, so that settings
  // fetched again meanwhile (e.g. on window focus) do not undo it on screen.
  const [unsaved, setUnsaved] = useState<UserSettings | undefined>(undefined)
  const [saveFailed, setSaveFailed] = useState(false)
  const latest = useRef<UserSettings | undefined>(undefined)
  // What `latest` was made from, as the server had it, then what was sent since: the server may
  // have that without having said so. Empty before the first change.
  const known = useRef<UserSettings[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // The requests run one at a time: of two under way, the older could arrive last and undo the
  // other.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const inTurn = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(task)
    queue.current = run.catch(() => undefined)
    return run
  }, [])

  // The turn asked for and not yet taken: it will send the newest, so one is enough. Without it
  // the retries of a server that does not answer would pile up.
  const nextFlush = useRef<Promise<void>>(undefined)
  // Counts what took over from the flushes asked for before it.
  const takenOver = useRef(0)
  // The requests now under way, any of which could still arrive after one sent without waiting.
  const sending = useRef(0)
  // Set once the planner is gone, which is by signing out: whatever is sent from then on could
  // be stored in the account of who signs in next.
  const gone = useRef(false)
  // Whether they are being read again.
  const reading = useRef(false)

  /** Counts as under way from the start of `request` to its end. */
  const underWay = useCallback(async <T>(request: () => Promise<T>): Promise<T> => {
    sending.current += 1
    try {
      return await request()
    } finally {
      sending.current -= 1
    }
  }, [])
  const readNow = useCallback(() => withinTime(READ_LIMIT_MS, () => api.settings()), [api])
  /** What a change made now is made from, for merging it. */
  const knownNow = useCallback((): UserSettings[] => {
    if (latest.current !== undefined) return known.current
    const loaded = queryClient.getQueryData<UserSettings>(SETTINGS_QUERY)
    return loaded === undefined ? [] : [loaded]
  }, [queryClient])

  /** The server has `settings`. A change made meanwhile stays unsaved, for its turn. */
  const stored = useCallback(
    (settings: UserSettings, saved: UserSettings) => {
      if (gone.current) return
      if (latest.current !== undefined && latest.current !== settings) {
        known.current = [saved]
        return
      }
      latest.current = undefined
      queryClient.setQueryData(SETTINGS_QUERY, saved)
      setUnsaved(undefined)
      setSaveFailed(false)
    },
    [queryClient],
  )

  /** Sends the unsaved change, unless what `isTakenOver` sends it. */
  const send = useCallback(
    (isTakenOver: () => boolean): Promise<void> =>
      underWay(async () => {
        try {
          const theirs = await readNow()
          // Read after the wait: the newest.
          const mine = latest.current
          if (isTakenOver() || mine === undefined) return
          const merged = merge(known.current, mine, theirs)
          // From here on, what is changed is made from what the other device did too.
          latest.current = merged
          known.current = [theirs, merged]
          setUnsaved(merged)
          stored(merged, await api.saveSettings(merged))
        } catch {
          // One changed meanwhile has its own turn, and is said to have failed then.
          if (latest.current !== undefined && !isTakenOver()) setSaveFailed(true)
        }
      }),
    [api, readNow, stored, underWay],
  )

  /** Saves the unsaved change right away. Never rejects: a failure is retried later. */
  const flush = useCallback(
    async ({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> => {
      clearTimeout(timer.current)
      timer.current = undefined
      const settings = latest.current
      // A closing page cannot wait for its turn. It may live on, though: what is asked for next
      // waits for this request too.
      if (keepalive && settings !== undefined) {
        // With another under way, which of the two arrives last is not known: the change stays
        // unsaved, and is sent once more after both. Alone, it is saved by its answer, so that
        // nothing follows it over what another device may have stored meanwhile.
        const overtaking = sending.current > 0
        // There is no time to read first what another device changed.
        known.current = [...known.current, settings]
        const sent = underWay(() => api.saveSettings(settings, { keepalive: true })).then(
          (saved) => {
            if (!overtaking) stored(settings, saved)
          },
          () => undefined,
        )
        takenOver.current += 1
        nextFlush.current = undefined
        void inTurn(() => sent)
      }
      if (gone.current) return
      if (nextFlush.current !== undefined) return nextFlush.current
      const asked = takenOver.current
      const run: Promise<void> = inTurn(async () => {
        if (nextFlush.current === run) nextFlush.current = undefined
        // What took over meanwhile sends what was waiting then, and what was changed after it
        // must not be sent before that.
        if (takenOver.current !== asked || gone.current) return
        // Read at its turn: the newest, or nothing when that has been saved meanwhile.
        if (latest.current === undefined) return
        await send(() => takenOver.current !== asked || gone.current)
      })
      nextFlush.current = run
      return run
    },
    [api, underWay, stored, send, inTurn],
  )

  // A change made just before leaving the planner or closing the page is still saved.
  useEffect(() => {
    gone.current = false
    const pageHide = () => void flush({ keepalive: true })
    const online = () => void flush()
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('pagehide', pageHide)
      window.removeEventListener('online', online)
      gone.current = true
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
      known.current = knownNow()
      latest.current = next
      setUnsaved(next)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS)
    },
    [flush, knownNow],
  )

  /**
   * Saves `next` now, after what is under way, and shows it only once the server has it: returns
   * what that has. Undefined, with nothing of it kept to retry, when that failed: the caller still
   * has the change. A change made meanwhile is kept and sent after.
   */
  const save = useCallback(
    (next: UserSettings): Promise<UserSettings | undefined> => {
      // Part of `next`, which was made from what is on show: replaced by it.
      const before = latest.current
      const from = knownNow()
      clearTimeout(timer.current)
      takenOver.current += 1
      nextFlush.current = undefined
      return inTurn(() =>
        underWay(async () => {
          try {
            const theirs = await readNow()
            const saved = await api.saveSettings(merge(from, next, theirs))
            queryClient.setQueryData(SETTINGS_QUERY, saved)
            if (latest.current === before) {
              latest.current = undefined
              setUnsaved(undefined)
              setSaveFailed(false)
            }
            return saved
          } catch {
            // What waited before is still to be saved.
            if (before !== undefined && latest.current === before) void flush()
            return undefined
          }
        }),
      )
    },
    [api, readNow, knownNow, underWay, queryClient, inTurn, flush],
  )

  // Changed on another device while this one was not in use.
  const readAgain = useEffectEvent(async () => {
    const isInUse = () => isBeingEdited || latest.current !== undefined || sending.current > 0
    if (reading.current || document.visibilityState === 'hidden' || isInUse()) return
    reading.current = true
    const before = queryClient.getQueryData(SETTINGS_QUERY)
    try {
      const settings = await readNow()
      // Not over what was saved here meanwhile, which this may be from before.
      const isSame = queryClient.getQueryData(SETTINGS_QUERY) === before
      if (isSame && !isInUse() && !gone.current) queryClient.setQueryData(SETTINGS_QUERY, settings)
    } catch {
      // Offline: those on show go on.
    } finally {
      reading.current = false
    }
  })
  useEffect(() => {
    const comeBack = () => void readAgain()
    const unsubscribe = focusManager.subscribe((focused) => {
      if (focused) comeBack()
    })
    window.addEventListener('focus', comeBack)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', comeBack)
    }
  }, [])

  return {
    settings: unsaved ?? loaded.data,
    isError: loaded.isError,
    saveFailed,
    update,
    save,
    flush,
  }
}

/** `mine`, made from the first of `known`, with what another device changed in `theirs`. */
function merge(
  [from, ...sent]: readonly UserSettings[],
  mine: UserSettings,
  theirs: UserSettings,
): UserSettings {
  return { ...theirs, ...mergeSettings([from ?? theirs, ...sent], mine, theirs) }
}
