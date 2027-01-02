import type { Note } from '@agendina/contract'
import { noteSetId } from '@agendina/core'
import type { QueryClient } from '@tanstack/react-query'
import { ApiError, type Api } from '../api/client.ts'
import { withinTime } from '../app/timeLimit.ts'
import type { Session } from '../auth/session.ts'
import { dropPages } from '../editor/pageDocument.ts'
import type { UnresolvedPages } from '../editor/unresolved.ts'
import { isDraft } from './newNote.ts'
import { dropCopies, readTreeAgain, treeNow } from './useNoteTree.ts'

/** How long the server may take to answer. The dialog cannot be left meanwhile. */
const DELETE_LIMIT_MS = 10_000

/** What the notes to delete may still be written from. */
export interface Desk {
  api: Api
  queryClient: QueryClient
  session: Session
  unresolved: UnresolvedPages
}

type Outcome =
  | 'deleted'
  /** Other notes than agreed to, or another number; none was deleted. */
  | 'notes changed'
  /** Something in them could not be saved, or came from elsewhere unseen; none was deleted. */
  | 'not saved'
  /** Stopped in time by the user; none was deleted. */
  | 'stopped'
  /** The server has not said so: only the tree can tell whether they were deleted after all. */
  | 'failed'

/**
 * Deletes `keys`: a note, first, and everything inside it, as the user agreed to. What is unsaved
 * in them is saved before; that also tells apart what another device writes later, which brings a
 * note back. Only once they are gone is what this tab keeps of them dropped.
 */
export async function deleteNote(
  desk: Desk,
  keys: readonly string[],
  /** Those there were when the user was asked: what came behind the question nobody has read. */
  known: readonly string[],
  /** Asked right before the server is told: from then on there is no way back. */
  goesAhead: () => boolean,
): Promise<Outcome> {
  const { api, queryClient } = desk
  const [key] = keys
  if (key === undefined || !(await saveAllIn(desk, keys, known))) return 'not saved'
  if (!goesAhead()) return 'stopped'
  try {
    const notes = noteSetId(keys)
    await withinTime(DELETE_LIMIT_MS, (signal) =>
      api.deleteNotes(key, keys.length, { notes, signal }),
    )
  } catch (error) {
    await readTreeAgain(queryClient)
    const changed = error instanceof ApiError && error.code === 'count_changed'
    return changed ? 'notes changed' : 'failed'
  }
  await dropDeleted(desk, keys, await readTreeAgain(queryClient))
  return 'deleted'
}

/**
 * Saves what is unsaved in `keys`, and in notes still being made inside them. False when some of
 * it could not be, or is in a conflict with another device that is not `known`.
 */
async function saveAllIn(desk: Desk, keys: readonly string[], known: readonly string[]) {
  const pages = new Set(withDrafts(desk, keys).map((key) => `note/${key}`))
  const unsaved = await desk.session.save(({ page }) => pages.has(page))
  return unsaved === 0 && conflictsIn(desk, keys).every((key) => known.includes(key))
}

/** Those of `keys`, and of notes still being made inside them, whose conflict is undecided. */
export const conflictsIn = (desk: Desk, keys: readonly string[]): string[] =>
  withDrafts(desk, keys).filter((key) => desk.unresolved.get('note', key) !== undefined)

const withDrafts = ({ queryClient }: Desk, keys: readonly string[]) => [
  ...new Set([...keys, ...draftsIn(queryClient, keys)]),
]

function draftsIn(queryClient: QueryClient, keys: readonly string[]): string[] {
  return queryClient
    .getQueriesData<Note | null>({ queryKey: ['note', 'note'] })
    .flatMap(([, note]) =>
      note != null && isDraft(note) && keys.includes(note.parentKey ?? '') ? [note.key] : [],
    )
}

/**
 * Whether note `key` is known to be deleted, with nothing in it that is still to be saved or
 * decided, which would bring it back.
 */
export function isNoteGone(
  { queryClient, session, unresolved }: Omit<Desk, 'api'>,
  key: string,
): boolean {
  const tree = treeNow(queryClient)
  if (tree === undefined || tree.has(key)) return false
  if (isDraft(queryClient.getQueryData<Note | null>(['note', 'note', key]))) return false
  if (unresolved.get('note', key) !== undefined) return false
  return ![...session.pages].some((saver) => saver.page === `note/${key}` && saver.unsaved())
}

/**
 * Forgets what this tab has of those of `keys` that are deleted, so that nothing here brings them
 * back. One that the tree still has was moved out, or came back, on another device: it is kept.
 */
export async function dropDeleted(
  { queryClient, session, unresolved }: Desk,
  keys: readonly string[],
  /** Whether the tree has been read since. */
  isRead: boolean,
): Promise<void> {
  const tree = isRead ? treeNow(queryClient) : undefined
  const gone = new Set(keys.filter((key) => tree?.has(key) !== true))
  await dropCopies(queryClient, gone)
  for (const key of gone) unresolved.delete('note', key)
  dropPages(session, gone)
  for (const saver of [...session.pages]) {
    if (gone.has(saver.page.replace(/^note\//, ''))) saver.discard()
  }
}
