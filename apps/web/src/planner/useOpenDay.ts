import type { DayKey, NoteView } from '@agendina/core'
import { useCallback } from 'react'
import { useNavigate } from 'react-router'
import { useCurrentState } from '../app/AppProviders.tsx'
import { entryForDay } from '../notes/openNotes.ts'

/**
 * Opens a day in a history entry of its own (or in place of the current one, with `replace`),
 * which also holds what notes are open. `side` is the page asked for: a note over it goes, which
 * takes an entry of its own.
 */
export function useOpenDay() {
  const navigate = useNavigate()
  const currentState = useCurrentState()
  return useCallback(
    (
      day: DayKey,
      { replace = false, side }: { replace?: boolean; side?: NoteView['kind'] } = {},
    ) => {
      void navigate(`/day/${day}`, entryForDay(currentState(), day, { replace, side }))
    },
    [navigate, currentState],
  )
}
