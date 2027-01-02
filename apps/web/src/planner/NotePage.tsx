import { addDays, compareDays, type DayKey, type NoteView } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { useState, type ComponentProps } from 'react'
import { useApi, useLocale, useScreen } from '../app/AppProviders.tsx'
import { usePlannerContext } from './PlannerContext.tsx'
import { PageText, PageTools } from './PageText.tsx'
import { useFocusRequest, usePageFocus, useWritingPage } from './pageFocus.ts'
import { useTextSize } from './textSize.ts'
import { pageLabel, pageSubtitle, pageTitle } from './weeks.ts'
import { useNoteDocument } from '../editor/useNoteDocument.ts'
import { LinkedFrom } from '../notes/LinkedFrom.tsx'
import { useNewNoteFrom } from '../notes/useNewNoteFrom.ts'

/**
 * The key of the note shown for `view`. A week page is keyed by the week's first day, but pages
 * written before the user changed the week start begin on another day of the week: show the
 * earliest of those when there is no page for the first day. Undefined while loading, so nothing
 * is typed into a page that is about to change.
 */
export function usePageKey(view: Pick<NoteView, 'kind' | 'key'>): DayKey | undefined {
  const api = useApi()
  const last = addDays(view.key, 6)
  const notes = useQuery({
    queryKey: ['notes', 'week', view.key, last],
    queryFn: () => api.listNotes('week', view.key, last),
    enabled: view.kind === 'week',
  })
  if (view.kind === 'day') return view.key
  if (notes.data === undefined) return notes.isError ? view.key : undefined
  const keys = notes.data.map((n) => n.key).sort(compareDays)
  return keys.includes(view.key) ? view.key : (keys[0] ?? view.key)
}

/** One page of the planner: a day or a week, written in where it is. */
export function NotePage({ panelId, view }: { panelId: string; view: NoteView }) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const pageKey = usePageKey(view)
  const focusRequest = useFocusRequest(view, panelId)
  const textSize = useTextSize(view.kind)
  const phone = useScreen() === 'phone'
  const { store } = usePageFocus()
  const { kind, key, selected } = view
  const writing = useWritingPage({ kind, key, panel: panelId, selected })
  // Where the page's save status goes, in the header.
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null)

  const title = pageTitle(view.kind, view.key, locale, weekRule)
  const subtitle = pageSubtitle(view.kind, view.key, locale, { year: !phone })
  // The heading is only the weekday for a day: the section is named by the whole date.
  const label = pageLabel(view.kind, view.key, locale, weekRule)

  return (
    <section
      className="page"
      aria-label={label}
      aria-current={view.selected || undefined}
      data-writing={writing || undefined}
      data-page-kind={view.kind}
      data-page-key={view.key}
      data-panel={panelId}
      data-text-size={textSize}
      tabIndex={-1}
      onFocus={(event) => {
        if (event.target.closest('[data-editor]') !== null) {
          store.wroteIn({ kind, key, panel: panelId })
        }
      }}
    >
      <header className="page-header">
        <div className="page-title">
          <h2>{title}</h2>
          <p className="page-subtitle">{subtitle}</p>
        </div>
        <PageTools kind={view.kind} writing={writing} statusSlot={setStatusSlot} />
      </header>
      {pageKey !== undefined && (
        <DatedText
          key={`${view.kind}/${pageKey}`}
          panelId={panelId}
          view={view}
          pageKey={pageKey}
          label={label}
          focusRequest={focusRequest}
          writing={writing}
          statusSlot={statusSlot}
        />
      )}
    </section>
  )
}

/** The text of a dated page, with a document of its own for each page, and what links to it. */
function DatedText({
  panelId,
  view,
  pageKey,
  ...props
}: { panelId: string; view: NoteView; pageKey: DayKey } & Omit<
  ComponentProps<typeof PageText>,
  'page' | 'document' | 'newNote' | 'children'
>) {
  const { kind } = view
  const document = useNoteDocument(kind, pageKey)
  const newNote = useNewNoteFrom(panelId, document.document)
  return (
    <PageText page={{ kind, key: pageKey }} document={document} newNote={newNote} {...props}>
      {/* The text would push it down. */}
      {document.status !== 'loading' && <LinkedFrom kind={kind} pageKey={view.key} />}
    </PageText>
  )
}
