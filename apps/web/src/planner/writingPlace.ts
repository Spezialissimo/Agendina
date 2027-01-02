import { isWritingField, returnFocus, writingField } from '../editor/focusedEditor.ts'
import type { PageFocus } from './pageFocus.ts'

/**
 * Puts the focus where the user writes, when where it was before a question is gone: the page
 * editor or title last used, or else the conflict notice that stands in a page's place.
 */
export function focusWritingPlace(pageFocus: PageFocus): void {
  const field = writingField()
  if (field === undefined) {
    document.querySelector<HTMLElement>('.planner-view:not([hidden]) .conflict-notice')?.focus()
  }
  // By touch, a cursor in the page would bring up the on-screen keyboard.
  else if (pageFocus.mayMoveFocus()) returnFocus(field)
}

/** Gives the focus to the page around a field instead of the field: no on-screen keyboard. */
export function focusPanel(panel: HTMLElement, pageFocus: PageFocus): void {
  const { side } = pageFocus
  panel.focus({ preventScroll: true })
  // The user has not left the page they were writing in.
  pageFocus.side = side
}

/**
 * Gives the focus back to `before`, where it was when something over the pages took it, or, when
 * that is gone, to the page in use, if any was used.
 */
export function giveFocusBack(before: Element | null, pageFocus: PageFocus): void {
  const there =
    before instanceof HTMLElement && before !== document.body && before.isConnected
      ? before
      : undefined
  const id = pageFocus.panelInUse()
  const panel =
    there?.closest<HTMLElement>('[data-panel]') ??
    [...document.querySelectorAll<HTMLElement>('[data-panel]')].find(
      (each) => each.dataset.panel === id,
    )
  const used = writingField()
  const field = there ?? (used !== undefined && panel?.contains(used) === true ? used : panel)
  if (field === undefined) return
  if (!isWritingField(field) || pageFocus.mayMoveFocus()) returnFocus(field)
  else if (panel !== undefined) focusPanel(panel, pageFocus)
}
