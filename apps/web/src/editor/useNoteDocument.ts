import type { Note, PageKind } from '@agendina/contract'
import { ROOT_NOTE } from '@agendina/core'
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Api } from '../api/client.ts'
import { useSession } from '../auth/session.ts'
import { useApi } from '../app/AppProviders.tsx'
import { isDraft } from '../notes/newNote.ts'
import { useTitleUnsaved } from '../notes/noteTitle.ts'
import { useKnownNote } from '../notes/useNoteTree.ts'
import { useTemplateFor } from '../templates/useTemplate.ts'
import type { SaveStatus } from './autosave.ts'
import { pageDocumentOf } from './pageDocument.ts'
import { useUnresolvedPages } from './unresolved.ts'

/**
 * The saved note of a page, shared by everything that shows the page. One just made here is not
 * asked for before the server has answered with it: that would find nothing, as if it were gone.
 */
export const noteQuery = (api: Api, kind: PageKind, key: string) => ({
  queryKey: ['note', kind, key],
  queryFn: async ({ client, queryKey }: { client: QueryClient; queryKey: QueryKey }) => {
    const before = client.getQueryData<Note | null>(queryKey)
    const read = await api.getNote(kind, key)
    const now = client.getQueryData<Note | null>(queryKey)
    // A slow read can cross a save, and then has the text from before it.
    const isOlder =
      now != null &&
      (read === null ? kind !== 'note' && now !== before : read.revision < now.revision)
    return isOlder ? now : read
  },
  enabled: ({ state }: { state: { data?: Note | null | undefined } }) => !isDraft(state.data),
})

/**
 * One page's text, kept in sync with the server (`PageDocument`), for the editor that shows it. It
 * is the page's, not this editor's: what is still to be saved or decided shows in the next one.
 *
 * `gone` is for a note that is not there (any more), with neither text nor a title still to be
 * saved: it is not an empty page to write in, and what shows it can leave. Text or a title still
 * to be saved brings a deleted note back.
 */
export function useNoteDocument(kind: PageKind, key: string) {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const unresolved = useUnresolvedPages()
  const note = useQuery(noteQuery(api, kind, key))
  const known = useKnownNote(key, note)
  const template = useTemplateFor(kind, key)
  const canBeGone = kind === 'note' && key !== ROOT_NOTE
  const titleUnsaved = useTitleUnsaved(canBeGone ? key : undefined)
  const document = useMemo(
    () => pageDocumentOf(kind, key, { api, queryClient, session, unresolved }),
    [kind, key, api, queryClient, session, unresolved],
  )
  const { text, merged, status, conflict, waits, notMade } = useSyncExternalStore(
    document.subscribe,
    document.get,
  )

  useEffect(() => document.open(), [document])

  useEffect(() => {
    document.take({ note: note.data, template: template.data })
  }, [document, note.data, template.data])

  // A conflict that was left behind shows once the page is read again, as there may be a newer
  // version to decide about; offline there is none to wait for.
  const canRenew = note.isFetchedAfterMount || note.fetchStatus === 'paused'
  useEffect(() => {
    if (waits && canRenew) document.renew(note.data)
  }, [document, waits, canRenew, note.data])

  const isUnsaved = status !== 'saved' && status !== 'loading'
  return {
    text,
    merged,
    status: waits ? ('loading' satisfies SaveStatus) : status,
    conflict: waits ? undefined : conflict,
    notMade,
    /** The page itself, for what goes on when it is no longer on screen. */
    document,
    edit: document.edit,
    resolve: document.resolve,
    discard: document.discard,
    isError: note.isError || template.isError,
    gone: canBeGone && known === null && !isUnsaved && !titleUnsaved,
  }
}
