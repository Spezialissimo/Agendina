import { history, historyField, redo, undo } from '@codemirror/commands'
import {
  ChangeSet,
  Compartment,
  EditorState,
  type Annotation,
  type StateCommand,
  type Transaction,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { separateChanges, type TextChange } from './textChange.ts'

const steps = new Compartment()

/** Undo and redo, for `changeThroughout`. */
export const pageHistory = () => steps.of(history())

/** The steps that `command` takes, one by one, from `state` on. */
function stepsBy(command: StateCommand, state: EditorState): Transaction[] {
  const taken: Transaction[] = []
  const dispatch = (tr: Transaction) => {
    taken.push(tr)
  }
  while (command({ state: taken.at(-1)?.state ?? state, dispatch }));
  return taken
}

/**
 * Makes `change` in the text and in every version of it that undo and redo lead to, as if it had
 * been so from the start: it is no step itself, and a step that it leaves without effect is gone.
 */
export function changeThroughout(
  view: EditorView,
  change: (text: string) => TextChange[],
  annotations: Annotation<unknown>[],
): void {
  const { doc, selection } = view.state
  const kept = view.state.field(historyField)
  // Without the rest of the editor, which would read each version as markdown.
  const now = EditorState.create({
    ...{ doc, selection },
    extensions: [history(), historyField.init(() => kept)],
  })
  const undone = stepsBy(undo, now).map(({ state }) => state)
  const first = undone.at(-1) ?? now
  const redone = stepsBy(redo, first)
  // Undo and redo can leave the cursor in two places in the same text, as after a click.
  const versions = [first, ...redone.map(({ state }) => state)].map((byRedo, i) => {
    const byUndo = undone[undone.length - 1 - i] ?? byRedo
    const changes = ChangeSet.of(change(byRedo.doc.toString()), byRedo.doc.length)
    return {
      changes,
      doc: changes.apply(byRedo.doc),
      afterUndo: byUndo.selection.map(changes),
      afterRedo: byRedo.selection.map(changes),
    }
  })
  const [start] = versions
  if (start === undefined || versions.every(({ changes }) => changes.empty)) return

  let again = EditorState.create({
    ...{ doc: start.doc, selection: start.afterUndo },
    extensions: history(),
  })
  let toUndo = 0
  redone.forEach((step, i) => {
    const [from, to] = [versions[i], versions[i + 1]]
    if (from === undefined || to === undefined) return
    if (!from.doc.eq(to.doc)) {
      const same = step.changes.map(from.changes)
      const changes = same.apply(from.doc).eq(to.doc)
        ? same
        : // It changed the very text that `change` replaces.
          separateChanges(from.doc.toString(), to.doc.toString())
      again = again.update({ changes, selection: to.afterRedo }).state
      if (i >= undone.length) toUndo += 1
    }
    // Keeps the next step apart, and is where that began, also after a step that is gone.
    again = again.update({ selection: to.afterUndo }).state
  })
  for (const { state } of stepsBy(undo, again).slice(0, toUndo)) again = state
  const rewritten = again.field(historyField)
  const changes = versions[undone.length]?.changes
  if (changes?.empty === false) view.dispatch({ changes, annotations })
  // Afterwards, or the new history would have that change as a step.
  view.dispatch({
    effects: steps.reconfigure([history(), historyField.init(() => rewritten)]),
  })
}
