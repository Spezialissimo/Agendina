import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { withinTime } from '../app/timeLimit.ts'
import { NoteDialog } from './NoteDialog.tsx'
import { titleOf } from './titleOf.ts'
import { TreePicker } from './TreePicker.tsx'
import { readTreeAgain, storeNote, useNoteTree } from './useNoteTree.ts'

/** How long the server may take to answer. */
const MOVE_LIMIT_MS = 10_000

/** Asks where note `noteKey` goes, and moves it there with everything inside it. */
export function MoveNoteDialog({
  noteKey,
  title,
  onClose,
}: {
  noteKey: string
  title: string
  onClose: () => void
}) {
  const api = useApi()
  const queryClient = useQueryClient()
  const { tree, isError } = useNoteTree()
  const [selected, setSelected] = useState<string>()
  /** Where the note is on its way to. */
  const [movingTo, setMovingTo] = useState<string>()
  /** Where it could not be moved to. */
  const [failedTo, setFailedTo] = useState<string>()
  // Closed while a move is under way, it leaves the one opened after it alone.
  const isOpen = useRef(false)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])

  const moved = useMemo(() => new Set(tree?.within(noteKey)), [tree, noteKey])
  const refused = (key: string) => {
    if (moved.has(key)) return 'Being moved'
    return key === tree?.parentOf(noteKey) ? 'Here now' : undefined
  }
  // The notes may change elsewhere while this is open.
  const place = selected === undefined ? undefined : tree?.get(selected)
  // The news of a move can come before its answer: the place is then where the note is.
  const allowed =
    movingTo !== undefined || (place !== undefined && refused(place.key) === undefined)
  const chosen = allowed ? place : undefined
  if (tree !== undefined && selected !== undefined && chosen === undefined) setSelected(undefined)

  // It was moved after all, and only the answer was lost.
  const arrived = failedTo !== undefined && tree?.parentOf(noteKey) === failedTo
  const close = useEffectEvent(onClose)
  useLayoutEffect(() => {
    if (arrived) close()
  }, [arrived])

  const move = async (parentKey: string) => {
    setMovingTo(parentKey)
    setFailedTo(undefined)
    try {
      const note = await withinTime(MOVE_LIMIT_MS, (signal) =>
        api.updateNote(noteKey, { parentKey }, { signal }),
      )
      storeNote(queryClient, note)
      if (isOpen.current) onClose()
    } catch {
      // The place may be gone, lie inside the note by now, or have the note already.
      await readTreeAgain(queryClient)
      setFailedTo(parentKey)
      setMovingTo(undefined)
    }
  }

  return (
    <NoteDialog
      title={`Move “${title}”`}
      hint="Choose the note to put it in. Everything inside it moves too."
      error={failedTo !== undefined && !arrived ? 'The note could not be moved.' : undefined}
      confirm={chosen === undefined ? 'Move' : `Move to ${titleOf(chosen)}`}
      ready={chosen !== undefined}
      busy={movingTo !== undefined}
      onConfirm={() => {
        if (chosen !== undefined) void move(chosen.key)
      }}
      onClose={onClose}
    >
      {tree === undefined ? (
        <p role={isError ? 'alert' : 'status'}>
          {isError ? 'The notes could not be loaded.' : 'Loading…'}
        </p>
      ) : (
        <TreePicker
          tree={tree}
          selected={chosen?.key}
          startAt={noteKey}
          onSelect={(key) => {
            setSelected(key)
            setFailedTo(undefined)
          }}
          refused={refused}
          disabled={movingTo !== undefined}
        />
      )}
    </NoteDialog>
  )
}
