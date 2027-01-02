import { cursorPageDown, cursorPageUp, selectPageDown, selectPageUp } from '@codemirror/commands'
import { EditorSelection } from '@codemirror/state'
import { EditorView, type Command, type KeyBinding } from '@codemirror/view'
import { roomBelow, scrollerAround } from './scroller.ts'

/** What is left of the page before, as CodeMirror has it. */
const OVERLAP = 5

/** `usual`, which goes by the height of the window where the editor itself does not scroll. */
function pageBy(usual: Command, forward: boolean, extend: boolean): Command {
  return (view) => {
    const scroller = scrollerAround(view)
    if (scroller === undefined) return usual(view)
    const { state } = view
    const shown = scroller.clientHeight - roomBelow(scroller)
    const height = Math.max(view.defaultLineHeight, shown - OVERLAP)
    const selection = EditorSelection.create(
      state.selection.ranges.map((range) => {
        if (!extend && !range.empty) return EditorSelection.cursor(forward ? range.to : range.from)
        const { head, assoc, goalColumn } = view.moveVertically(range, forward, height)
        return extend
          ? EditorSelection.range(range.anchor, head, goalColumn)
          : EditorSelection.cursor(head, assoc, undefined, goalColumn)
      }),
      state.selection.mainIndex,
    )
    if (selection.eq(state.selection)) return false
    // The cursor stays at its height on the screen, and the text moves.
    const at = view.coordsAtPos(state.selection.main.head)
    const { top } = scroller.getBoundingClientRect()
    const isInView = at !== null && at.top > top && at.bottom < top + shown
    view.dispatch({
      selection,
      userEvent: 'select',
      scrollIntoView: true,
      effects: isInView
        ? EditorView.scrollIntoView(selection.main.head, { y: 'start', yMargin: at.top - top })
        : [],
    })
    return true
  }
}

const COMMANDS = new Map<Command | undefined, Command>([
  [cursorPageUp, pageBy(cursorPageUp, false, false)],
  [cursorPageDown, pageBy(cursorPageDown, true, false)],
  [selectPageUp, pageBy(selectPageUp, false, true)],
  [selectPageDown, pageBy(selectPageDown, true, true)],
])

/** The binding with its commands for a page up or down going by what shows of the text. */
export function byWhatShows(binding: KeyBinding): KeyBinding {
  const run = COMMANDS.get(binding.run)
  const shift = COMMANDS.get(binding.shift)
  return { ...binding, ...(run && { run }), ...(shift && { shift }) }
}
