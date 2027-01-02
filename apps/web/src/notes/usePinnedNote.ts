import { ROOT_NOTE, ROOT_TITLE } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { useApi } from '../app/AppProviders.tsx'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { titleOf } from './titleOf.ts'
import { useNoteTree } from './useNoteTree.ts'

/**
 * The title of a note that a layout has pinned, undefined while it is not known; `isDeleted` once it
 * is known that there is no such note (any more). The top note is always there.
 */
export function usePinnedNote(key: string): { title: string | undefined; isDeleted: boolean } {
  const { tree } = useNoteTree()
  const { data: note } = useQuery(noteQuery(useApi(), 'note', key))
  if (key === ROOT_NOTE) return { title: ROOT_TITLE, isDeleted: false }
  // Either may be read before the other, or not at all.
  const known = tree?.get(key) ?? note
  return { title: known == null ? undefined : titleOf(known), isDeleted: known === null }
}
