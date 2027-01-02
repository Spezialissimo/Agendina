import type { Note } from '@agendina/contract'
import { ROOT_NOTE, buildNoteTree, type NoteTree, type TreeNote } from '@agendina/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { useSession } from '../auth/session.ts'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { draftNote, isWritten, newNoteKey } from './newNote.ts'
import { NotePath } from './NotePath.tsx'
import { NoteView } from './NoteView.tsx'
import { rememberPlace, rememberTree } from './openNotes.ts'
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

/** The levels above note `key`, as its path shows them; what is learnt of them is remembered. */
export function useLevels(key: string): readonly TreeNote[] {
  const { tree, isError } = useNoteTree()
  const { data: note } = useQuery(noteQuery(useApi(), 'note', key))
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
  return levels
}

/** A panel with a note in it that others can be opened and made from, in its place or elsewhere. */
export function NotePanel({
  panelId,
  noteKey: key,
  selected = false,
  place,
  onOpen,
  showMade,
  takeBack,
  onGone,
}: {
  panelId: string
  noteKey: string
  /** It lies over the page of the selected day or week. */
  selected?: boolean
  /** What to say of where it is, instead of its path. */
  place?: ReactNode
  /** A level of the path or a note inside was chosen. */
  onOpen: (key: string) => void
  /** Shows a note made just now in place of this one. */
  showMade: (key: string) => void
  /** Undoes that, back to `before`; returns the note that is there. */
  takeBack: (key: string, before: string) => string
  /** The note is gone. Returns the note that takes its place, if one does. */
  onGone: (isThere: (key: string) => boolean) => string | undefined
}) {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const { tree } = useNoteTree()
  const levels = useLevels(key)
  // The note made here last: the cursor starts in its title, until another note shows here. It can take
  // a moment until it shows itself.
  const [made, setMade] = useState<{ key: string; isShown: boolean }>()
  if (made?.key === key && !made.isShown) setMade({ key, isShown: true })
  if (made?.isShown === true && made.key !== key) setMade(undefined)
  // The note on show when making one inside it failed, to say so until it is left. The way back to it
  // from the one that was not made can take a moment.
  const [failed, setFailed] = useState<{ in: string; made?: string }>()
  if (failed !== undefined && failed.in !== key && failed.made !== key) setFailed(undefined)
  // A key whose answer was lost: the server may have that note, and makes no second one with it.
  const unanswered = useRef<{ key: string; parent: string }>(undefined)

  const open = useCallback(
    (to: string) => {
      setMade(undefined)
      onOpen(to)
    },
    [onOpen],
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
    setMade({ key: added, isShown: false })
    setFailed(undefined)
    showMade(added)
    try {
      storeNote(queryClient, await api.createNote({ key: added, title: '', parentKey: parent }))
    } catch (error) {
      // Where another account is by now is not for this one to change.
      if (isWritten(queryClient, session, added) || session.hasEnded() || session.isAway()) return
      if (!(error instanceof ApiError)) unanswered.current = { key: added, parent }
      const back = takeBack(added, parent)
      queryClient.setQueryData<Note | null>(queryKey, null)
      setFailed({ in: back, made: added })
    }
  }

  return (
    <NoteView
      panelId={panelId}
      noteKey={key}
      selected={selected}
      place={place ?? (key === ROOT_NOTE ? undefined : <NotePath levels={levels} onOpen={open} />)}
      notice={
        failed?.in === key && (
          <p className="note-notice" role="alert">
            The note could not be created.
          </p>
        )
      }
      startsInTitle={made?.key === key}
      onOpen={open}
      onNewNote={() => void newNote()}
      onGone={() => {
        const instead = onGone((each) => tree === undefined || tree.has(each))
        if (failed?.in === key) setFailed(instead === undefined ? undefined : { in: instead })
      }}
    />
  )
}
