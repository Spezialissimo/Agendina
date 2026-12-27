import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useOnNavigation } from '../app/AppProviders.tsx'
import { useModal } from '../app/useModal.ts'
import { usePageFocus } from '../planner/pageFocus.ts'
import { giveFocusBack } from '../planner/writingPlace.ts'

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
  children: ReactNode
}) {
  const id = useId()
  const backdrop = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const { store } = usePageFocus()
  useModal(backdrop, {
    first: () =>
      backdrop.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
      cancel.current,
    onEscape: onClose,
    giveBack: (before) => {
      giveFocusBack(before, store)
    },
  })
  // With Back or Forward: the dialog is about what was on show.
  const onNavigation = useOnNavigation()
  const close = useEffectEvent(onClose)
  useEffect(
    () =>
      onNavigation(() => {
        close()
      }),
    [onNavigation],
  )

  return createPortal(
    // Keeps the note in use, to go back to.
    <div ref={backdrop} className="note-dialog-backdrop" data-keeps-page-side="">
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
