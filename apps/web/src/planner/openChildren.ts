import type { OpenChildren } from '@agendina/core'
import { useSyncExternalStore } from 'react'
import { z } from 'zod'

const STORAGE_KEY = 'agendina.accordions'

/** Layout id → which child of each of its accordions is open. */
const Stored = z.record(z.string(), z.record(z.string(), z.string()))
type Stored = z.infer<typeof Stored>

const NONE: OpenChildren = Object.freeze({})

/** Used while the browser refuses to store anything, so the bars still work until reload. */
const unsaved = new Map<string, OpenChildren>()
const listeners = new Set<() => void>()

function readAll(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return {}
    const parsed = Stored.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

/**
 * The cache keeps the snapshot stable between reads, as `useSyncExternalStore` requires: the
 * stored text is parsed again only when it changed.
 */
let cache: { raw: string | null; all: Stored } | undefined

function readStored(): Stored {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return {}
  }
  if (cache?.raw !== raw) cache = { raw, all: readAll() }
  return cache.all
}

/** A device preference: stored in this browser only, never on the server. */
export function readOpenChildren(layoutId: string): OpenChildren {
  return unsaved.get(layoutId) ?? readStored()[layoutId] ?? NONE
}

/** Forgets what could not be stored (for tests, which share this module). */
export function forgetUnsavedOpenChildren(): void {
  unsaved.clear()
  cache = undefined
}

export function writeOpenChildren(layoutId: string, open: OpenChildren): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [layoutId]: open }))
    unsaved.delete(layoutId)
  } catch {
    unsaved.set(layoutId, open)
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Other tabs on this device follow on purpose: the open child is per device. A page closed
  // this way still saves what was typed, on unmount.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function useOpenChildren(layoutId: string): OpenChildren {
  return useSyncExternalStore(subscribe, () => readOpenChildren(layoutId))
}
