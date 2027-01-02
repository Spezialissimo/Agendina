import { useCallback } from 'react'
import { useCurrentPath, useCurrentState, useToday } from '../app/AppProviders.tsx'
import { isDayCovered } from '../notes/openNotes.ts'
import type { PageFocusApi } from './pageFocus.ts'
import { useOpenDay } from './useOpenDay.ts'

/**
 * What Today does, wherever it is chosen: it shows today's page, also from under a note, and then
 * the cursor goes there. Otherwise it keeps the side the user was writing on. Where today shows
 * already it adds no entry to the history.
 */
export function useShowToday(focusAfterNavigation: PageFocusApi['focusAfterNavigation']) {
  const today = useToday()
  const openDay = useOpenDay()
  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  return useCallback(
    ({ moveFocus = true } = {}) => {
      const side = isDayCovered(currentState(), today) ? 'day' : undefined
      focusAfterNavigation(today, side, { moveFocus })
      openDay(today, { replace: currentPath() === `/day/${today}`, side: 'day' })
    },
    [today, openDay, currentPath, currentState, focusAfterNavigation],
  )
}
