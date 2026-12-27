import { addDays, weekDays, type DayKey } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useApi, useLocale, useScreen, useToday } from '../app/AppProviders.tsx'
import { ChevronLeftIcon, ChevronRightIcon } from '../app/icons.tsx'
import { usePlannerContext } from './PlannerContext.tsx'
import { usePageFocus } from './pageFocus.ts'
import { useCurrentDay } from './useCurrentDay.ts'
import { useOpenDay } from './useOpenDay.ts'
import { useStepToDay } from './useStepToDay.ts'
import { format, weekTitle } from './weeks.ts'

/** The days of the focused week between the week arrows, in the top bar. */
export function WeekStrip({ focus }: { focus: DayKey }) {
  const { weekRule: rule } = usePlannerContext()
  const api = useApi()
  const locale = useLocale()
  const today = useToday()
  const phone = useScreen() === 'phone'
  const days = weekDays(focus, rule)
  const [first, last] = [days[0] as DayKey, days[6] as DayKey]
  const written = useQuery({
    queryKey: ['notes', 'day', first, last],
    queryFn: async () => {
      const notes = await api.listNotes('day', first, last)
      return new Set(notes.filter((n) => n.content.trim() !== '').map((n) => n.key))
    },
  })
  const { focusAfterNavigation } = usePageFocus()
  const step = useStepToDay()
  const openDay = useOpenDay()
  const currentDay = useCurrentDay(focus)

  return (
    // Clicks here keep the side the user was writing on, for the week arrows.
    <nav className="week-strip" aria-label="Week" data-keeps-page-side="">
      <button
        type="button"
        className="icon week-arrow"
        aria-label="Previous week"
        title="Previous week"
        onClick={(event) => {
          step(event, addDays(currentDay(), -7), { arrow: true })
        }}
      >
        <ChevronLeftIcon />
      </button>
      {/* The phone keeps the row to the arrows and the days. */}
      {!phone && <div className="week-label">{weekTitle(focus, rule)}</div>}
      <ol className="week-days">
        {days.map((day) => {
          const weekday = format(day, locale, { weekday: 'short' })
          const date = format(day, locale, { day: 'numeric' })
          const notes = written.data?.has(day) === true
          const label = [`${weekday} ${date}`, day === today ? 'today' : '', notes ? 'written' : '']
            .filter(Boolean)
            .join(', ')
          return (
            <li key={day}>
              <Link
                to={`/day/${day}`}
                className="week-day"
                aria-label={label}
                aria-current={day === focus ? 'date' : undefined}
                data-today={day === today || undefined}
                onClick={(event) => {
                  const plain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                  // Picking a day writes in that day.
                  if (event.button === 0 && plain) {
                    focusAfterNavigation(day, 'day')
                    // As the link does it, but with what the entry is to hold as of now.
                    event.preventDefault()
                    openDay(day, { replace: day === currentDay(), side: 'day' })
                  }
                }}
              >
                {/* The one letter is what a narrow bar shows instead of the name. */}
                <span
                  className="week-day-name"
                  data-letter={format(day, locale, { weekday: 'narrow' })}
                >
                  {weekday}
                </span>
                <span className="week-day-date">{date}</span>
              </Link>
            </li>
          )
        })}
      </ol>
      <button
        type="button"
        className="icon week-arrow"
        aria-label="Next week"
        title="Next week"
        onClick={(event) => {
          step(event, addDays(currentDay(), 7), { arrow: true })
        }}
      >
        <ChevronRightIcon />
      </button>
    </nav>
  )
}
