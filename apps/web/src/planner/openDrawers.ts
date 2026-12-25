import { DRAWER_EDGES, type Edge } from '@agendina/core'
import { useSyncExternalStore } from 'react'
import { z } from 'zod'

const STORAGE_KEY = 'agendina.drawers'

// An edge remembered before that no longer exists is dropped alone: the others stay open.
const Edges = z
  .array(z.unknown())
  .transform((edges) => edges.filter((edge): edge is Edge => DRAWER_EDGES.includes(edge as Edge)))

/** The drawers open in a layout, and those open last (which ⌘\ reopens once all are closed). */
const DrawerState = z.object({ open: Edges, last: Edges })
export type DrawerState = z.infer<typeof DrawerState>

/** Layout id → its drawers. Entries that do not parse are dropped, not the whole record. */
const Stored = z.record(z.string(), z.unknown())
type Stored = z.infer<typeof Stored>

const CLOSED: DrawerState = Object.freeze({ open: [], last: [] })

/** Used while the browser refuses to store anything, so the drawers still work until reload. */
const unsaved = new Map<string, DrawerState>()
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
 * Keeps each snapshot stable between reads, as `useSyncExternalStore` requires: the stored text
 * is parsed again only when it changed.
 */
let cache: { raw: string | null; states: Map<string, DrawerState> } | undefined

/**
 * A device preference: stored in this browser only, never in the synced settings, so a drawer
 * opened here stays closed on the phone and on other desktops.
 */
export function readOpenDrawers(layoutId: string): DrawerState {
  const pending = unsaved.get(layoutId)
  if (pending !== undefined) return pending
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return CLOSED
  }
  if (cache?.raw !== raw) cache = { raw, states: new Map() }
  let state = cache.states.get(layoutId)
  if (state === undefined) {
    const parsed = DrawerState.safeParse(readAll()[layoutId])
    state = parsed.success ? parsed.data : CLOSED
    cache.states.set(layoutId, state)
  }
  return state
}

/** Sets the drawers open in layout `layoutId`; a non-empty set is also remembered as the last. */
export function writeOpenDrawers(layoutId: string, open: readonly Edge[]): void {
  const previous = readOpenDrawers(layoutId)
  const next: DrawerState = { open: [...open], last: open.length > 0 ? [...open] : previous.last }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [layoutId]: next }))
    unsaved.delete(layoutId)
  } catch {
    unsaved.set(layoutId, next)
  }
  for (const listener of listeners) listener()
}

/** Forgets the drawers of layout `layoutId`: they start closed, as in a layout never opened. */
export function forgetOpenDrawers(layoutId: string): void {
  unsaved.delete(layoutId)
  const all = readAll()
  if (!(layoutId in all)) return
  const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== layoutId))
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
  } catch {
    // Nothing stored to forget.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Other tabs on this device follow, as for the accordions: the open drawers are per device.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function useOpenDrawers(layoutId: string): DrawerState {
  return useSyncExternalStore(subscribe, () => readOpenDrawers(layoutId))
}
