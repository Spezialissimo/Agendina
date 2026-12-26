import { NoteKind } from '@agendina/contract'
import type { DayKey } from '@agendina/core'

/** In the order Settings lists them. */
export const SETTINGS_CATEGORIES = ['general', 'layout', 'templates', 'pages', 'server'] as const

export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number]

/** Settings is a place below the day it was opened from. `kind` is for the templates. */
export function settingsPath(day: DayKey, category?: SettingsCategory, kind?: NoteKind): string {
  return [`/day/${day}/settings`, category, kind].filter((part) => part !== undefined).join('/')
}

/** The layout editor, below the Layout category. */
export function layoutEditPath(day: DayKey): string {
  return `${settingsPath(day, 'layout')}/edit`
}

/** What the address says after the day; undefined for one that leads nowhere. */
export function parseSettingsPath(
  rest: string,
):
  | { open: false }
  | { open: true; category?: SettingsCategory; kind?: NoteKind; editing?: true }
  | undefined {
  const [first, second, third, ...more] = rest.replace(/\/$/, '').split('/')
  if (first === '' && second === undefined) return { open: false }
  if (first !== 'settings' || more.length > 0) return undefined
  if (second === undefined) return { open: true }
  const category = SETTINGS_CATEGORIES.find((c) => c === second)
  if (category === undefined) return undefined
  if (third === undefined) return { open: true, category }
  if (category === 'layout') {
    return third === 'edit' ? { open: true, category, editing: true } : undefined
  }
  const kind = NoteKind.safeParse(third)
  return category === 'templates' && kind.success
    ? { open: true, category, kind: kind.data }
    : undefined
}
