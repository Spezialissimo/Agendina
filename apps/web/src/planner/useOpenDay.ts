import type { DayKey } from '@agendina/core'
import { useCallback } from 'react'
import { useNavigate } from 'react-router'
import { useCurrentState } from '../app/AppProviders.tsx'
import { stateWithNotes } from '../notes/openNotes.ts'

/**
 * Opens a day in a history entry of its own (or in place of the current one, with `replace`),
 * which also holds what the notes browser shows.
 */
export function useOpenDay() {
  const navigate = useNavigate()
  const currentState = useCurrentState()
  return useCallback(
    (day: DayKey, { replace = false } = {}) => {
      // An entry that stays keeps what else it holds.
      const state = stateWithNotes(replace ? currentState() : undefined)
      void navigate(`/day/${day}`, { replace, state })
    },
    [navigate, currentState],
  )
}
