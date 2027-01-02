import { history, historyField, redo, undo } from '@codemirror/commands'
import {
  ChangeSet,
  Compartment,
  EditorState,
  type Annotation,
  type StateCommand,
  type Text,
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

type Change = (text: string) => TextChange[]

/**
 * Makes `change` in the text and in every version of it that undo and redo lead to, as if it had
 * been so from the start: it is no step itself, and a step that it leaves without effect is gone.
 *
 * This relies on how CodeMirror keeps its steps. Should the new ones not fit the text, there are
 * none, rather than some that damage it: returns false then.
 */
export function changeThroughout(
  view: EditorView,
  change: Change,
  annotations: Annotation<unknown>[],
): boolean {
  const { doc, selection } = view.state
  const kept = view.state.field(historyField)
  const changes = ChangeSet.of(change(doc.toString()), doc.length)
  const changed = changes.apply(doc)
  // Without the rest of the editor, which would read each version as markdown.
  const withSteps = (text: Text, of: unknown) =>
    EditorState.create({
      ...{ doc: text, ...(text === doc && { selection }) },
      extensions: [history(), historyField.init(() => of)],
    })

  let rewritten: unknown
  try {
    const again = withChange(withSteps(doc, kept), change)
    if (again === undefined) return true
    const steps = again.field(historyField)
    if (again.doc.eq(changed) && isWhole(withSteps(changed, steps), change)) rewritten = steps
  } catch {
    // It fits no text, or not this one.
  }
  if (!changes.empty) view.dispatch({ changes, annotations })
  // Afterwards, or the new history would have that change as a step.
  const none = EditorState.create({ extensions: history() }).field(historyField)
  view.dispatch({
    effects: steps.reconfigure([history(), historyField.init(() => rewritten ?? none)]),
  })
  return rewritten !== undefined
}

/** Whether all steps can be undone and redone, and nothing is left to `change` on the way. */
function isWhole(state: EditorState, change: Change): boolean {
  const first = stepsBy(undo, state).at(-1)?.state ?? state
  return [first, ...stepsBy(redo, first).map((step) => step.state)].every(
    ({ doc }) => change(doc.toString()).length === 0,
  )
}

/** `now` with its history as `changeThroughout` makes it; undefined where nothing changes. */
function withChange(now: EditorState, change: Change): EditorState | undefined {
  // A letter typed and taken back at once is a step without a change, which redo does not have.
  const undone = stepsBy(undo, now)
    .filter(({ docChanged }) => docChanged)
    .map(({ state }) => state)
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
  if (start === undefined || versions.every(({ changes }) => changes.empty)) return undefined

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
  return again
}
