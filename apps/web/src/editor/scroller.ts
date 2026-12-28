import type { ChangeSet } from '@codemirror/state'
import { completionStatus } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'

/** The element that scrolls the text, if that is one around the editor, not the editor's own. */
export function scrollerAround(view: EditorView): HTMLElement | undefined {
  if (view.scrollDOM.scrollHeight > view.scrollDOM.clientHeight + 2) return undefined
  for (let at = view.dom.parentElement; at !== null; at = at.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(at).overflowY)
    if (scrolls && at.scrollHeight > at.clientHeight) return at
  }
  return undefined
}

/** The room that `scroller` leaves under what it scrolls. */
export const roomBelow = (scroller: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0

/** The line being typed keeps clear of the edge of the scroller around, as the last one does. */
export const clearOfEdge = EditorView.scrollMargins.of((view) => {
  // CodeMirror would hide the open list of a line within the margin, the last one of a long page.
  if (completionStatus(view.state) === 'active') return null
  const scroller = scrollerAround(view)
  return scroller === undefined ? null : { bottom: roomBelow(scroller) }
})

/**
 * Shows the cursor of `view`, whose page may reach below the edge of `outer`, which scrolls too.
 * The text scrolls first, so that the header of the page goes out of view only if it must.
 */
export function showCursorIn(view: EditorView, outer: HTMLElement): void {
  const { head } = view.state.selection.main
  const at = view.coordsAtPos(head)
  const scroller = scrollerAround(view)
  if (at !== null && scroller !== undefined) {
    const bottom = Math.min(
      scroller.getBoundingClientRect().bottom,
      outer.getBoundingClientRect().bottom,
    )
    scroller.scrollTop += Math.max(0, at.bottom + roomBelow(scroller) - bottom)
  }
  view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'nearest', yMargin: 0 }) })
}

/**
 * Makes `change`, which another device made, with the line at the top of what shows left where it
 * is. CodeMirror sees to that in a scroller of its own, but in one around it only with the focus.
 */
export function keepPlace(view: EditorView, changes: ChangeSet, change: () => void): void {
  const scroller = view.hasFocus ? undefined : scrollerAround(view)
  if (scroller === undefined || scroller.scrollTop === 0) {
    change()
    return
  }
  const line = view.lineBlockAtHeight(scroller.getBoundingClientRect().top - view.documentTop)
  change()
  const { top } = view.lineBlockAt(changes.mapPos(line.from, -1))
  scroller.scrollTop += (top - line.top) * view.scaleY
}
