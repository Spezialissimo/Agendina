import {
  pageAddress,
  weekStart,
  type DayKey,
  type LinkTarget,
  type NoteTree,
  type WeekRule,
} from '@agendina/core'
import { createContext, useContext } from 'react'
import type { OpenLink } from '../editor/openLinks.ts'

/** What the planner can do for a link. */
interface Desk {
  weekRule: WeekRule
  currentDay: () => DayKey
  /** Shows a day, with its page or that of its week. */
  openDay: (day: DayKey, side: 'day' | 'week') => void
  /** Shows a note where the layout has room for it; undefined if it has none. */
  openNote: ((key: string) => void) | undefined
  /** The notes there are; undefined while that is not known. */
  notes: () => NoteTree | undefined
}

/** In a tab that cannot reach this one, and is not told where it was opened from. */
function openTab(address: string): void {
  window.open(address, '_blank', 'noopener,noreferrer')
}

/**
 * Where a link of the text opens: the one place that decides it. A `LinkTarget` comes only from
 * `linkTarget`, which lets no unsafe address through.
 */
export function openLinkOn(
  desk: Desk,
  target: LinkTarget,
  { newTab }: Parameters<OpenLink>[1],
): void {
  if (target.type === 'web') {
    openTab(target.url)
    return
  }
  const { kind, key } = target.page
  if (newTab) {
    openTab(pageAddress(target.page))
    return
  }
  if (kind === 'note') {
    const notes = desk.notes()
    if (notes === undefined || notes.has(key)) desk.openNote?.(key)
    return
  }
  const day = desk.currentDay()
  const inOpenWeek = weekStart(key, desk.weekRule) === weekStart(day, desk.weekRule)
  desk.openDay(kind === 'week' && inOpenWeek ? day : key, kind)
}

/** Opens the links of the pages inside; without it they lead nowhere. */
export const OpenLinkContext = createContext<OpenLink | undefined>(undefined)

export const useOpenLink = () => useContext(OpenLinkContext)
