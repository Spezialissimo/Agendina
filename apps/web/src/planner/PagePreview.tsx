import { ROOT_NOTE, ROOT_TITLE, type NoteView, type PageRef, type PanelView } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { useApi, useLocale } from '../app/AppProviders.tsx'
import { MarkdownView } from '../editor/MarkdownView.tsx'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { PinIcon } from '../app/icons.tsx'
import { NoteCards } from '../notes/NoteCards.tsx'
import { usePinnedNote } from '../notes/usePinnedNote.ts'
import { useTemplateFor } from '../templates/useTemplate.ts'
import { CalendarPage } from './CalendarPage.tsx'
import { usePageKey } from './NotePage.tsx'
import { usePlannerContext } from './PlannerContext.tsx'
import { useTextSize } from './textSize.ts'
import { pageTitle } from './weeks.ts'

/**
 * A page as the planner draws it, to look at: the layout editor shows it inside its frames.
 * Nothing in it takes focus or a pointer (the frame around it does), and screen readers get only
 * `label`, which says what the page is ("Day after"). `selected` pages have their controls above.
 */
export function PagePreview({
  view,
  label,
  selected = false,
}: {
  view: PanelView
  label: string
  selected?: boolean
}) {
  if (view.type === 'note') return <NotePreview view={view} label={label} />
  if (view.type === 'notesBrowser') return <BrowserPreview label={label} />
  if (view.type === 'pinnedNote')
    return <PinnedPreview noteKey={view.noteKey} selected={selected} />
  return (
    <div className="page-preview calendar-preview">
      <p className="page-preview-label">{label}</p>
      <div className="page-preview-content" aria-hidden="true" inert>
        <CalendarPage view={view} />
      </div>
    </div>
  )
}

function PreviewHeader({ title, label }: { title: string; label: string }) {
  return (
    <header className="page-header">
      <div className="page-title" aria-hidden="true" inert>
        <h2>{title}</h2>
      </div>
      <p className="page-preview-label">{label}</p>
    </header>
  )
}

function NotePreview({ view, label }: { view: NoteView; label: string }) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const textSize = useTextSize(view.kind)
  const pageKey = usePageKey(view)
  return (
    <div className="page page-preview" data-text-size={textSize}>
      <PreviewHeader title={pageTitle(view.kind, view.key, locale, weekRule)} label={label} />
      {pageKey !== undefined && <PreviewText kind={view.kind} pageKey={pageKey} />}
    </div>
  )
}

/** The notes browser, on the top note. */
function BrowserPreview({ label }: { label: string }) {
  const textSize = useTextSize('note')
  return (
    <div className="page page-preview note-page" data-text-size={textSize}>
      <PreviewHeader title={ROOT_TITLE} label={label} />
      <PreviewText kind="note" pageKey={ROOT_NOTE} />
      <div aria-hidden="true" inert>
        <NoteCards noteKey={ROOT_NOTE} onOpen={() => undefined} />
      </div>
    </div>
  )
}

/** A pinned note, or that it was deleted. "Pinned" is its label. */
function PinnedPreview({ noteKey, selected }: { noteKey: string; selected: boolean }) {
  const textSize = useTextSize('note')
  const { title, isDeleted } = usePinnedNote(noteKey)
  return (
    <div className="page page-preview note-page pinned-preview" data-text-size={textSize}>
      <p className="pinned-mark">
        <PinIcon />
        Pinned
      </p>
      <h2 className="note-title" aria-hidden="true">
        {isDeleted ? 'This note was deleted' : title}
      </h2>
      {isDeleted ? (
        selected && <p className="pinned-deleted">Choose another one above.</p>
      ) : (
        <>
          <PreviewText kind="note" pageKey={noteKey} />
          <div aria-hidden="true" inert>
            <NoteCards noteKey={noteKey} onOpen={() => undefined} />
          </div>
        </>
      )}
    </div>
  )
}

/** What is saved in the page, or the template it starts from. Reads only: nothing is saved. */
function PreviewText({ kind, pageKey }: { kind: PageRef['kind']; pageKey: string }) {
  const api = useApi()
  const note = useQuery(noteQuery(api, kind, pageKey))
  const template = useTemplateFor(kind, pageKey)
  // The template only matters for a page nobody wrote.
  const text =
    note.data === null
      ? template.data === undefined
        ? undefined
        : (template.data?.content ?? '')
      : note.data?.content
  if (text === undefined) {
    const failed = note.isError || (note.data === null && template.isError)
    return failed ? <p className="page-preview-failed">This page could not be loaded.</p> : null
  }
  return (
    <div className="page-preview-content" aria-hidden="true" inert>
      <MarkdownView text={text} />
    </div>
  )
}
