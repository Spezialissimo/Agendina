import type { Note, NoteTreeResponse } from '@agendina/contract'
import { ROOT_NOTE, buildNoteTree, type NoteTree } from '@agendina/core'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { Api } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'

type TreeNotes = NoteTreeResponse['notes']

const TREE_KEY = ['noteTree']
const CHILDREN = 'noteChildren'

/** The notes directly inside note `key`, with their text. */
export const noteChildrenQuery = (api: Api, key: string) => ({
  queryKey: [CHILDREN, key],
  queryFn: () => api.noteChildren(key),
})

/** All notes as they show; `undefined` while loading. */
export function useNoteTree(): { tree: NoteTree | undefined; isError: boolean } {
  const api = useApi()
  const { data, isError } = useQuery({ queryKey: TREE_KEY, queryFn: () => api.noteTree() })
  const tree = useMemo(() => (data === undefined ? undefined : buildNoteTree(data)), [data])
  return { tree, isError }
}

/** Reads the tree and the notes inside those on screen again. */
export function refreshNoteLists(queryClient: QueryClient): void {
  for (const queryKey of [TREE_KEY, [CHILDREN]]) {
    // A list being read for the first time would otherwise go on with that answer, which may be
    // older than the change.
    void queryClient.cancelQueries({ queryKey })
    void queryClient.invalidateQueries({ queryKey })
  }
}

/** A note as last read, which a live update has said is out of date since. */
type OutdatedNote = Note & { outdated?: true }

/**
 * Takes in the news that a note was changed or deleted elsewhere: what is cached of it is out of
 * date until it is read again. The mark of the query itself does not tell, as a failed read sets
 * it too.
 */
export function markOutdated(
  queryClient: QueryClient,
  { key, deleted }: { key: string; deleted: boolean },
): void {
  queryClient.setQueryData<OutdatedNote | null>(['note', 'note', key], (note) =>
    note && !deleted ? { ...note, outdated: true } : note && null,
  )
}

/** Whether something newer than `note`, as cached, is known to exist. */
export const isOutdated = (note: OutdatedNote, tree: NoteTree | undefined): boolean =>
  note.outdated === true || (tree?.get(note.key)?.revision ?? 0) > note.revision

/**
 * Takes in a note that the server has just answered a change with: the open note and the tree show
 * it at once, unless they know a newer revision, and the lists of notes are read again.
 */
export function storeNote(queryClient: QueryClient, note: Note): void {
  const queryKey = ['note', 'note', note.key]
  const cached = queryClient.getQueryData<Note | null>(queryKey)
  if (cached == null || cached.revision <= note.revision) {
    queryClient.setQueryData<Note | null>(queryKey, note)
  }
  // Where the news of a deletion and this answer cross, only the server knows which came last. An
  // answer still under way may be older than this one.
  const wasGone = cached === null && note.key !== ROOT_NOTE
  if (wasGone || queryClient.isFetching({ queryKey, exact: true }) > 0) {
    void queryClient.invalidateQueries({ queryKey, exact: true })
  }
  queryClient.setQueryData<TreeNotes>(TREE_KEY, (tree) => tree && withNote(tree, note))
  refreshNoteLists(queryClient)
}

function withNote(tree: TreeNotes, { key, title, parentKey, revision, updatedAt }: Note) {
  const known = tree.find((entry) => entry.key === key)
  if (known !== undefined && known.revision >= revision) return tree
  // A note not in the tree yet was made just now.
  const entry = { key, title: title ?? '', parentKey, revision, createdAt: updatedAt }
  if (known === undefined) return [...tree, entry]
  return tree.map((each) => (each === known ? { ...entry, createdAt: known.createdAt } : each))
}

/** What a note is called and where it is, as of `revision`. */
export type NotePlace = Pick<Note, 'title' | 'parentKey' | 'revision'>

/**
 * What a deleted note comes back with when text for it is saved: the newest that this tab knows,
 * from the tree, the open note or `seen`, the place it had before it was gone.
 */
export function placeToComeBack(
  queryClient: QueryClient,
  key: string,
  seen: NotePlace | undefined,
): { title: string; parentKey: string } {
  const inTree = queryClient.getQueryData<TreeNotes>(TREE_KEY)?.find((note) => note.key === key)
  const open = queryClient.getQueryData<Note | null>(['note', 'note', key])
  let newest: NotePlace | undefined
  for (const place of [seen, open, inTree]) {
    if (place != null && place.revision >= (newest?.revision ?? 0)) newest = place
  }
  return { title: newest?.title ?? '', parentKey: newest?.parentKey ?? ROOT_NOTE }
}
