import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { NoteDialog } from './NoteDialog.tsx'
import { titleOf } from './titleOf.ts'
import { TreePicker } from './TreePicker.tsx'
import { refreshNoteLists, storeNote, useNoteTree } from './useNoteTree.ts'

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
  const [failed, setFailed] = useState(false)
  const moving = useRef(false)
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
  const chosen = place !== undefined && refused(place.key) === undefined ? place : undefined
  if (tree !== undefined && selected !== undefined && chosen === undefined) setSelected(undefined)

  const move = async (parentKey: string) => {
    if (moving.current) return
    moving.current = true
    setFailed(false)
    try {
      storeNote(queryClient, await api.updateNote(noteKey, { parentKey }))
      if (isOpen.current) onClose()
    } catch {
      setFailed(true)
      // The place may be gone, or lie inside the note by now.
      refreshNoteLists(queryClient)
    } finally {
      moving.current = false
    }
  }

  return (
    <NoteDialog
      title={`Move “${title}”`}
      hint="Choose the note to put it in. Everything inside it moves too."
      error={failed ? 'The note could not be moved.' : undefined}
      confirm={chosen === undefined ? 'Move' : `Move to ${titleOf(chosen)}`}
      ready={chosen !== undefined}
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
            setFailed(false)
          }}
          refused={refused}
        />
      )}
    </NoteDialog>
  )
}
