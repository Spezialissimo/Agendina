import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useScreen } from '../app/AppProviders.tsx'
import { useHiddenParts } from '../app/visiblePart.ts'
import { useNoteModal } from './useNoteModal.ts'

/**
 * A dialog about a note, with the tree (`children`) to choose a place from. Modal; afterwards the
 * focus goes back to where it was.
 */
export function NoteDialog({
  title,
  hint,
  error,
  confirm,
  ready,
  busy,
  onConfirm,
  onClose,
  giveBack,
  children,
}: {
  title: string
  hint: string
  /** What went wrong, if it did. */
  error: string | undefined
  /** The label of the button that goes ahead. */
  confirm: string
  /** Whether it can go ahead. */
  ready: boolean
  /** It is going ahead: the button waits for the outcome, and keeps the focus. */
  busy: boolean
  onConfirm: () => void
  onClose: () => void
  /** Gives the focus back as it closes, if not to where it was. */
  giveBack?: () => void
  children: ReactNode
}) {
  const id = useId()
  const backdrop = useRef<HTMLDivElement>(null)
  const screen = useScreen()
  const hiddenParts = useHiddenParts()
  const cancel = useRef<HTMLButtonElement>(null)
  useNoteModal(backdrop, {
    first: () =>
      backdrop.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
      cancel.current,
    onClose,
    giveBack,
  })

  return createPortal(
    // Keeps the note in use, to go back to.
    <div
      ref={backdrop}
      className="note-dialog-backdrop"
      data-screen={screen}
      style={hiddenParts}
      data-keeps-page-side=""
    >
      <div
        className="popup note-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-hint`}
      >
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-hint`}>{hint}</p>
        {children}
        {error !== undefined && (
          <p className="note-dialog-error" role="alert">
            {error}
          </p>
        )}
        <div className="note-dialog-actions">
          <button type="button" ref={cancel} className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="button primary"
            // Not `disabled`, which would drop the focus.
            aria-disabled={!ready || busy || undefined}
            aria-busy={busy || undefined}
            onClick={() => {
              if (ready && !busy) onConfirm()
            }}
          >
            <span>{confirm}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
