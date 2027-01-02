import {
  addDays,
  compareDays,
  dayKey,
  isDayKey,
  weekDays,
  weekNumber,
  weekStart,
  type DayKey,
  type WeekRule,
} from './calendar.ts'
import type { PageRef } from './layout.ts'
import { ROOT_NOTE, type NoteTree, type TreeNote } from './noteTree.ts'
import type { TextRange } from './wordDiff.ts'

/** What a note without a title is called. */
export const UNTITLED = 'Untitled'

const MAX_NOTES = 8
const MAX_DATES = 4

/** A page to link to. */
export interface LinkChoice {
  page: PageRef
  /** What it is called in the list. */
  label: string
  /** The letters of `label` that match; missing where something else does, such as its date. */
  match?: TextRange
  /** The words of the link. */
  words: string
}

export interface NoteChoice extends LinkChoice {
  /** The levels above the note, the top first. */
  above: readonly TreeNote[]
}

export interface LinkChoices {
  notes: NoteChoice[]
  /** Weeks, then days. */
  dates: LinkChoice[]
  /** Whether a note has exactly this title. */
  isTitle: boolean
}

/** The pages that `query` can mean, the likeliest first; while it is empty, those at hand. */
export function linkChoices(
  query: string,
  {
    tree,
    today,
    weekRule,
    locale,
  }: {
    /** `undefined` while the notes are not known. */
    tree: NoteTree | undefined
    today: DayKey
    weekRule: WeekRule
    locale: string
  },
): LinkChoices {
  const typed = lower(query.trim())
  const all = tree?.within(ROOT_NOTE).flatMap((key) => tree.get(key) ?? []) ?? []
  return {
    notes: (typed === '' ? newest(all) : matching(all, typed)).map(({ note, match }) => {
      const label = titleOf(note)
      return {
        page: { kind: 'note', key: note.key },
        ...{ label, words: label, above: tree?.pathTo(note.key) ?? [] },
        ...(match === undefined ? {} : { match }),
      }
    }),
    dates: datesFor(typed, today, weekRule, locale),
    isTitle: all.some(({ title }) => title.trim() === query.trim()),
  }
}

const titleOf = ({ title }: TreeNote) => (title.trim() === '' ? UNTITLED : title)

/** In lower case, with every letter where it was: a few get longer. */
function lower(text: string): string {
  const whole = text.toLowerCase()
  if (whole.length === text.length) return whole
  return Array.from(text, (letter) => {
    const small = letter.toLowerCase()
    return small.length === letter.length ? small : letter
  }).join('')
}

interface Found {
  note: TreeNote
  match?: TextRange
}

const newest = (notes: readonly TreeNote[]): Found[] =>
  notes
    .filter(({ key }) => key !== ROOT_NOTE)
    .sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, MAX_NOTES)
    .map((note) => ({ note }))

/** Those with `typed` in their title: as all of it, at its beginning, at that of a word, inside. */
function matching(notes: readonly TreeNote[], typed: string): Found[] {
  const ranked: Found[][] = [[], [], [], []]
  for (const note of notes) {
    const title = lower(titleOf(note))
    let at = title.indexOf(typed)
    if (at === -1) continue
    const inWord = wordStart(title, typed, at)
    const rank = title === typed ? 0 : at === 0 ? 1 : inWord === undefined ? 3 : 2
    if (rank === 2) at = inWord ?? at
    ranked[rank]?.push({ note, match: { from: at, to: at + typed.length } })
  }
  return ranked.flat().slice(0, MAX_NOTES)
}

/** Where `typed` first begins a word of `title`, from `at` on. */
function wordStart(title: string, typed: string, at: number): number | undefined {
  for (let i = at; i !== -1; i = title.indexOf(typed, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}\p{M}]/u.test(title.charAt(i - 1))) return i
  }
  return undefined
}

const format = (day: DayKey, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

function datesFor(typed: string, today: DayKey, rule: WeekRule, locale: string): LinkChoice[] {
  const weekday = (day: DayKey) => format(day, locale, { weekday: 'long' })
  const named = (day: DayKey, label = weekday(day)) => ({
    page: { kind: 'day' as const, key: day },
    ...{ label, words: weekday(day) },
  })
  const around = [
    named(today, 'Today'),
    named(addDays(today, 1), 'Tomorrow'),
    named(addDays(today, -1), 'Yesterday'),
  ]
  const weeks = weeksFor(typed, today, rule)
  if (typed === '') return [...weeks, ...around.slice(0, 2)]
  const days = [...around, ...weekDays(today, rule).map((day) => named(day))].filter(({ label }) =>
    lower(label).startsWith(typed),
  )
  const written = writtenDay(typed, today, locale)
  const found = [
    ...[...weeks, ...days].map((each) => ({
      ...each,
      match: matchIn(each.label, typed),
    })),
    ...(written === undefined ? [] : [named(written)]),
  ]
  return found
    .filter(({ page }, i) => found.findIndex((other) => isSame(other.page, page)) === i)
    .slice(0, MAX_DATES)
}

const isSame = (a: PageRef, b: PageRef) => a.kind === b.kind && a.key === b.key

function matchIn(label: string, typed: string): TextRange {
  const from = lower(label).indexOf(typed)
  return { from, to: from + typed.length }
}

/** This week and the next, or those whose number begins as typed: each number's nearest week. */
function weeksFor(typed: string, today: DayKey, rule: WeekRule): LinkChoice[] {
  const week = (offset: number) => {
    const key = weekStart(addDays(today, 7 * offset), rule)
    const { week: number } = weekNumber(key, rule)
    const label = `Week ${String(number)}`
    return { number: String(number), page: { kind: 'week' as const, key }, label, words: label }
  }
  const plain = ({ page, label, words }: ReturnType<typeof week>) => ({ page, label, words })
  if ('week'.startsWith(typed)) return [week(0), week(1)].map(plain)
  const digits = /^(?:week\s+)?(\d{1,2})$/.exec(typed)?.[1]
  if (digits === undefined) return []
  const found = new Map<string, ReturnType<typeof week>>()
  for (let far = 0; far <= 53; far++) {
    for (const each of [week(far), week(-far)]) {
      if (each.number.startsWith(digits) && !found.has(each.number)) found.set(each.number, each)
    }
  }
  const exact = found.get(digits)
  const others = [...found.values()].filter((each) => each !== exact)
  return [...(exact === undefined ? [] : [exact]), ...others].slice(0, MAX_DATES).map(plain)
}

/** The day of a date such as "2026-12-24", "Dec 24" or "24 December 2026"; the nearest one. */
function writtenDay(typed: string, today: DayKey, locale: string): DayKey | undefined {
  const parts = typed.split(/[\s,.]+/).filter((part) => part !== '')
  const [first = '', second = '', year, ...rest] = parts
  // `isDayKey` narrows what it refuses to nothing, so the text itself is not given to it.
  if (parts.length === 1) return [first].find(isDayKey)
  if (rest.length > 0 || (year !== undefined && !/^\d{4}$/.test(year))) return undefined
  const [name, digits] = /^\d/.test(first) ? [second, first] : [first, second]
  const month = monthOf(name, locale)
  if (month === undefined || !/^\d{1,2}$/.test(digits)) return undefined
  const on = (inYear: number) => dayKey(inYear, month, Number(digits))
  if (year !== undefined) return [on(Number(year))].find(isDayKey)
  const thisYear = Number(today.slice(0, 4))
  // As far as the next February 29 can be.
  return Array.from({ length: 17 }, (_, i) => on(thisYear - 8 + i))
    .filter(isDayKey)
    .sort((a, b) => Math.abs(compareDays(a, today)) - Math.abs(compareDays(b, today)))[0]
}

/** The month, from 1, whose name begins with `name`: at least three letters of it. */
function monthOf(name: string, locale: string): number | undefined {
  if (name.length < 3) return undefined
  for (let month = 1; month <= 12; month++) {
    const full = format(dayKey(2026, month, 1), locale, { month: 'long' })
    if (lower(full).startsWith(name)) return month
  }
  return undefined
}
