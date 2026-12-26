import type { NoteKind, Template } from '@agendina/contract'
import { merge3, weekNumber, type DayKey, type MergeChunk } from '@agendina/core'
import { completionStatus } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { useApi, useLocale, useScreen } from '../app/AppProviders.tsx'
import { ChevronDownIcon } from '../app/icons.tsx'
import { ConflictResolver } from '../editor/ConflictResolver.tsx'
import { PageEditor } from '../editor/PageEditor.tsx'
import { MonthGrid, monthOf, WeekGrid } from '../planner/MonthPicker.tsx'
import { usePlannerContext } from '../planner/PlannerContext.tsx'
import { pageLabel, pageSubtitle } from '../planner/weeks.ts'
import { applyTemplate, savePage, type PageConflict } from './applyTemplate.ts'
import { templateForQueryKey, templateQueryKey } from './useTemplate.ts'

export type TemplatePhase =
  | { type: 'editing' }
  /** `sent` is the text on its way, until the server has answered. */
  | { type: 'saving'; sent?: string }
  | { type: 'template-conflict'; current: Template; chunks: MergeChunk[]; sent: string }
  | { type: 'pages'; next: Template; conflicts: PageConflict[] }

type Failure = 'template' | 'pages' | 'page'

const FAILURES: Record<Failure, string> = {
  template: 'The template could not be saved. Check your connection and try again.',
  pages:
    'The template was saved, but not every page could be updated. Check your connection and save again.',
  page: 'This page could not be saved. Check your connection and try again.',
}

interface Props {
  kind: NoteKind
  /** The template the text was changed from, else as loaded: null if there is none yet. */
  template: Template | null
  draft: string
  /** Set when the draft has just had another device's changes merged into it. */
  merged: string | undefined
  /** Whether the draft differs from what is saved. */
  changed: boolean
  /** Whether the text on show was just saved and applied. */
  saved: boolean
  /** The first page the change is applied to (its view key). */
  from: DayKey
  phase: TemplatePhase
  autoFocus: boolean
  onDraft: (text: string) => void
  /** A clash with another device's change was decided: `text` is to be saved on `base`. */
  onResolved: (text: string, base: Template) => void
  onDiscard: () => void
  /** The template is stored: `next` is the new one, `sent` the text it was saved from. */
  onSaved: (next: Template, sent: string) => void
  /** The pages are up to date too, or left as decided. */
  onApplied: (content: string) => void
  onFrom: (from: DayKey) => void
  onPhase: (change: (phase: TemplatePhase) => TemplatePhase) => void
}

const PAGE_CLASH_TEXTS = {
  hint: 'This page and the template change touch the same lines. Choose what to keep.',
  mine: 'Keep this page’s version',
  theirs: 'Keep the template’s version',
  discard: 'Leave this page as it is',
  save: 'Save',
  counted: false,
}

/**
 * Edits the day or week template, then applies the change from a chosen page on (ADR 0008): the
 * selected page by default, or any day or week picked in the calendar of the save button.
 */
export function TemplateEditor(props: Props) {
  const { kind, template, draft, merged, changed, saved, from, phase, autoFocus } = props
  const { onDraft, onResolved, onDiscard, onSaved, onApplied, onFrom, onPhase } = props
  const api = useApi()
  const queryClient = useQueryClient()
  const locale = useLocale()
  const phone = useScreen() === 'phone'
  const { weekRule } = usePlannerContext()
  const titleId = useId()
  const [picking, setPicking] = useState(false)
  const [failed, setFailed] = useState<Failure>()
  const arrow = useRef<HTMLButtonElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const section = useRef<HTMLElement>(null)
  // The pages decided on: two can be saved at once, so no render knows which is the last.
  const decided = useRef(new Set<DayKey>())
  const label = `${kind === 'day' ? 'Day' : 'Week'} template`
  const fromLabel =
    kind === 'day'
      ? pageSubtitle('day', from, locale)
      : `week ${String(weekNumber(from, weekRule).week)}`

  const refreshPages = async () => {
    await queryClient.invalidateQueries({ queryKey: ['note', kind] })
    await queryClient.invalidateQueries({ queryKey: ['notes'] })
  }

  // The save button gone with the text while something was being decided: back on it afterwards,
  // unless the focus is elsewhere by then.
  const deciding = phase.type === 'template-conflict' || phase.type === 'pages'
  const wasDeciding = useRef(deciding)
  useEffect(() => {
    const returned = wasDeciding.current && !deciding
    wasDeciding.current = deciding
    const focused = document.activeElement
    if (returned && (focused === document.body || section.current?.contains(focused) === true)) {
      saveButton.current?.focus()
    }
  }, [deciding])

  const save = async (content: string, baseRevision: number) => {
    setFailed(undefined)
    onPhase(() => ({ type: 'saving', sent: content }))
    let stored = false
    try {
      const result = await api.saveTemplate(kind, content, baseRevision, from)
      if (result.status === 'conflict') {
        const { current, chunks } = result
        onPhase(() => ({ type: 'template-conflict', current, chunks, sent: content }))
        return
      }
      const next = result.template
      stored = true
      queryClient.setQueryData(templateQueryKey(kind), next)
      // At once: this may move the draft to the new base, and the editor has to have the text that
      // goes with it before the next key, which would otherwise delete another device's lines.
      flushSync(() => {
        onSaved(next, content)
      })
      onPhase(() => ({ type: 'saving' }))
      // Live updates skip a revision this tab already has: the pages nobody wrote are reloaded here.
      await queryClient.invalidateQueries({ queryKey: templateForQueryKey(kind) })
      const applied = await applyTemplate(api, kind, from, next)
      await refreshPages()
      if (applied.conflicts.length === 0) {
        onPhase(() => ({ type: 'editing' }))
        onApplied(next.content)
      } else {
        decided.current.clear()
        onPhase(() => ({ type: 'pages', next, conflicts: applied.conflicts }))
      }
    } catch {
      setFailed(stored ? 'pages' : 'template')
      onPhase(() => ({ type: 'editing' }))
      if (stored) void refreshPages()
    }
  }

  // Tab stays in the text (it indents, or moves between cells), so Escape is the way out of it: to
  // the save button. Pressed again, outside the text, it leaves Settings as elsewhere there.
  // Decided before CodeMirror sees the key: by then a slash menu is closed.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !inEditor(event.target) || slashMenuOpen(event.target)) return
    // Also when it only ends a composition: either way Settings has no use for it.
    event.preventDefault()
    if (endsComposition(event.nativeEvent)) return
    // The ring asked for: Firefox shows none if the text was last clicked into with the mouse.
    saveButton.current?.focus({ focusVisible: true })
  }

  const failure = failed !== undefined && <p role="alert">{FAILURES[failed]}</p>

  if (phase.type === 'template-conflict') {
    return (
      <div className="template-decisions">
        <ConflictResolver
          chunks={phase.chunks}
          texts={{
            title: 'The template changed elsewhere',
            hint: 'Another device saved changes to the same lines of the template. Choose what to keep.',
            // Discarding goes back to the other version: what was typed since the save goes too.
            discard:
              draft === phase.sent
                ? 'Discard my version'
                : 'Discard my version and what I typed since',
            save: 'Save',
            counted: false,
          }}
          onResolve={(resolved) => {
            // What was typed while the clashing save was on its way goes on top of the decision.
            const combined = merge3(phase.sent, draft, resolved)
            if (combined.status === 'conflict') {
              // It clashes with the decision: saved on the old base instead, the server asks
              // again, now with everything typed.
              void save(draft, template?.revision ?? 0)
              return
            }
            queryClient.setQueryData(templateQueryKey(kind), phase.current)
            onResolved(combined.text, phase.current)
            void save(combined.text, phase.current.revision)
          }}
          onDiscard={() => {
            queryClient.setQueryData(templateQueryKey(kind), phase.current)
            onDiscard()
            onPhase(() => ({ type: 'editing' }))
          }}
        />
      </div>
    )
  }

  if (phase.type === 'pages') {
    const { next, conflicts } = phase
    const done = (key: DayKey, replacement?: PageConflict) => {
      // From the latest list: another page may have been decided while this one was saved.
      onPhase((latest) => {
        if (latest.type !== 'pages') return latest
        const remaining = latest.conflicts.flatMap((c) =>
          c.key !== key ? [c] : replacement === undefined ? [] : [replacement],
        )
        return remaining.length === 0 ? { type: 'editing' } : { ...latest, conflicts: remaining }
      })
      if (replacement !== undefined) return
      decided.current.add(key)
      if (conflicts.every((c) => decided.current.has(c.key))) {
        void refreshPages()
        onApplied(next.content)
      }
    }
    const count = conflicts.length
    return (
      <section className="template-decisions" aria-labelledby={titleId}>
        <h3 id={titleId}>
          {count === 1 ? '1 page needs a decision' : `${String(count)} pages need a decision`}
        </h3>
        <p className="hint">
          The template was saved. On these pages you changed the same lines as the template.
        </p>
        {failure}
        {conflicts.map((conflict) => (
          <ConflictResolver
            key={`${conflict.key}@${String(conflict.revision)}`}
            chunks={conflict.chunks}
            texts={{ ...PAGE_CLASH_TEXTS, title: pageLabel(kind, conflict.key, locale, weekRule) }}
            onResolve={(resolved) => {
              setFailed(undefined)
              void savePage(api, kind, conflict, conflict.base, resolved, next).then(
                (again) => {
                  done(conflict.key, again)
                },
                () => {
                  setFailed('page')
                },
              )
            }}
            onDiscard={() => {
              done(conflict.key)
            }}
          />
        ))}
      </section>
    )
  }

  const status = changed ? (phone ? '' : 'Unsaved changes') : saved ? 'Saved' : ''
  const saving = phase.type === 'saving'
  const discard = changed && (
    <button
      type="button"
      className="button quiet"
      disabled={saving}
      onClick={() => {
        onDiscard()
        setFailed(undefined)
        // This button goes with the changes.
        saveButton.current?.focus()
      }}
    >
      {phone ? 'Discard changes' : 'Discard'}
    </button>
  )
  const statusLine = (
    <span className="template-status" role="status">
      {status}
    </span>
  )
  const closeCalendar = () => {
    setPicking(false)
    arrow.current?.focus()
  }
  const buttons = (
    <div
      className="split-button"
      onKeyDown={(event) => {
        // Closes the calendar only, not Settings around it.
        if (event.key !== 'Escape' || !picking) return
        event.preventDefault()
        closeCalendar()
      }}
    >
      <button
        type="button"
        ref={saveButton}
        className="button primary"
        // Not `disabled`, which would take the keyboard's focus from it.
        aria-disabled={saving}
        onClick={() => {
          if (!saving) void save(draft, template?.revision ?? 0)
        }}
      >
        Save and apply from {fromLabel}
      </button>
      <button
        type="button"
        ref={arrow}
        className="button primary"
        aria-label={`Choose the ${kind} to apply from`}
        title={`Choose the ${kind} to apply from`}
        aria-expanded={picking}
        disabled={saving}
        onClick={() => {
          setPicking(!picking)
        }}
      >
        <ChevronDownIcon />
      </button>
      {picking && (
        <ApplyFrom
          kind={kind}
          from={from}
          onPick={(day) => {
            onFrom(day)
            closeCalendar()
          }}
        />
      )}
    </div>
  )

  return (
    <section className="template-editor" ref={section} aria-label={label}>
      <p className="settings-lead">New {kind} pages start from this.</p>
      <div className="template-text" onKeyDownCapture={onKeyDownCapture}>
        <PageEditor
          label={label}
          value={draft}
          onChange={onDraft}
          weekRule={weekRule}
          initialSelection={{ anchor: draft.length, head: draft.length }}
          autoFocus={autoFocus}
          mergedValue={merged}
        />
      </div>
      {failure}
      {/* In the order of the screen: the phone has the save button above the rest. */}
      <div className="template-bar">
        {phone ? (
          <>
            {buttons}
            {discard}
            {statusLine}
          </>
        ) : (
          <>
            {statusLine}
            {discard}
            {buttons}
          </>
        )}
      </div>
    </section>
  )
}

/** Safari ends the composition first: its Escape is then only known by the code 229. */
function endsComposition(event: globalThis.KeyboardEvent): boolean {
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  return event.isComposing || event.keyCode === 229
}

function inEditor(target: EventTarget): boolean {
  return target instanceof Element && target.closest('.cm-editor') !== null
}

/**
 * Whether Escape is for the editor's slash menu, which it closes. Not CodeMirror's own verdict
 * (the event's defaultPrevented), which comes too late and also takes the key while a query just
 * typed is pending, with no menu on screen.
 */
function slashMenuOpen(target: EventTarget): boolean {
  if (!(target instanceof HTMLElement)) return false
  const view = EditorView.findFromDOM(target)
  return view !== null && completionStatus(view.state) === 'active'
}

/** The calendar of the save button: picks the first day, or the first week (a row). */
function ApplyFrom({
  kind,
  from,
  onPick,
}: {
  kind: NoteKind
  from: DayKey
  onPick: (day: DayKey) => void
}) {
  const { weekRule } = usePlannerContext()
  const [month, setMonth] = useState(monthOf(from))
  return (
    <div className="popup month-calendar template-apply-from" role="dialog" aria-label="Apply from">
      <p>
        Update {kind} pages from the {kind} you choose. Earlier pages stay as they are.
      </p>
      {kind === 'day' ? (
        <MonthGrid focus={from} rule={weekRule} month={month} setMonth={setMonth} onPick={onPick} />
      ) : (
        <WeekGrid week={from} rule={weekRule} month={month} setMonth={setMonth} onPick={onPick} />
      )}
    </div>
  )
}
