import { EditorView } from '@codemirror/view'
import { useInsertionEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { focusedEditor } from '../editor/focusedEditor.ts'
import type { PageFocus } from './pageFocus.ts'

/**
 * Gives focus back when the planner comes into view again after `hidden`. Where it is in the
 * planner is noted as that is hidden. A command run from a pop-up over it (the command palette)
 * calls `remember` first, which then notes the page editor last used. Put `viewRef` on the hidden
 * element.
 */
export function useReturnFocus(hidden: boolean, pageFocus: PageFocus) {
  const viewRef = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLElement | undefined>(undefined)
  const wasHidden = useRef(false)

  // However the planner comes to be hidden, e.g. by the browser's Forward button. An insertion
  // effect, as it runs before what takes the planner's place grabs the focus.
  useInsertionEffect(() => {
    const active = document.activeElement
    if (hidden && active instanceof HTMLElement && viewRef.current?.contains(active) === true) {
      target.current = active
    }
  }, [hidden])

  useLayoutEffect(() => {
    if (hidden) {
      wasHidden.current = true
      return
    }
    const element = target.current
    target.current = undefined
    const back = wasHidden.current
    wasHidden.current = false
    if (element?.isConnected !== true) {
      // Nothing to go back to (e.g. the layout editor was in between): not left on the body.
      if (back && document.activeElement === document.body) {
        viewRef.current?.querySelector<HTMLElement>('button[aria-label="Settings"]')?.focus()
      }
      return
    }
    // Through CodeMirror, which puts its own cursor back where it was.
    const editor = EditorView.findFromDOM(element)
    if (editor === null) element.focus({ preventScroll: true })
    // By touch, a cursor in the page would bring up the on-screen keyboard.
    else if (pageFocus.mayMoveFocus()) editor.focus()
  }, [hidden, pageFocus])

  return useMemo(
    () => ({
      viewRef,
      remember: () => {
        const active = document.activeElement
        if (!(active instanceof HTMLElement) || active === document.body) return
        target.current = viewRef.current?.contains(active) ? active : focusedEditor()?.contentDOM
      },
      forget: () => {
        target.current = undefined
      },
    }),
    [],
  )
}
