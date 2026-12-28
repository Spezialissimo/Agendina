import { ROOT_NOTE } from '@agendina/core'
import { useCallback } from 'react'
import { useKeptFocus, WhileShown } from '../planner/keptFocus.tsx'
import { usePageFocus } from '../planner/pageFocus.ts'
import { NotePanel } from './NotePanel.tsx'
import { NoteReader } from './NoteReader.tsx'
import { useOpenNotesActions, useOpenNotesHere } from './openNotes.ts'

/**
 * The panel that goes around the tree of notes, one note at a time. One that is pinned in another
 * panel on screen is written in there, and only read here.
 */
export function NotesBrowser({ panelId }: { panelId: string }) {
  const { shown, currentDay, onGone } = useOpenNotesHere()
  const { showAt, leave, takeBack } = useOpenNotesActions()
  const { store } = usePageFocus()
  const here = shown.get(panelId)
  const key = here?.note ?? ROOT_NOTE
  const isRead = here?.editable === false
  const shows = isRead ? 'note to read' : 'note'
  const onLeft = useKeptFocus(panelId, shows, isRead ? key : undefined)

  const open = useCallback(
    (to: string) => {
      showAt('browser', to)
      // By touch, a cursor in the note would bring up the on-screen keyboard.
      if (store.mayMoveFocus())
        store.request({ kind: 'note', key: to, panel: panelId }, currentDay())
    },
    [showAt, store, currentDay, panelId],
  )

  return (
    <WhileShown key={shows} onLeft={onLeft}>
      {isRead ? (
        <NoteReader panelId={panelId} noteKey={key} onOpen={open} />
      ) : (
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
      )}
    </WhileShown>
  )
}
