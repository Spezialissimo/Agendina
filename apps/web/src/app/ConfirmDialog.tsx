import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { usePageFocus } from '../planner/pageFocus.ts'
import { focusWritingPlace } from '../planner/writingPlace.ts'

interface Props {
  title: string
  text: string
  /** The label of the button that goes ahead. */
  confirm: string
  /** The label of the button that does not: it has the focus, and Escape presses it. */
  cancel: string
  onConfirm: () => void
  onCancel: () => void
}

/**
 * A question before something that cannot be undone. Modal: the keyboard stays in it, the page
 * behind cannot be used, and the focus goes back where it was afterwards.
 */
export function ConfirmDialog({ title, text, confirm, cancel, onConfirm, onCancel }: Props) {
  const titleId = useId()
  const textId = useId()
  const backdrop = useRef<HTMLDivElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const pageFocus = usePageFocus().store
  const stayed = useRef(false)
  const stay = () => {
    stayed.current = true
    onCancel()
  }

  useLayoutEffect(() => {
    const before = document.activeElement
    const behind = [...document.body.children].filter(
      (element) => element !== backdrop.current && !element.hasAttribute('inert'),
    )
    for (const element of behind) element.setAttribute('inert', '')
    cancelButton.current?.focus()
    return () => {
      // First: nothing inert takes the focus.
      for (const element of behind) element.removeAttribute('inert')
      if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
        before.focus({ preventScroll: true })
      } else if (stayed.current) {
        focusWritingPlace(pageFocus)
      }
    }
  }, [pageFocus])

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      stay()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const buttons = [...(backdrop.current?.querySelectorAll('button') ?? [])]
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const step = event.shiftKey ? -1 : 1
      buttons[(at + step + buttons.length) % buttons.length]?.focus()
    }
  })

  // On the document, before anything behind: the keys are the question's wherever the focus is.
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onKeyDown(event)
    }
    document.addEventListener('keydown', listener, true)
    return () => {
      document.removeEventListener('keydown', listener, true)
    }
  }, [])

  return createPortal(
    <div
      ref={backdrop}
      className="confirm-backdrop"
      // A press beside the dialog, or on its text, leaves the keyboard where it is.
      onMouseDown={(event) => {
        if ((event.target as Element).closest('button') === null) event.preventDefault()
      }}
    >
      <div
        className="popup confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <h2 id={titleId}>{title}</h2>
        <p id={textId}>{text}</p>
        <div className="confirm-actions">
          <button type="button" className="button quiet confirm-go" onClick={onConfirm}>
            {confirm}
          </button>
          <button type="button" ref={cancelButton} className="button primary" onClick={stay}>
            {cancel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
