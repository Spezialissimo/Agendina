import {
  linkChoices,
  pageLink,
  ROOT_NOTE,
  type DayKey,
  type LinkChoice,
  type NoteChoice,
  type NoteTree,
  type PageRef,
  type WeekRule,
} from '@agendina/core'
import { isolateHistory } from '@codemirror/commands'
import {
  Facet,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Transaction,
} from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { isComposing } from '../app/composition.ts'
import { cleanTitle } from '../notes/noteTitle.ts'
import { noteTree } from './openLinks.ts'
import type { WrittenLink } from './pageLinks.ts'
import { fullTree } from './tables.ts'
import type { TextChange } from './textChange.ts'

/** What the list needs to know of the page it is on, and what it does there. */
export interface Linking {
  today: DayKey
  weekRule: WeekRule
  locale: string
  /** The note that new ones go in, unless another is chosen. */
  parentKey: string
  /** Makes a note, and returns the link to it, which is then written in place of `typed`. */
  make: (note: { title: string; parentKey: string }, typed: string) => string
  /** A link to a page that was in the list is being written. */
  linked: (page: PageRef, link: WrittenLink) => void
  /**
   * Calls `listener` when a note that this page links to could not be made, with what takes the
   * links to it out of a text, until what this returns is called.
   */
  whenNotMade: (listener: (removals: (text: string) => TextChange[]) => void) => () => void
}

/** What the list works with, as it is now; without it, there is no list. */
export const linkingHere = Facet.define<() => Linking, (() => Linking) | undefined>({
  combine: (values) => values[0],
})

export type LinkRow =
  | { type: 'note'; choice: NoteChoice }
  | { type: 'date'; choice: LinkChoice }
  /** Makes a note, in the usual place or, `asks`, in one that is chosen first. */
  | { type: 'create'; title: string; asks: boolean }

/** A part of the text: "[[" and what was typed after it. */
export interface TypedLink {
  from: number
  to: number
}

export interface LinkMenu extends TypedLink {
  query: string
  tree: NoteTree | undefined
  /** With none, the list does not show and takes no keys. */
  rows: readonly LinkRow[]
  active: number
}

const closeMenu = StateEffect.define()
/** Opens the list at the "[[" that is written here, as typing it does. */
export const openMenu = StateEffect.define<number>()
const goTo = StateEffect.define<number>()
/** The place of the new note is asked for; without a value, that is over. */
const askWhere = StateEffect.define<Asked | undefined>()

/** A question where a new note goes, and where in the text the link to it is to be. */
export interface Asked extends TypedLink {
  title: string
  typed: string
}

/** Where the text is not read as markdown, or is an address. */
const NO_LINKS = new Set([
  ...['FencedCode', 'CodeBlock', 'InlineCode', 'URL', 'LinkReference'],
  ...['HTMLBlock', 'HTMLTag', 'Comment', 'CommentBlock'],
  ...['ProcessingInstruction', 'ProcessingInstructionBlock'],
])

/** Whether a link written at `from` would be one. */
export function canLinkAt(state: EditorState, from: number): boolean {
  const { text, from: start } = state.doc.lineAt(from)
  const before = text.slice(0, from - start)
  // Escaped, or an image.
  if (/(?<!\\)(?:\\\\)*(?:\\|!)$/.test(before)) return false
  for (let node = fullTree(state).resolveInner(from, 1); ;) {
    if (NO_LINKS.has(node.name)) return false
    if (node.parent === null) return true
    node = node.parent
  }
}

/** What is typed from the "[[" at `from` up to the cursor; undefined where that is no such thing. */
function queryAt(state: EditorState, from: number): string | undefined {
  const { main, ranges } = state.selection
  const line = state.doc.lineAt(from)
  if (ranges.length > 1 || !main.empty || main.head < from + 2 || main.head > line.to) {
    return undefined
  }
  const typed = state.sliceDoc(from, main.head)
  if (!typed.startsWith('[[') || typed.includes(']') || !canLinkAt(state, from)) return undefined
  // In a table it begins the next cell.
  if (typed.includes('|') && isInTable(state, from)) return undefined
  return typed.slice(2)
}

function isInTable(state: EditorState, at: number): boolean {
  for (let node = fullTree(state).resolveInner(at, 1); node.parent !== null; node = node.parent) {
    if (node.name === 'Table') return true
  }
  return false
}

/** Where the "[[" is that `tr` has just completed by typing. */
function typedBrackets(tr: Transaction): number | undefined {
  if (!tr.docChanged || !tr.isUserEvent('input.type')) return undefined
  const { head } = tr.newSelection.main
  const line = tr.newDoc.lineAt(head)
  const at = tr.newDoc.sliceString(line.from, head).lastIndexOf('[[')
  if (at === -1) return undefined
  const from = line.from + at
  const written: [from: number, to: number][] = []
  tr.changes.iterChanges((_fromA, _toA, fromB, toB) => written.push([fromB, toB]))
  return written.some(([start, end]) => start <= from + 1 && from + 1 < end) ? from : undefined
}

function rowsFor(query: string, tree: NoteTree | undefined, linking: Linking): LinkRow[] {
  const title = cleanTitle(query).trim()
  if (title === '' && query !== '') return []
  const { notes, dates, isTitle } = linkChoices(title, { ...linking, tree })
  return [
    ...notes.map((choice) => ({ type: 'note' as const, choice })),
    ...dates.map((choice) => ({ type: 'date' as const, choice })),
    // Not before the notes are known: there may be one with this title.
    ...(title === '' || isTitle || tree === undefined
      ? []
      : [false, true].map((asks) => ({ type: 'create' as const, title, asks }))),
  ]
}

/** The same row in another list. */
function isSameRow(a: LinkRow, b: LinkRow): boolean {
  if (a.type === 'create' || b.type === 'create') {
    return a.type === 'create' && b.type === 'create' && a.asks === b.asks
  }
  return a.choice.page.kind === b.choice.page.kind && a.choice.page.key === b.choice.page.key
}

export const linkMenu = StateField.define<LinkMenu | undefined>({
  create: () => undefined,
  update(before, tr) {
    if (tr.effects.some((effect) => effect.is(closeMenu))) return undefined
    const { state } = tr
    const linking = state.facet(linkingHere)
    if (linking === undefined) return undefined
    const opened = tr.effects.find((effect) => effect.is(openMenu))?.value ?? typedBrackets(tr)
    if (opened === undefined && before === undefined) return undefined
    // The cursor was moved away, also if only within what is typed.
    if (!tr.docChanged && before !== undefined && state.selection.main.head !== before.to) {
      return undefined
    }
    const from = opened ?? tr.changes.mapPos(before?.from ?? 0, 1)
    const query = queryAt(state, from)
    if (query === undefined) return undefined
    const tree = state.facet(noteTree)
    const place = { from, to: state.selection.main.head }
    if (opened === undefined && before?.query === query && before.tree === tree) {
      const active = tr.effects.find((effect) => effect.is(goTo))?.value ?? before.active
      if (active === before.active && place.from === before.from && place.to === before.to) {
        return before
      }
      return { ...before, ...place, active }
    }
    const rows = rowsFor(query, tree, linking())
    // The notes changed: what was chosen stays so, wherever it is now.
    const chosen = before?.query === query ? before.rows[before.active] : undefined
    const active = chosen === undefined ? 0 : rows.findIndex((row) => isSameRow(row, chosen))
    return { ...place, query, tree, rows, active: Math.max(active, 0) }
  },
})

export const askedWhere = StateField.define<Asked | undefined>({
  create: () => undefined,
  update(before, tr) {
    const effect = tr.effects.find((each) => each.is(askWhere))
    if (effect !== undefined) return effect.value
    if (before === undefined || !tr.docChanged) return before
    return {
      ...before,
      from: tr.changes.mapPos(before.from, 1),
      to: Math.max(tr.changes.mapPos(before.to, -1), tr.changes.mapPos(before.from, 1)),
    }
  },
})

/** Puts `link` in place of what was typed, as one step to undo, with the cursor after it. */
function writeLink(view: EditorView, { from, to }: TypedLink, link: string): void {
  view.dispatch({
    changes: { from, to, insert: link },
    selection: { anchor: from + link.length },
    annotations: isolateHistory.of('full'),
    effects: [closeMenu.of(null), askWhere.of(undefined)],
    scrollIntoView: true,
    userEvent: 'input.complete',
  })
}

/** Does what a row of the list says. */
export function chooseRow(view: EditorView, index: number): void {
  const menu = view.state.field(linkMenu, false)
  const linking = view.state.facet(linkingHere)?.()
  const row = menu?.rows[index]
  if (menu === undefined || linking === undefined || row === undefined) return
  const typed = view.state.sliceDoc(menu.from, menu.to)
  if (row.type !== 'create') {
    const { words, page } = row.choice
    const link = pageLink(words, page)
    linking.linked(page, { link, typed })
    writeLink(view, menu, link)
  } else if (row.asks) {
    const { from, to } = menu
    const asked = { from, to, typed, title: row.title }
    view.dispatch({ effects: [closeMenu.of(null), askWhere.of(asked)] })
  } else {
    writeLink(view, menu, linking.make({ title: row.title, parentKey: linking.parentKey }, typed))
  }
}

export function chooseParent(view: EditorView, parentKey: string): void {
  const asked = view.state.field(askedWhere, false)
  const linking = view.state.facet(linkingHere)?.()
  if (asked === undefined || linking === undefined) return
  const { from, to, title, typed } = asked
  const link = linking.make({ title, parentKey }, typed)
  // Another device may have changed what was typed: that is not for the link to replace.
  writeLink(view, view.state.sliceDoc(from, to) === typed ? asked : { from: to, to }, link)
}

export function stopAsking(view: EditorView): void {
  view.dispatch({ effects: askWhere.of(undefined) })
}

export function pointAt(view: EditorView, index: number): void {
  view.dispatch({ effects: goTo.of(index) })
}

/** The keys of the list. While an input method is at work they are its own. */
function onKey(event: KeyboardEvent, view: EditorView): boolean {
  const menu = view.state.field(linkMenu)
  if (menu === undefined || menu.rows.length === 0) return false
  if (view.composing || isComposing(event)) return false
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false
  const { rows, active } = menu
  if (event.key === 'ArrowDown') pointAt(view, (active + 1) % rows.length)
  else if (event.key === 'ArrowUp') pointAt(view, (active + rows.length - 1) % rows.length)
  else if (event.key === 'Enter') chooseRow(view, active)
  else if (event.key === 'Escape') view.dispatch({ effects: closeMenu.of(null) })
  else return false
  event.preventDefault()
  return true
}

const BRACKETS = Decoration.mark({ class: 'cm-link-brackets' })

/** The ids that the text and the list know each other by. */
export const optionId = (id: string, index: number) => `${id}-${String(index)}`

/** The list of pages to link to that "[[" opens: its state and its keys. `id` is the list's. */
export const linkMenuExtension = (id: string, linking: () => Linking) => [
  linkMenu,
  askedWhere,
  linkingHere.of(linking),
  Prec.highest(EditorView.domEventHandlers({ keydown: onKey })),
  EditorView.domEventHandlers({
    blur(_event, view) {
      // Not when only the window is left.
      if (view.root.activeElement === view.contentDOM) return
      if (view.state.field(linkMenu) !== undefined) {
        view.dispatch({ effects: closeMenu.of(null) })
      }
    },
  }),
  EditorView.contentAttributes.compute([linkMenu], (state): Record<string, string> => {
    const menu = state.field(linkMenu)
    if (menu === undefined || menu.rows.length === 0) return {}
    return {
      'aria-autocomplete': 'list',
      'aria-haspopup': 'listbox',
      'aria-controls': id,
      'aria-activedescendant': optionId(id, menu.active),
    }
  }),
  EditorView.decorations.compute([linkMenu], (state) => {
    const menu = state.field(linkMenu)
    if (menu === undefined || menu.rows.length === 0) return Decoration.none
    return Decoration.set(BRACKETS.range(menu.from, menu.from + 2))
  }),
]

export const usualPlace = ({ kind, key }: PageRef): string => (kind === 'note' ? key : ROOT_NOTE)
