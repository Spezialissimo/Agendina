import type { NoteView, ShownNote } from '@agendina/core'
import { useMemo } from 'react'
import { useLocale, useScreen } from '../app/AppProviders.tsx'
import { ChevronLeftIcon } from '../app/icons.tsx'
import { usePageFocus } from '../planner/pageFocus.ts'
import { usePlannerContext } from '../planner/PlannerContext.tsx'
import { pageSubtitle, pageTitle } from '../planner/weeks.ts'
import { NotePanel } from './NotePanel.tsx'
import { NoteReader } from './NoteReader.tsx'
import { useOpenNotesActions, useOpenNotesHere } from './openNotes.ts'
import { useOpenPage } from './useOpenPage.ts'

/**
 * A page with a note over it. Only its edge shows, above the note, which is the way back to it: its
 * text is not on screen, and was saved as when it is left.
 */
export function CoveredPage({
  panelId,
  view,
  cover: { note, editable },
}: {
  panelId: string
  view: NoteView
  cover: ShownNote
}) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const phone = useScreen() === 'phone'
  const { currentDay, onGone } = useOpenNotesHere()
  const { showAt, uncover, dropCover, takeBack } = useOpenNotesActions()
  const { store } = usePageFocus()
  const openPage = useOpenPage()
  const place = useMemo(() => ({ over: panelId }), [panelId])
  const title = pageTitle(view.kind, view.key, locale, weekRule)
  const dates = pageSubtitle(view.kind, view.key, locale, { year: !phone })
  const open = (key: string) => {
    openPage({ kind: 'note', key }, { panelId })
  }

  return (
    <div className="covered">
      <button
        type="button"
        className="covered-page"
        data-strip-of={panelId}
        aria-label={`Back to ${title}, ${dates}`}
        onClick={() => {
          uncover(panelId)
          // By touch, a cursor in the page would bring up the on-screen keyboard.
          if (store.mayMoveFocus()) store.request({ ...view, panel: panelId }, currentDay())
        }}
      >
        <ChevronLeftIcon />
        <strong>{title}</strong>
        <span>{dates}</span>
      </button>
      {editable ? (
        <NotePanel
          panelId={panelId}
          noteKey={note}
          selected={view.selected}
          onOpen={open}
          showMade={(made) => {
            showAt(place, made)
          }}
          takeBack={(made, before) => takeBack(place, made, before)}
          onGone={() => {
            dropCover(panelId, note)
            onGone(note)
            return undefined
          }}
        />
      ) : (
        <NoteReader panelId={panelId} noteKey={note} onOpen={open} />
      )}
    </div>
  )
}
