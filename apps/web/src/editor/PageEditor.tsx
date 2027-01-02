import { ISO_WEEK, type NoteTree, type WeekRule } from '@agendina/core'
import { autocompletion } from '@codemirror/autocomplete'
import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import {
  Annotation,
  Compartment,
  EditorState,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { EditorView, keymap, placeholder as hint, type KeyBinding } from '@codemirror/view'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { EditorFocusRequest } from '../planner/pageFocus.ts'
import { focusAfterNavigation, rememberFocus } from './focusedEditor.ts'
import { askedWhere, linkMenu, linkMenuExtension, type Linking } from './linkMenu.ts'
import { LinkPicker } from './LinkPicker.tsx'
import { linkOpener, noteTree, type OpenLink } from './openLinks.ts'
import { nestListItems } from './lists.ts'
import { byWhatShows } from './pageKeys.ts'
import { changeThroughout, pageHistory } from './pageHistory.ts'
import { pageText } from './pageText.ts'
import { clearOfEdge, keepPlace } from './scroller.ts'
import { slashSource, type NewNoteHere } from './slashMenu.ts'
import { moveToCell } from './tables.ts'
import { separateChanges } from './textChange.ts'

interface Props {
  /** Accessible name, e.g. the page title. */
  label: string
  /** The hint in an empty page. */
  placeholder?: string | undefined
  value: string
  onChange: (value: string) => void
  /** For the slash menu's week tracker; ISO weeks if not given. */
  weekRule?: WeekRule
  /** The cursor and selection to start with; the start of the text if not given. */
  initialSelection?: { anchor: number; head: number }
  /** Called when the user moves the cursor or edits, while the editor has focus. */
  onSelectionChange?: (selection: { anchor: number; head: number }) => void
  /** Takes keyboard focus when given a new request id that is still pending, then calls `done`. */
  focusRequest?: EditorFocusRequest | undefined
  /** Puts the cursor in the editor when it appears. */
  autoFocus?: boolean
  /** Told as the editor goes away while it has the focus. */
  onRemovedWithFocus?: (() => void) | undefined
  /**
   * A `value` that brings another device's changes into the text typed here: it is applied around
   * the cursor, and undo leaves it in place.
   */
  mergedValue?: string | undefined
  /** Opens a link of the text. Without it from the start, links are drawn but lead nowhere. */
  onOpenLink?: OpenLink | undefined
  /** The notes there are, to tell links to deleted ones; `undefined` while that is not known. */
  noteTree?: NoteTree | undefined
  /** Lets "[[" open a list of pages to link to; whether it is there is fixed from the start. */
  linking?: Linking | undefined
  /** For the slash menu, which has no "New note here" without it. */
  newNote?: NewNoteHere | undefined
}

/** Applies an editor command if it applies here; false lets the key do its usual job. */
function apply(view: EditorView, spec: TransactionSpec | undefined): boolean {
  if (spec === undefined) return false
  view.dispatch(spec, { userEvent: 'input' })
  return true
}

/** Always consumes the key, so focus never leaves the editor by accident. */
function tab(view: EditorView, direction: 1 | -1): boolean {
  apply(view, moveToCell(view.state, direction) ?? nestListItems(view.state, direction))
  return true
}

/** The slash menu in the paper style (a CodeMirror theme, so it wins over the default theme). */
const menuTheme = EditorView.theme({
  '.cm-tooltip.cm-tooltip-autocomplete': {
    background: 'var(--page)',
    border: '1px solid var(--rule)',
    borderRadius: '12px',
    boxShadow: 'var(--shadow)',
    padding: '0.25rem',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font-ui)',
    maxHeight: '18rem',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '1.5rem',
    padding: '0.35rem 0.6rem',
    borderRadius: '6px',
    color: 'var(--ink)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--chip)',
    color: 'var(--ink)',
  },
  '.cm-completionDetail': {
    fontFamily: 'var(--font-mono)',
    fontStyle: 'normal',
    fontSize: '0.8em',
    color: 'var(--soft)',
  },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '600' },
})

const nameOf = (label: string) => EditorView.contentAttributes.of({ 'aria-label': label })

/** Marks changes that came from `value` (not from the user), so they are not reported back. */
const External = Annotation.define<boolean>()

/**
 * The editing surface of a page: CodeMirror 6 on the page's markdown (ADR 0004). The text is the
 * markdown exactly as stored. `data-editor` tells the shortcut handler that editor commands apply.
 */
export function PageEditor({
  label,
  placeholder = 'Write here…',
  value,
  onChange,
  weekRule = ISO_WEEK,
  initialSelection,
  onSelectionChange,
  focusRequest,
  autoFocus = false,
  onRemovedWithFocus,
  mergedValue,
  onOpenLink,
  noteTree: tree,
  linking,
  newNote,
}: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const removed = useEffectEvent(() => {
    if (host.current?.contains(document.activeElement) === true) onRemovedWithFocus?.()
  })
  // A layout effect: its cleanup runs while the editor is still in the document.
  useLayoutEffect(
    () => () => {
      removed()
    },
    [],
  )
  const [named] = useState(() => new Compartment())
  const [knowing] = useState(() => new Compartment())
  const latestOnChange = useRef(onChange)
  const latestWeekRule = useRef(weekRule)
  const latestOnSelectionChange = useRef(onSelectionChange)
  const latestFocusRequest = useRef(focusRequest)
  const latestOnOpenLink = useRef(onOpenLink)
  const latestLinking = useRef(linking)
  const latestNewNote = useRef(newNote)
  const linkListId = useId()
  const [picker, setPicker] = useState<Pick<Parameters<typeof LinkPicker>[0], 'menu' | 'asked'>>({
    menu: undefined,
    asked: undefined,
  })
  const currentView = useCallback(() => view.current, [])
  /** Texts reported through onChange since the parent last caught up with the editor. */
  const reported = useRef(new Set<string>())

  useLayoutEffect(() => {
    latestOnChange.current = onChange
    latestWeekRule.current = weekRule
    latestOnSelectionChange.current = onSelectionChange
    latestFocusRequest.current = focusRequest
    latestOnOpenLink.current = onOpenLink
    latestLinking.current = linking
    latestNewNote.current = newNote
  }, [onChange, weekRule, onSelectionChange, focusRequest, onOpenLink, linking, newNote])

  useEffect(() => {
    if (host.current === null) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        ...(initialSelection === undefined ? {} : { selection: initialSelection }),
        extensions: [
          pageHistory(),
          keymap.of([
            // Tab moves between table cells, nests list items, and elsewhere does nothing but stays
            // in the editor. Esc then Tab still leaves it (CodeMirror checks that before keymaps);
            // with the slash menu open, the first Esc only closes the menu: Esc, Esc, Tab.
            {
              key: 'Tab',
              run: (view) => tab(view, 1),
              shift: (view) => tab(view, -1),
            },
            // ⌘↩ is the app's "toggle to-do" command (see commands/registry.ts), not "insert blank
            // line". Off a Mac, Ctrl+Shift+K moves to the page above: "delete line" keeps ⇧⌘K only.
            ...defaultKeymap.map(byWhatShows).flatMap((b): KeyBinding[] => {
              if (b.key === 'Mod-Enter') return []
              if (b.key !== 'Shift-Mod-k') return [b]
              const { key, ...rest } = b
              return [{ ...rest, mac: key }]
            }),
            ...historyKeymap,
          ]),
          rememberFocus,
          pageText,
          clearOfEdge,
          hint(placeholder),
          autocompletion({
            override: [
              slashSource(
                () => latestWeekRule.current,
                () => latestNewNote.current,
              ),
            ],
            icons: false,
          }),
          menuTheme,
          named.of(nameOf(label)),
          knowing.of(noteTree.of(tree)),
          linkOpener.of(onOpenLink && ((target, how) => latestOnOpenLink.current?.(target, how))),
          EditorView.updateListener.of((update) => {
            const fromUser = update.transactions.some(
              (t) => t.annotation(External) !== true && t.docChanged,
            )
            if (fromUser) {
              const text = update.state.doc.toString()
              reported.current.add(text)
              latestOnChange.current(text)
            }
            if ((update.selectionSet || update.docChanged) && update.view.hasFocus) {
              const { anchor, head } = update.state.selection.main
              latestOnSelectionChange.current?.({ anchor, head })
            }
          }),
          linking === undefined
            ? []
            : [
                linkMenuExtension(linkListId, () => latestLinking.current ?? linking),
                EditorView.updateListener.of(({ view: { state } }) => {
                  const [menu, asked] = [state.field(linkMenu), state.field(askedWhere)]
                  setPicker((before) =>
                    before.menu === menu && before.asked === asked ? before : { menu, asked },
                  )
                }),
              ],
        ],
      }),
    })
    view.current = editor
    if (autoFocus) editor.focus()
    return () => {
      editor.destroy()
      view.current = undefined
    }
    // The editor is created once per page; updates of `value` and `label` are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    view.current?.dispatch({ effects: named.reconfigure(nameOf(label)) })
  }, [label, named])

  useEffect(() => {
    if (view.current?.state.facet(noteTree) === tree) return
    view.current?.dispatch({ effects: knowing.reconfigure(noteTree.of(tree)) })
  }, [tree, knowing])

  // In every version that undo leads to: a link to a note that is not there must not come back.
  const whenNotMade = linking?.whenNotMade
  useEffect(
    () =>
      whenNotMade?.((removals) => {
        // The page has them out already.
        if (view.current) changeThroughout(view.current, removals, [External.of(true)])
      }),
    [whenNotMade],
  )

  // Apply text coming from outside (merges, other devices) as a minimal change. A `value` the
  // editor itself reported is only the parent catching up, possibly with an older text while the
  // user has typed on: applying it would delete the newest keystrokes and move the cursor.
  useEffect(() => {
    const editor = view.current
    if (editor === undefined) return
    const current = editor.state.doc.toString()
    if (value === current) {
      reported.current.clear()
      return
    }
    const merged = value === mergedValue
    if (!merged && reported.current.has(value)) return
    reported.current.clear()
    const changes = editor.state.changes(separateChanges(current, value))
    const annotations = [External.of(true)]
    if (merged) annotations.push(Transaction.addToHistory.of(false))
    keepPlace(editor, changes, () => {
      editor.dispatch({ changes, annotations })
    })
  }, [value, mergedValue])

  // After the editor is created (effects run in order), so a page that just loaded takes focus.
  const focusRequestId = focusRequest?.id
  useEffect(() => {
    if (focusRequestId === undefined || view.current === undefined) return
    // The user may have moved on since this was rendered: focus is then theirs.
    if (latestFocusRequest.current?.pending() !== true) return
    focusAfterNavigation(view.current)
    latestFocusRequest.current.done()
  }, [focusRequestId])

  return (
    <>
      <div ref={host} className="editor" data-editor="" />
      {linking !== undefined && (
        <LinkPicker id={linkListId} {...picker} linking={linking} editor={currentView} />
      )}
    </>
  )
}
