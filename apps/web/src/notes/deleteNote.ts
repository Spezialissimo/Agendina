import type { Note } from '@agendina/contract'
import type { QueryClient } from '@tanstack/react-query'
import { ApiError, type Api } from '../api/client.ts'
import { withinTime } from '../app/timeLimit.ts'
import type { Session } from '../auth/session.ts'
import type { UnresolvedPages } from '../editor/unresolved.ts'
import { isDraft } from './newNote.ts'
import { passBy } from './openNotes.ts'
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
  /** Another number of notes than agreed to; none was deleted. */
  | 'count changed'
  /** Something typed in them could not be saved; none was deleted. */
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
  /** Asked right before the server is told: from then on there is no way back. */
  goesAhead: () => boolean,
): Promise<Outcome> {
  const { api, queryClient } = desk
  const [key] = keys
  if (key === undefined || !(await saveAllIn(desk, keys))) return 'not saved'
  if (!goesAhead()) return 'stopped'
  try {
    await withinTime(DELETE_LIMIT_MS, api.deleteNotes(key, keys.length))
  } catch (error) {
    await readTreeAgain(queryClient)
    const changed = error instanceof ApiError && error.code === 'count_changed'
    return changed ? 'count changed' : 'failed'
  }
  await dropDeleted(desk, keys, await readTreeAgain(queryClient))
  return 'deleted'
}

/**
 * Saves what is unsaved in `keys`, and in notes still being made inside them. False when some of
 * it could not be, or turned out to be in conflict with another device.
 */
async function saveAllIn({ queryClient, session, unresolved }: Desk, keys: readonly string[]) {
  const all = new Set([...keys, ...draftsIn(queryClient, keys)])
  const pages = new Set([...all].map((key) => `note/${key}`))
  const undecided = () => [...all].filter((key) => unresolved.get('note', key) !== undefined)
  const before = undecided()
  const unsaved = await session.save(({ page }) => pages.has(page))
  return unsaved === 0 && undecided().every((key) => before.includes(key))
}

function draftsIn(queryClient: QueryClient, keys: readonly string[]): string[] {
  return queryClient
    .getQueriesData<Note | null>({ queryKey: ['note', 'note'] })
    .flatMap(([, note]) =>
      note != null && isDraft(note) && keys.includes(note.parentKey ?? '') ? [note.key] : [],
    )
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
  passBy(gone)
  for (const key of gone) unresolved.delete('note', key)
  for (const saver of [...session.pages]) {
    if (gone.has(saver.page.replace(/^note\//, ''))) saver.discard()
  }
}
