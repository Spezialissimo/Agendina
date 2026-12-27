import type { EditorState, TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** What of a page is typed in: its text, or the title of a note. */
export const WRITTEN_IN = '[data-editor], [data-page-title]'

/** What was typed in last. It holds the account's text, so it is forgotten with the session. */
export const writtenIn: {
  editor: EditorView | undefined
  /** The title that had focus after the editor did. */
  title: HTMLElement | undefined
} = { editor: undefined, title: undefined }

/** Remembers the page editor the user last typed in, for commands run from the palette. */
export const rememberFocus = EditorView.domEventHandlers({
  focus(_event, view) {
    writtenIn.editor = view
    writtenIn.title = undefined
    return false
  },
})

/** Its editors and titles are gone from the screen: what they held is not kept either. */
export function forgetWrittenIn(): void {
  writtenIn.editor = undefined
  writtenIn.title = undefined
}

/** Remembers that the user was last in the title `field`, not in an editor. */
export function rememberTitle(field: HTMLElement): void {
  writtenIn.title = field
}

/** The title that the user was last in, if it is still on screen and no editor was used since. */
export const titleInUse = (): HTMLElement | undefined =>
  writtenIn.title?.isConnected === true ? writtenIn.title : undefined

/** The page editor that has focus, or else the one last used, if it is still on screen. */
export function focusedEditor(): EditorView | undefined {
  const content = document.activeElement?.closest('.cm-content')
  const focused = content instanceof HTMLElement ? EditorView.findFromDOM(content) : null
  return focused ?? (writtenIn.editor?.dom.isConnected === true ? writtenIn.editor : undefined)
}

/** What the user last typed in, if it is still on screen: an editor's text, or a title. */
export const writingField = (): HTMLElement | undefined =>
  titleInUse() ?? focusedEditor()?.contentDOM

/** Whether `element` is itself typed in: the text of an editor, or a title. */
export const isWritingField = (element: HTMLElement): boolean =>
  element.matches('.cm-content, [data-page-title]')

/** Gives `element` keyboard focus, a field with its cursor where it was, without scrolling. */
export function returnFocus(element: HTMLElement): void {
  // Through CodeMirror, which puts its own cursor back. It would also find the editor inside a
  // panel, which is not what had the focus.
  const editor = isWritingField(element) ? EditorView.findFromDOM(element) : null
  if (editor === null) element.focus({ preventScroll: true })
  else editor.focus()
}

/**
 * Runs an editor command on the page editor that has focus, or else on the one last used (e.g.
 * from the command palette, which takes focus away), and gives it focus. Returns whether it applied.
 */
export function applyToFocusedEditor(
  command: (state: EditorState) => TransactionSpec | undefined,
): boolean {
  const view = focusedEditor()
  const spec = view === undefined ? undefined : command(view.state)
  if (view === undefined || spec === undefined) return false
  view.dispatch(spec, { userEvent: 'input' })
  view.focus()
  return true
}

/**
 * Gives `view` keyboard focus because the user navigated to its page (planner/pageFocus.ts), and
 * shows the cursor: CodeMirror focuses without scrolling, and the page around it scrolls.
 */
export function focusAfterNavigation(view: EditorView): void {
  view.focus()
  view.dispatch({
    effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest' }),
  })
}
