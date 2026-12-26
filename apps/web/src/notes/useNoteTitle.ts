import { ROOT_NOTE, ROOT_TITLE } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import type { SaveStatus } from '../editor/autosave.ts'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { useNoteTitleDocument } from './noteTitle.ts'

/**
 * The title of note `key`, kept in sync with the server like a page's text. It is the note's, not
 * this showing's: what is typed in one shows in all, also in one opened later while it is still
 * to be saved. The top note's title is fixed.
 */
export function useNoteTitle(key: string): {
  title: string
  status: SaveStatus
  edit: (value: string) => void
} {
  const api = useApi()
  const { data: note } = useQuery(noteQuery(api, 'note', key))
  const document = useNoteTitleDocument(key)
  const { title, status } = useSyncExternalStore(document.subscribe, document.get)

  // Also when the status changes: a newer title may have arrived while this one was being saved.
  useEffect(() => {
    if (note != null) document.take(note)
  }, [document, note, status])

  // Saved right away when the note is left.
  useEffect(
    () => () => {
      if (document.unsaved()) void document.save({ keepalive: true })
    },
    [document],
  )

  const edit = useCallback(
    (value: string) => {
      if (key !== ROOT_NOTE) document.edit(value)
    },
    [key, document],
  )
  return key === ROOT_NOTE ? { title: ROOT_TITLE, status: 'saved', edit } : { title, status, edit }
}
