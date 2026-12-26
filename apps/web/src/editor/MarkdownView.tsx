import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { type Difference, differences, marksWithin } from './differences.ts'
import { pageText } from './pageText.ts'
import { minimalChange } from './textChange.ts'

const NO_MARKS: readonly Difference[] = []

/** As the editor holds text: every line ending is one character. */
const lines = (text: string) => text.replace(/\r\n?/g, '\n')

/**
 * Markdown drawn as a page draws it, to be read only: no syntax ever shows, nothing in it can be
 * changed or takes focus, and its text can be selected. `marks` are ranges of `text` that are
 * drawn as differing.
 */
export function MarkdownView({
  text,
  marks = NO_MARKS,
}: {
  text: string
  marks?: readonly Difference[]
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const [marked] = useState(() => new Compartment())

  useEffect(() => {
    if (host.current === null) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        extensions: [
          pageText,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          // Not a text box to a screen reader: there is nothing to type.
          EditorView.contentAttributes.of({ role: 'group' }),
          marked.of([]),
        ],
      }),
    })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = undefined
    }
  }, [marked])

  // The text and its marks change together: a mark is a position in this text.
  useEffect(() => {
    const editor = view.current
    if (editor === undefined) return
    const changes = minimalChange(editor.state.doc.toString(), lines(text))
    const next = marksWithin(text, marks)
    const same = JSON.stringify(next) === JSON.stringify(editor.state.facet(differences))
    if (changes === undefined && same) return
    editor.dispatch({
      ...(changes === undefined ? {} : { changes }),
      effects: marked.reconfigure(differences.of(next)),
    })
  }, [text, marks, marked])

  return <div ref={host} className="editor markdown-view" />
}
