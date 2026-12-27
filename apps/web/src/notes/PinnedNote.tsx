import { NoteReader } from './NoteReader.tsx'
import { usePinnedNote } from './usePinnedNote.ts'
import { useOpenPage } from './useOpenPage.ts'

/** The panel of a pinned note, which is only read there: it is written in where else it is open. */
export function PinnedNote({ panelId, noteKey }: { panelId: string; noteKey: string }) {
  const openPage = useOpenPage()
  const { isDeleted } = usePinnedNote(noteKey)
  if (isDeleted) {
    return (
      <section
        className="page note-page"
        aria-label="Pinned note"
        data-panel={panelId}
        tabIndex={-1}
      >
        <h2 className="note-title">This note was deleted</h2>
      </section>
    )
  }
  return (
    <NoteReader
      panelId={panelId}
      noteKey={noteKey}
      onOpen={(key) => {
        openPage({ kind: 'note', key }, { panelId })
      }}
    />
  )
}
