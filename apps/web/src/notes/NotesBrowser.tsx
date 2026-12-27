import type { Note } from '@agendina/contract'
import { ROOT_NOTE, buildNoteTree, type NoteTree, type TreeNote } from '@agendina/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { useSession } from '../auth/session.ts'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { usePageFocus } from '../planner/pageFocus.ts'
import { draftNote, newNoteKey } from './newNote.ts'
import { NotePath } from './NotePath.tsx'
import { NoteView } from './NoteView.tsx'
import { rememberPlace, rememberTree, useOpenNotesActions, useOpenNotesHere } from './openNotes.ts'
import { storeNote, useNoteTree } from './useNoteTree.ts'

const NOWHERE: readonly TreeNote[] = []
/** What there is without the tree: the way to the top. */
const TOP_ONLY = buildNoteTree([])

/** The levels above `note`, also when it is so new that the tree does not have it. */
function levelsAbove(tree: NoteTree, key: string, note: Note | null | undefined) {
  if (tree.has(key)) return tree.pathTo(key)
  // Of a note that is not there nothing is known.
  if (note == null) return NOWHERE
  const parent = tree.get(note.parentKey ?? ROOT_NOTE)
  return parent === undefined ? NOWHERE : [...tree.pathTo(parent.key), parent]
}

/** The panel that goes around the tree of notes, one note at a time. */
export function NotesBrowser({ panelId }: { panelId: string }) {
  const { shown, currentDay } = useOpenNotesHere()
  const { browse, leave, takeBack } = useOpenNotesActions()
  const { store } = usePageFocus()
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const { tree, isError } = useNoteTree()
  const key = shown.get(panelId)?.note ?? ROOT_NOTE
  const { data: note } = useQuery(noteQuery(api, 'note', key))
  // The note made here last: the cursor starts in its title.
  const [made, setMade] = useState<string>()
  // The note on show when making one inside it failed, to say so until it is left.
  const [failedIn, setFailedIn] = useState<string>()
  if (failedIn !== undefined && failedIn !== key) setFailedIn(undefined)
  // A key whose answer was lost: the server may have that note, and makes no second one with it.
  const unanswered = useRef<{ key: string; parent: string }>(undefined)

  const levels = useMemo(() => {
    if (key === ROOT_NOTE) return NOWHERE
    const known = tree ?? (isError ? TOP_ONLY : undefined)
    return known === undefined ? NOWHERE : levelsAbove(known, key, note)
  }, [tree, isError, key, note])
  useEffect(() => {
    if (tree !== undefined) rememberTree(tree)
  }, [tree])
  useEffect(() => {
    rememberPlace(key, levels)
  }, [key, levels])

  const open = useCallback(
    (to: string) => {
      setMade(undefined)
      browse(to)
      // By touch, a cursor in the note would bring up the on-screen keyboard.
      if (store.mayMoveFocus()) store.request({ kind: 'note', key: to }, currentDay())
    },
    [browse, store, currentDay],
  )

  const newNote = async () => {
    const parent = key
    const again = unanswered.current?.parent === parent ? unanswered.current.key : undefined
    const added = again ?? newNoteKey()
    const { queryKey } = noteQuery(api, 'note', added)
    unanswered.current = undefined
    // Shown and written in at once. What is typed is saved also if the request below fails: a
    // save makes a note that is not there.
    queryClient.setQueryData<Note | null>(queryKey, draftNote(added, parent))
    setMade(added)
    setFailedIn(undefined)
    browse(added)
    try {
      storeNote(queryClient, await api.createNote({ key: added, title: '', parentKey: parent }))
    } catch (error) {
      const typed = [...session.pages].some(
        (saver) => saver.page === `note/${added}` && saver.unsaved(),
      )
      const saved = (queryClient.getQueryData<Note | null>(queryKey)?.revision ?? 0) > 0
      // Where another account is by now is not for this one to change.
      if (typed || saved || session.hasEnded() || session.isAway()) return
      if (!(error instanceof ApiError)) unanswered.current = { key: added, parent }
      const back = takeBack(added, parent)
      queryClient.setQueryData<Note | null>(queryKey, null)
      setFailedIn(back)
    }
  }

  return (
    <NoteView
      panelId={panelId}
      noteKey={key}
      place={key === ROOT_NOTE ? undefined : <NotePath levels={levels} onOpen={open} />}
      notice={
        failedIn === key && (
          <p className="note-notice" role="alert">
            The note could not be created.
          </p>
        )
      }
      startsInTitle={made === key}
      onOpen={open}
      onNewNote={() => void newNote()}
      onGone={() => {
        const above = leave(key, (each) => tree === undefined || tree.has(each))
        if (failedIn === key) setFailedIn(above)
      }}
    />
  )
}
