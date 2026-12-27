import { ROOT_NOTE } from '@agendina/core'
import { useCallback } from 'react'
import { usePageFocus } from '../planner/pageFocus.ts'
import { NotePanel } from './NotePanel.tsx'
import { useOpenNotesActions, useOpenNotesHere } from './openNotes.ts'

/** The panel that goes around the tree of notes, one note at a time. */
export function NotesBrowser({ panelId }: { panelId: string }) {
  const { shown, currentDay, onGone } = useOpenNotesHere()
  const { showAt, leave, takeBack } = useOpenNotesActions()
  const { store } = usePageFocus()
  const key = shown.get(panelId)?.note ?? ROOT_NOTE

  const open = useCallback(
    (to: string) => {
      showAt('browser', to)
      // By touch, a cursor in the note would bring up the on-screen keyboard.
      if (store.mayMoveFocus()) store.request({ kind: 'note', key: to }, currentDay())
    },
    [showAt, store, currentDay],
  )

  return (
    <NotePanel
      panelId={panelId}
      noteKey={key}
      onOpen={open}
      showMade={(made) => {
        showAt('browser', made)
      }}
      takeBack={(made, before) => takeBack('browser', made, before)}
      onGone={(isThere) => {
        onGone(key)
        return leave(key, isThere)
      }}
    />
  )
}
