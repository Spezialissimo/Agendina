import { isolateHistory, redo, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeThroughout, pageHistory } from './pageHistory.ts'

const LINK = '[t](/note/k)'

describe('a change made in every version that undo and redo lead to', () => {
  let view: EditorView

  beforeEach(() => {
    view = new EditorView({
      doc: 'top\n\nbottom',
      extensions: pageHistory(),
      parent: document.body,
    })
  })
  afterEach(() => {
    view.destroy()
  })

  const write = (insert: string, from: number, to = from) => {
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.type',
    })
  }
  const select = (anchor: number, head = anchor) => {
    view.dispatch({ selection: { anchor, head }, userEvent: 'select' })
  }
  const takeOut = () => {
    changeThroughout(
      view,
      (text) => {
        const from = text.indexOf(LINK)
        return from === -1 ? [] : [{ from, to: from + LINK.length, insert: '[[t' }]
      },
      [],
    )
  }
  /** The text with "|" where the cursor is, or around what is selected. */
  const shown = () => {
    const { from, to, empty } = view.state.selection.main
    const text = view.state.doc.toString()
    return `${text.slice(0, from)}|${text.slice(from, to)}${empty ? '' : '|'}${text.slice(to)}`
  }

  // The places are those where undo and redo leave it by themselves, with `takeOut` left out.
  it('leaves the cursor of each undo and redo where it would have been', () => {
    write(' [[t', 3)
    write(LINK, 4, 7)
    select(view.state.doc.length)
    write(' two', view.state.doc.length)
    select(0)

    takeOut()

    expect(shown()).toBe('|top [[t\n\nbottom two')
    undo(view)
    expect(shown()).toBe('top [[t\n\nbottom|')
    undo(view)
    expect(shown()).toBe('|top\n\nbottom')
    redo(view)
    expect(shown()).toBe('|top [[t\n\nbottom')
    redo(view)
    expect(shown()).toBe('top [[t\n\nbottom two|')
  })

  it('knows which of two spaces was typed', () => {
    write(LINK, 0)
    const at = LINK.length
    write(' ', at)
    select(at)
    write(' ', at)

    takeOut()

    undo(view)
    redo(view)
    undo(view)
    expect(shown()).toBe('[[t| top\n\nbottom')
  })

  it('leaves what was selected so too, also for a step undone before', () => {
    write(LINK, 0)
    select(LINK.length + 5, LINK.length + 11)
    write('end', LINK.length + 5, LINK.length + 11)
    write('!', 0)
    undo(view)

    takeOut()

    expect(shown()).toBe('[[ttop\n\nend|')
    redo(view)
    expect(shown()).toBe('![[ttop\n\nend|')
    undo(view)
    undo(view)
    expect(shown()).toBe('[[ttop\n\n|bottom|')
  })
})
