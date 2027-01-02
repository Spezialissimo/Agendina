import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { NoteTree } from '@agendina/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  addresses,
  type Difference,
  differences,
  editorPosition,
  marksWithin,
} from './differences.ts'
import { linkOpener, noteTree, type OpenLink } from './openLinks.ts'
import { pageText } from './pageText.ts'
import { type Part, shownPart, stateNames } from './shownPart.ts'
import { minimalChange } from './textChange.ts'

const NO_MARKS: readonly Difference[] = []

/** As the editor holds text: every line ending is one character. */
const lines = (text: string) => text.replace(/\r\n?/g, '\n')

function partWithin(text: string, part: Part | undefined): Part | undefined {
  if (part === undefined) return undefined
  const range = ({ from, to }: Difference) => ({
    from: editorPosition(text, from),
    to: editorPosition(text, to),
  })
  return {
    ...range(part),
    ...(part.open === undefined ? {} : { open: part.open.map(range) }),
  }
}

/**
 * Markdown drawn as a page draws it, to be read only: no syntax ever shows, nothing in it can be
 * changed or takes focus, and its text can be selected. `marks` are ranges of `text` that are
 * drawn as differing; the links whose address is in `urls` have it written after them. With `part`, only its lines show, read as they are in the whole text.
 * `stated` names checkboxes by their state, for where the view is read out as one text. Links lead
 * nowhere unless `onOpenLink` is there from the start; `noteTree` tells those to deleted notes.
 */
export function MarkdownView({
  text,
  marks = NO_MARKS,
  addresses: urls = NO_MARKS,
  part,
  stated = false,
  onOpenLink,
  noteTree: tree,
}: {
  text: string
  marks?: readonly Difference[]
  addresses?: readonly Difference[]
  part?: Part
  stated?: boolean
  onOpenLink?: OpenLink
  noteTree?: NoteTree | undefined
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const [marked] = useState(() => new Compartment())
  const [opens] = useState(onOpenLink !== undefined)
  const latestOnOpenLink = useRef(onOpenLink)
  useLayoutEffect(() => {
    latestOnOpenLink.current = onOpenLink
  }, [onOpenLink])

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
          linkOpener.of(
            opens ? (target, how) => latestOnOpenLink.current?.(target, how) : undefined,
          ),
        ],
      }),
    })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = undefined
    }
  }, [marked, opens])

  // The text, its marks and its part change together: they are positions in this text.
  useEffect(() => {
    const editor = view.current
    if (editor === undefined) return
    const changes = minimalChange(editor.state.doc.toString(), lines(text))
    const next = marksWithin(text, marks)
    const written = marksWithin(text, urls)
    const shown = partWithin(text, part)
    const { state } = editor
    const same =
      JSON.stringify([next, written, shown, stated]) ===
      JSON.stringify([
        state.facet(differences),
        state.facet(addresses),
        state.facet(shownPart),
        state.facet(stateNames),
      ])
    if (changes === undefined && same && state.facet(noteTree) === tree) return
    editor.dispatch({
      ...(changes === undefined ? {} : { changes }),
      effects: marked.reconfigure([
        differences.of(next),
        addresses.of(written),
        shownPart.of(shown),
        stateNames.of(stated),
        noteTree.of(tree),
      ]),
    })
  }, [text, marks, urls, part, stated, tree, marked])

  return <div ref={host} className="editor markdown-view" />
}
