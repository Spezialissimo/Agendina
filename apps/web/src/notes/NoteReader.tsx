import { ROOT_NOTE, ROOT_TITLE } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { MarkdownView } from '../editor/MarkdownView.tsx'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { useMoveEndsHere } from '../planner/keptFocus.tsx'
import { useOpenLink } from '../planner/openLink.ts'
import { useTextSize } from '../planner/textSize.ts'
import { LinkedFrom } from './LinkedFrom.tsx'
import { NoteCards } from './NoteCards.tsx'
import { NotePath } from './NotePath.tsx'
import { useLevels } from './NotePanel.tsx'
import { useOpenNotesHere } from './openNotes.ts'
import { titleOf } from './titleOf.ts'
import { useNoteTree } from './useNoteTree.ts'

/**
 * A note that is written in in another panel, which has its one editor: here it can only be read,
 * as it was last saved. A click in it puts the cursor there.
 */
export function NoteReader({
  panelId,
  noteKey,
  onOpen,
}: {
  panelId: string
  noteKey: string
  onOpen: (key: string) => void
}) {
  const { data: note } = useQuery(noteQuery(useApi(), 'note', noteKey))
  const { tree } = useNoteTree()
  const levels = useLevels(noteKey)
  const { currentDay } = useOpenNotesHere()
  const openLink = useOpenLink()
  const textSize = useTextSize('note')
  const section = useRef<HTMLElement>(null)
  const page = { kind: 'note', key: noteKey } as const
  const store = useMoveEndsHere(section, noteKey, panelId)

  const known = note ?? tree?.get(noteKey)
  const title = noteKey === ROOT_NOTE ? ROOT_TITLE : known === undefined ? '' : titleOf(known)
  return (
    <section
      ref={section}
      className="page note-page"
      aria-label={title === '' ? 'Note' : title}
      data-page-kind="note"
      data-page-key={noteKey}
      data-panel={panelId}
      data-text-size={textSize}
      tabIndex={-1}
      onClick={(event) => {
        const { target } = event
        if (target instanceof Element && target.closest('a, button') !== null) return
        // Selecting text to copy is not a click in it.
        if (window.getSelection()?.isCollapsed === false || !store.mayMoveFocus()) return
        store.request(page, currentDay())
      }}
    >
      <header className="note-header" data-top={noteKey === ROOT_NOTE || undefined}>
        {noteKey !== ROOT_NOTE && <NotePath levels={levels} onOpen={onOpen} />}
        <h2 className="note-title">{title}</h2>
      </header>
      <div className="page-body">
        {note != null && (
          <MarkdownView
            text={note.content}
            noteTree={tree}
            {...(openLink === undefined ? {} : { onOpenLink: openLink })}
          />
        )}
        <NoteCards noteKey={noteKey} onOpen={onOpen} />
        {note != null && <LinkedFrom kind="note" pageKey={noteKey} />}
      </div>
    </section>
  )
}
