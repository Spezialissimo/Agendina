import type { PageRef } from '@agendina/core'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePlannerContext } from './PlannerContext.tsx'
import { useOpenLink } from './openLink.ts'
import { useLinking } from '../notes/useLinking.ts'
import { useNoteTree } from '../notes/useNoteTree.ts'
import { usePageFocus, type EditorFocusRequest } from './pageFocus.ts'
import { nextTextSize, TEXT_SIZE_LABEL, useTextSize, writeTextSize } from './textSize.ts'
import { ConflictResolver } from '../editor/ConflictResolver.tsx'
import { PageEditor } from '../editor/PageEditor.tsx'
import type { NewNoteHere } from '../editor/slashMenu.ts'
import { writeAtEnd } from '../editor/writeAtEnd.ts'
import {
  browserStorage,
  loadPositions,
  placeSelection,
  recallPosition,
  rememberPosition,
  savePositions,
  type PageSelection,
} from '../editor/pagePositions.ts'
import { useUnresolvedPages } from '../editor/unresolved.ts'
import type { SaveStatus } from '../editor/autosave.ts'
import type { useNoteDocument } from '../editor/useNoteDocument.ts'

/** The save status and the text size in a page's header; `statusSlot` is for `PageText`. */
export function PageTools({
  kind,
  writing,
  statusSlot,
}: {
  kind: PageRef['kind']
  writing: boolean
  statusSlot: (element: HTMLElement | null) => void
}) {
  const textSize = useTextSize(kind)
  return (
    <div className="page-tools">
      <div className="page-status" ref={statusSlot} />
      <button
        type="button"
        className="button quiet page-text-size"
        // Hidden, not removed: its room stays, so that the text does not move.
        style={writing ? undefined : { visibility: 'hidden' }}
        // The name starts with the visible "Aa" (WCAG 2.5.3, label in name).
        aria-label={`Aa, text size: ${TEXT_SIZE_LABEL[textSize]}`}
        title={`Text size: ${TEXT_SIZE_LABEL[textSize]}`}
        onClick={() => {
          writeTextSize(kind, nextTextSize(textSize))
        }}
      >
        Aa
      </button>
    </div>
  )
}

const STATUS_TEXT: Record<SaveStatus, string> = {
  loading: '',
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  offline: 'Offline, will retry',
  conflict: 'Conflict: this page changed elsewhere',
}

/**
 * The text of a page, to be written in, or the conflict to decide on in its place; then `children`,
 * which scroll with it.
 */
export function PageText({
  page: { kind, key },
  document,
  status = document.status,
  label,
  placeholder,
  focusRequest,
  writing,
  statusSlot,
  newNote,
  children,
}: {
  page: PageRef
  document: ReturnType<typeof useNoteDocument>
  /** What the header says, if it is about more than the text. */
  status?: SaveStatus | undefined
  label: string
  /** The hint in an empty page. */
  placeholder?: string
  focusRequest: EditorFocusRequest | undefined
  writing: boolean
  statusSlot: HTMLElement | null
  /** What "New note here" in the slash menu does; not in a page that can have none yet. */
  newNote: NewNoteHere | undefined
  children?: ReactNode
}) {
  const { weekRule } = usePlannerContext()
  const openLink = useOpenLink()
  const { tree } = useNoteTree()
  const linking = useLinking({ kind, key }, document.document)
  const unresolved = useUnresolvedPages()
  // Where the cursor was when this page was last used on this device (never sent to the server).
  const [recalled] = useState(() => recallPosition(loadPositions(browserStorage), { kind, key }))
  const { store } = usePageFocus()
  // Whether the editor that takes the place of the conflict screen takes its focus too.
  const [refocus, setRefocus] = useState(false)
  // Whether the editor had the focus when the conflict screen took its place.
  const lostFocus = useRef(false)
  /** For a button of the conflict screen, before the screen goes. */
  const leavingConflict = () => {
    const inScreen = window.document.activeElement?.closest('.conflict') != null
    // Not after a finger: the on-screen keyboard would cover the page.
    setRefocus(inScreen && store.mayMoveFocus())
  }
  const rememberSelection = useCallback(
    (selection: PageSelection) => {
      const positions = loadPositions(browserStorage)
      savePositions(browserStorage, rememberPosition(positions, { kind, key }, selection))
    },
    [kind, key],
  )
  // That all is well is said only on the page being written in; anything else, on every page.
  const quiet = !writing && status === 'saved'
  return (
    <>
      {document.isError && document.status === 'loading' && (
        <p role="alert">This page could not be loaded. It will be retried when you come back.</p>
      )}
      {document.notMade !== undefined && (
        <p className="note-notice" role="alert">
          The note {document.notMade === '' ? '' : `“${document.notMade}” `}could not be created.
        </p>
      )}
      {/* The part of the page that scrolls: the same one, whatever follows the text. */}
      <div className="page-body" onMouseDown={writeAtEnd}>
        {/* Only once loaded: text typed into an editor that is still loading would be overwritten. */}
        {document.status === 'loading' ? null : document.conflict === undefined ? (
          <PageEditor
            label={label}
            placeholder={placeholder}
            value={document.text}
            mergedValue={document.merged}
            onChange={document.edit}
            weekRule={weekRule}
            initialSelection={placeSelection(recalled, document.text.length)}
            onSelectionChange={rememberSelection}
            focusRequest={focusRequest}
            autoFocus={refocus}
            onOpenLink={openLink}
            noteTree={tree}
            linking={linking}
            newNote={newNote}
            onRemovedWithFocus={() => {
              lostFocus.current = true
            }}
          />
        ) : (
          <ConflictResolver
            key={document.conflict.id}
            takeFocus={() => {
              const take = lostFocus.current
              lostFocus.current = false
              return take
            }}
            chunks={document.conflict.chunks}
            answers={unresolved.get(kind, key)?.answers}
            onAnswer={(answers) => {
              unresolved.answer(kind, key, answers)
            }}
            onResolve={(text) => {
              leavingConflict()
              document.resolve(text)
            }}
            onDiscard={() => {
              leavingConflict()
              document.discard()
            }}
          />
        )}
        {children}
      </div>
      {statusSlot !== null &&
        createPortal(
          <p className="save-status" role="status" data-status={status}>
            <span style={quiet ? { visibility: 'hidden' } : undefined}>{STATUS_TEXT[status]}</span>
          </p>,
          statusSlot,
        )}
    </>
  )
}
