import type { Note, NoteChange, NoteTreeResponse } from '@agendina/contract'
import { ROOT_NOTE, buildNoteTree, type NoteTree } from '@agendina/core'
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Api } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { withinTime } from '../app/timeLimit.ts'
import { retryDelay } from '../editor/autosave.ts'
import { dropBacklinksFrom } from './backlinks.ts'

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
  const { data, isError } = useQuery({
    queryKey: TREE_KEY,
    queryFn: async ({ client }) => {
      const read = await api.noteTree()
      const drafts = client.getQueryData<TreeNotes>(TREE_KEY)?.filter(isBeingMade) ?? []
      return [...read, ...drafts.filter(({ key }) => read.every((note) => note.key !== key))]
    },
  })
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

/** A note that the server has not answered for yet. */
const isBeingMade = ({ revision }: { revision: number }) => revision === 0

/** Shows a note in the tree that is only being made: links to it work, and `[[` finds it. */
export function addToTree(
  queryClient: QueryClient,
  note: { key: string; title: string; parentKey: string },
): void {
  const entry = { ...note, revision: 0, createdAt: new Date().toISOString() }
  queryClient.setQueryData<TreeNotes>(TREE_KEY, (tree) => tree && [...tree, entry])
}

/** Takes it out again, as it was not made. */
export function removeFromTree(queryClient: QueryClient, key: string): void {
  queryClient.setQueryData<TreeNotes>(TREE_KEY, (tree) =>
    tree?.filter((note) => note.key !== key || !isBeingMade(note)),
  )
}

/** How long a question waits for the tree before it says what it knows. */
const TREE_LIMIT_MS = 10_000

/** The notes as this tab knows them right now. */
export function treeNow(queryClient: QueryClient): NoteTree | undefined {
  const notes = queryClient.getQueryData<TreeNotes>(TREE_KEY)
  return notes && buildNoteTree(notes)
}

/** Drops what is cached of the notes `gone`, which are deleted, also what is on its way. */
export async function dropCopies(queryClient: QueryClient, gone: ReadonlySet<string>) {
  const keys = [...gone].map((key) => ({ note: ['note', 'note', key], inside: [CHILDREN, key] }))
  await Promise.all(
    keys.map(({ note }) => queryClient.cancelQueries({ queryKey: note, exact: true })),
  )
  queryClient.setQueryData<TreeNotes>(TREE_KEY, (tree) => tree?.filter(({ key }) => !gone.has(key)))
  dropBacklinksFrom(queryClient, gone)
  for (const { note, inside } of keys) {
    if (queryClient.getQueryData(note) !== undefined) queryClient.setQueryData(note, null)
    queryClient.removeQueries({ queryKey: inside, exact: true, type: 'inactive' })
  }
}

/** Reads the notes again, until that is done, failed or takes too long. Whether it was done. */
export async function readTreeAgain(queryClient: QueryClient): Promise<boolean> {
  refreshNoteLists(queryClient)
  // The reading that this began, not another one.
  const read = () => queryClient.refetchQueries({ queryKey: TREE_KEY }, { cancelRefetch: false })
  await withinTime(TREE_LIMIT_MS, read).catch(() => undefined)
  const state = queryClient.getQueryState(TREE_KEY)
  return state?.status === 'success' && !state.isInvalidated
}

/** A note as last read, with the newest revision that a live update has told of since. */
type OutdatedNote = Note & { newest?: number }

/**
 * Takes in the news that a note was changed or deleted elsewhere: what is cached of it is out of
 * date until it is read again. The mark of the query itself does not tell, as a failed read sets
 * it too. Of a note that was gone, and that the news is about again, nothing is known until then.
 */
export function markOutdated(
  queryClient: QueryClient,
  { key, deleted, revision }: Pick<NoteChange, 'key' | 'deleted' | 'revision'>,
): void {
  const queryKey = ['note', 'note', key]
  const note = queryClient.getQueryData<OutdatedNote | null>(queryKey)
  if (deleted) {
    if (note !== undefined) queryClient.setQueryData(queryKey, null)
  } else if (note === null) {
    queryClient.getQueryCache().find({ queryKey, exact: true })?.reset()
  } else if (note !== undefined) {
    queryClient.setQueryData<OutdatedNote>(queryKey, { ...note, newest: revision })
  }
}

/** Whether something newer than `note`, as cached, is known to exist. */
export const isOutdated = (note: OutdatedNote, tree: NoteTree | undefined): boolean =>
  Math.max(note.newest ?? 0, tree?.get(note.key)?.revision ?? 0) > note.revision

/**
 * What is known of note `key` in this showing of it, from what is cached: a `null` that was there
 * when it was opened says only that the note was gone when it was last asked for, and does not
 * count until it is read again.
 */
export function useKnownNote(
  key: string,
  { data, dataUpdatedAt }: Pick<UseQueryResult<Note | null>, 'data' | 'dataUpdatedAt'>,
): Note | null | undefined {
  const [opened, setOpened] = useState({ key, at: dataUpdatedAt })
  const now = opened.key === key ? opened : { key, at: dataUpdatedAt }
  if (now !== opened) setOpened(now)
  return data === null && dataUpdatedAt === now.at ? undefined : data
}

/**
 * Reads a note on show again by itself while it is out of date, as after a read that failed, with
 * the same delays as between tries to save.
 */
export function useReadAgain(
  key: string,
  outdated: boolean,
  {
    fetchStatus,
    refetch,
    dataUpdatedAt,
    errorUpdateCount,
  }: Pick<
    UseQueryResult<Note | null>,
    'fetchStatus' | 'refetch' | 'dataUpdatedAt' | 'errorUpdateCount'
  >,
): void {
  const tries = useRef(0)
  useEffect(() => {
    tries.current = 0
  }, [key, outdated])
  const waiting = outdated && fetchStatus === 'idle'
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => {
      tries.current += 1
      void refetch()
    }, retryDelay(tries.current))
    return () => {
      clearTimeout(timer)
    }
    // Each read that ends counts, also one that is over before it is rendered as under way.
  }, [key, waiting, refetch, dataUpdatedAt, errorUpdateCount])
}

/**
 * Takes in a note that the server has just answered a change with: the open note and the tree show
 * it at once, unless they know a newer revision, and the lists of notes are read again.
 */
export function storeNote(queryClient: QueryClient, note: Note): void {
  const queryKey = ['note', 'note', note.key]
  const cached = queryClient.getQueryData<OutdatedNote | null>(queryKey)
  if (cached == null || cached.revision <= note.revision) {
    // The answer may be older than what a live update has told of meanwhile.
    queryClient.setQueryData<OutdatedNote>(queryKey, { ...note, newest: cached?.newest ?? 0 })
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
