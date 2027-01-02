import type { NoteView } from '@agendina/core'
import { CoveredPage } from '../notes/CoveredPage.tsx'
import { useOpenNotesHere } from '../notes/openNotes.ts'
import { useKeptFocus, WhileShown } from './keptFocus.tsx'
import { NotePage } from './NotePage.tsx'

/** The panel of a day or a week: its page, or the note that lies over it. */
export function DatedPanel({ panelId, view }: { panelId: string; view: NoteView }) {
  const { shown } = useOpenNotesHere()
  const cover = shown.get(panelId)
  const shows = cover === undefined ? 'page' : cover.editable ? 'note' : 'note to read'
  const onLeft = useKeptFocus(panelId, shows, cover?.editable === false ? cover.note : undefined)

  return (
    <WhileShown key={shows} onLeft={onLeft}>
      {cover === undefined ? (
        <NotePage panelId={panelId} view={view} />
      ) : (
        <CoveredPage panelId={panelId} view={view} cover={cover} />
      )}
    </WhileShown>
  )
}
