import { history, historyField, isolateHistory, redo, undo } from '@codemirror/commands'
import {
  ChangeSet,
  Compartment,
  EditorState,
  type Annotation,
  type EditorSelection,
  type StateCommand,
  type Text,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { separateChanges, type TextChange } from './textChange.ts'

/** The text before or after a step that can be undone or redone. */
interface Version {
  doc: Text
  selection: EditorSelection
}

const steps = new Compartment()

/** Undo and redo, for `changeThroughout`. */
export const pageHistory = () => steps.of(history())

/** The versions that `command` goes through, one by one, from `state` on. */
function versionsBy(command: StateCommand, state: EditorState): Version[] {
  const versions: Version[] = []
  let now = state
  while (
    command({
      state: now,
      dispatch: (tr) => {
        now = tr.state
      },
    })
  ) {
    versions.push(now)
  }
  return versions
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
  const before = versionsBy(undo, now).reverse()
  const versions = [...before, now, ...versionsBy(redo, now)].map((version) => {
    const changes = ChangeSet.of(change(version.doc.toString()), version.doc.length)
    return {
      changes,
      doc: changes.apply(version.doc),
      selection: version.selection.map(changes),
    }
  })
  const [first] = versions
  if (first === undefined || versions.every(({ changes }) => changes.empty)) return

  let again = EditorState.create({
    ...{ doc: first.doc, selection: first.selection },
    extensions: history(),
  })
  let toUndo = 0
  versions.slice(1).forEach(({ doc: next, selection: after }, i) => {
    const step = separateChanges(again.doc.toString(), next.toString())
    if (step.length === 0) return
    again = again.update({
      ...{ changes: step, selection: after },
      annotations: isolateHistory.of('full'),
    }).state
    if (i >= before.length) toUndo += 1
  })
  for (; toUndo > 0; toUndo--) {
    undo({
      state: again,
      dispatch: (tr) => {
        again = tr.state
      },
    })
  }
  const rewritten = again.field(historyField)
  const changes = versions[before.length]?.changes
  if (changes?.empty === false) view.dispatch({ changes, annotations })
  // Afterwards, or the new history would have that change as a step.
  view.dispatch({
    effects: steps.reconfigure([history(), historyField.init(() => rewritten)]),
  })
}
