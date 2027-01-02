import type { Note } from '@agendina/contract'
import type { QueryClient } from '@tanstack/react-query'
import { randomId } from '../app/randomId.ts'
import type { Session } from '../auth/session.ts'

/** A new key for a note. */
export const newNoteKey = randomId

/** A note as it is shown and written in before the server has answered: at revision 0. */
export function draftNote(key: string, parentKey: string, title = ''): Note {
  return {
    kind: 'note',
    key,
    title,
    parentKey,
    content: '',
    revision: 0,
    templateId: null,
    templateRevision: null,
    updatedAt: '',
  }
}

/** Whether `note` is one that the server does not have yet, as far as this tab knows. */
export const isDraft = (note: Note | null | undefined) => note?.revision === 0

/**
 * Whether note `key`, which the server refused or did not answer, is there all the same or will be:
 * a save of what was typed in it makes a note that is not there.
 */
export const isWritten = (queryClient: QueryClient, session: Session, key: string): boolean =>
  (queryClient.getQueryData<Note | null>(['note', 'note', key])?.revision ?? 0) > 0 ||
  [...session.pages].some((saver) => saver.page === `note/${key}` && saver.unsaved())

/** Note `key` is on the server after all: it is read from there, not shown as it was made here. */
export function forgetDraft(queryClient: QueryClient, key: string): void {
  const queryKey = ['note', 'note', key]
  if (!isDraft(queryClient.getQueryData<Note | null>(queryKey))) return
  queryClient.getQueryCache().find({ queryKey, exact: true })?.reset()
}
