import { focusedEditor } from '../editor/focusedEditor.ts'
import type { PageFocus } from './pageFocus.ts'

/**
 * Puts the focus where the user writes, when where it was before a question is gone: the page
 * editor last used, or else the conflict notice that stands in a page's place.
 */
export function focusWritingPlace(pageFocus: PageFocus): void {
  const editor = focusedEditor()
  if (editor === undefined) {
    document.querySelector<HTMLElement>('.planner-view:not([hidden]) .conflict-notice')?.focus()
  }
  // By touch, a cursor in the page would bring up the on-screen keyboard.
  else if (pageFocus.mayMoveFocus()) editor.focus()
}
