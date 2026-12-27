import {
  addDays,
  weekNumber,
  type DayKey,
  type PanelView,
  type ResolvedNode,
  type WeekRule,
} from '@agendina/core'
import type { NoteKind } from '@agendina/contract'

const utc = (day: DayKey) => new Date(`${day}T00:00:00Z`)

export function format(day: DayKey, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(utc(day))
}

/** E.g. "19–25 Oct 2026". */
export function formatRange(from: DayKey, to: DayKey, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatRange(utc(from), utc(to))
}

/** A page's title: the weekday for a day ("Friday"), "Week 44" for a week. */
export function pageTitle(kind: NoteKind, key: DayKey, locale: string, rule: WeekRule): string {
  return kind === 'day' ? format(key, locale, { weekday: 'long' }) : weekTitle(key, rule)
}

/**
 * What sits beside the title: the date of a day ("Nov 6, 2026"), the range of a week. The year is
 * left out where there is no room for it (the phone).
 */
export function pageSubtitle(
  kind: NoteKind,
  key: DayKey,
  locale: string,
  { year = true }: { year?: boolean } = {},
): string {
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' as const } : {}),
  }
  return kind === 'day'
    ? format(key, locale, options)
    : new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).formatRange(
        utc(key),
        utc(addDays(key, 6)),
      )
}

/** What a panel is called on the bars and strips that stand for it. */
export function viewTitle(view: PanelView, locale: string, rule: WeekRule): string {
  switch (view.type) {
    case 'note':
      return pageTitle(view.kind, view.key, locale, rule)
    case 'calendar':
      return 'Calendar'
    case 'notesBrowser':
      return 'Notes'
    case 'pinnedNote':
      return 'Pinned note'
  }
}

/** What names the pages inside a closed drawer: e.g. "Calendar, Week 52". */
export function nodeTitle(node: ResolvedNode, locale: string, rule: WeekRule): string {
  if (node.type !== 'panel') {
    return node.children.map((c) => nodeTitle(c.node, locale, rule)).join(', ')
  }
  return viewTitle(node.view, locale, rule)
}

/** What names a page for assistive technology and conflict lists: the full date for a day. */
export function pageLabel(kind: NoteKind, key: DayKey, locale: string, rule: WeekRule): string {
  return kind === 'day'
    ? format(key, locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : weekTitle(key, rule)
}

/** What a page is called away from the planner: "Thursday, Dec 24", "Week 51", or with its year. */
export function pageName(
  kind: NoteKind,
  key: DayKey,
  locale: string,
  rule: WeekRule,
  today: DayKey,
): string {
  const thisYear = today.slice(0, 4)
  if (kind === 'week') {
    const year = String(weekNumber(key, rule).year)
    return year === thisYear ? weekTitle(key, rule) : `${weekTitle(key, rule)}, ${year}`
  }
  return format(key, locale, {
    ...{ weekday: 'long', month: 'short', day: 'numeric' },
    ...(key.startsWith(thisYear) ? {} : { year: 'numeric' }),
  })
}

/** E.g. "Week 44": the number of the week containing `day`. */
export function weekTitle(day: DayKey, rule: WeekRule): string {
  return `Week ${String(weekNumber(day, rule).week)}`
}
