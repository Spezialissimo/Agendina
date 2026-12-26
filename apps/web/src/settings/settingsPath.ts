import type { DayKey } from '@agendina/core'

/** In the order Settings lists them. */
export const SETTINGS_CATEGORIES = ['general', 'layout', 'templates', 'pages', 'server'] as const

export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number]

/** Settings is a place below the day it was opened from. */
export function settingsPath(day: DayKey, category?: SettingsCategory): string {
  const path = `/day/${day}/settings`
  return category === undefined ? path : `${path}/${category}`
}

/** What the address says after the day; undefined for one that leads nowhere. */
export function parseSettingsPath(
  rest: string,
): { open: false } | { open: true; category?: SettingsCategory } | undefined {
  const [first, second, ...more] = rest.replace(/\/$/, '').split('/')
  if (first === '' && second === undefined) return { open: false }
  if (first !== 'settings' || more.length > 0) return undefined
  if (second === undefined) return { open: true }
  const category = SETTINGS_CATEGORIES.find((c) => c === second)
  return category === undefined ? undefined : { open: true, category }
}
