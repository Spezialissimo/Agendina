import type { NoteView, PageRef, ShownNote } from '@agendina/core'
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

/** The edge of a page that a note lies over: it shows above the note, and is the way back. */
export function CoveredEdge({
  panelId,
  page,
  title,
  detail,
  onUncover,
}: {
  panelId: string
  page: PageRef
  title: string
  detail: string | undefined
  onUncover: (panelId: string) => void
}) {
  const { currentDay } = useOpenNotesHere()
  const { store } = usePageFocus()
  return (
    <button
      type="button"
      className="covered-page"
      data-strip-of={panelId}
      aria-label={`Back to ${detail === undefined ? title : `${title}, ${detail}`}`}
      onClick={() => {
        onUncover(panelId)
        // By touch, a cursor in the page would bring up the on-screen keyboard.
        if (store.mayMoveFocus()) store.request({ ...page, panel: panelId }, currentDay())
      }}
    >
      <ChevronLeftIcon />
      <strong>{title}</strong>
      {detail !== undefined && <span>{detail}</span>}
    </button>
  )
}

/**
 * A page with a note over it. Only its edge shows, above the note: its text is not on screen, and
 * was saved as when it is left.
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
  const { onGone } = useOpenNotesHere()
  const { showAt, uncover, dropCover, takeBack } = useOpenNotesActions()
  const openPage = useOpenPage()
  const place = useMemo(() => ({ over: panelId }), [panelId])
  const title = pageTitle(view.kind, view.key, locale, weekRule)
  const dates = pageSubtitle(view.kind, view.key, locale, { year: !phone })
  const open = (key: string) => {
    openPage({ kind: 'note', key }, { panelId })
  }

  return (
    <div className="covered">
      <CoveredEdge panelId={panelId} page={view} title={title} detail={dates} onUncover={uncover} />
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
            if (dropCover(panelId, note)) onGone(note)
            return undefined
          }}
        />
      ) : (
        <NoteReader panelId={panelId} noteKey={note} onOpen={open} />
      )}
    </div>
  )
}
