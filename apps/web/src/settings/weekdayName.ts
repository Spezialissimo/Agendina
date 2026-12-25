import { addDays, type Weekday } from '@agendina/core'
import { format } from '../planner/weeks.ts'

// Monday 26 October 2026, to name the weekdays in the UI language.
const A_MONDAY = '2026-10-26'

export function weekdayName(day: Weekday, locale: string): string {
  return format(addDays(A_MONDAY, day - 1), locale, { weekday: 'long' })
}
