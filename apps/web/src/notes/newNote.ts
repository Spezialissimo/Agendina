import type { Note } from '@agendina/contract'
import type { QueryClient } from '@tanstack/react-query'
import type { Session } from '../auth/session.ts'

/** A new key for a note: a random UUID, also where the page is not served over HTTPS. */
export function newNoteKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  // Version 4, variant 1 (RFC 9562).
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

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
