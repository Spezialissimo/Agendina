import type { DayKey } from '@agendina/core'
import { useCallback } from 'react'
import { useNavigate } from 'react-router'
import { notesForNewEntry } from '../notes/openNotes.ts'

/**
 * Opens a day in a history entry of its own (or in place of the current one, with `replace`),
 * which also holds what the notes browser shows.
 */
export function useOpenDay() {
  const navigate = useNavigate()
  return useCallback(
    (day: DayKey, { replace = false } = {}) => {
      void navigate(`/day/${day}`, { replace, state: notesForNewEntry() })
    },
    [navigate],
  )
}
