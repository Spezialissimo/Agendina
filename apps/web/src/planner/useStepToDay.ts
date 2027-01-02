import type { DayKey } from '@agendina/core'
import { usePageFocus } from './pageFocus.ts'
import { useOpenDay } from './useOpenDay.ts'

/**
 * What the week arrows and Today do: they keep the side the user was writing on. Pressed with
 * Enter or Space (a click without a press count), the page is opened but focus stays on the
 * button, to press it again. The arrows (`arrow`) keep the page that is open, as a tap never puts
 * the cursor in a page to tell the side; Today does not keep the open page: it follows the side,
 * else the day.
 */
export function useStepToDay() {
  const { focusAfterNavigation } = usePageFocus()
  const openDay = useOpenDay()
  return (event: { detail: number }, day: DayKey, { arrow = false } = {}) => {
    focusAfterNavigation(day, undefined, {
      moveFocus: event.detail !== 0,
      keepOpenPage: arrow,
    })
    openDay(day)
  }
}
