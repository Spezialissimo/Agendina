import { syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  type EditorState,
  Prec,
  type Range,
  StateEffect,
  StateField,
} from '@codemirror/state'
import {
  type Command,
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  WidgetType,
} from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { findCheckboxes, isChecked, rowCheckboxes, toggleCheckbox } from './checkboxes.ts'
import {
  addresses,
  differences,
  differingBlanks,
  shownDifferences,
  type Difference,
} from './differences.ts'
import { hiddenLines, region, type Rows, shownPart, shownRows, stateNames } from './shownPart.ts'
import { fullTree, splitCells } from './tables.ts'

/**
 * What live preview does to the markdown, as plain data (so it can be tested without a browser):
 * hide syntax, replace it with a widget, style a line, or style a range of text.
 */
export type PreviewItem =
  | { kind: 'hide'; from: number; to: number }
  | { kind: 'bullet'; from: number; to: number }
  | { kind: 'rule'; from: number; to: number }
  | { kind: 'line'; from: number; className: string }
  | { kind: 'mark'; from: number; to: number; className: string }
  | { kind: 'checkbox'; from: number; to: number; checked: boolean; label: string }
  | { kind: 'table'; from: number; to: number }
  | { kind: 'address'; from: number; to: number; url: string }

const INLINE: Record<string, { className: string; mark: string }> = {
  StrongEmphasis: { className: 'cm-strong', mark: 'EmphasisMark' },
  Emphasis: { className: 'cm-em', mark: 'EmphasisMark' },
  Strikethrough: { className: 'cm-strike', mark: 'StrikethroughMark' },
  InlineCode: { className: 'cm-code', mark: 'CodeMark' },
}

/**
 * Live preview of a page (ADR 0004): headings, emphasis, links, bullets, quotes and rules are
 * rendered; on every line holding a cursor (in a focused editor) the syntax stays visible so it
 * can be edited. To-dos and checkbox cells become checkboxes (raw only while the cursor is inside
 * their brackets; a to-do's `- ` shows only while the cursor touches it). Tables are grids, and
 * aligned text while the cursor is in them.
 */
export function livePreview(state: EditorState, { focused = true } = {}): PreviewItem[] {
  const tree = fullTree(state)
  const activeLines = new Set<number>()
  // An editor that is not focused still has a cursor position; only show syntax while typing.
  for (const range of focused ? state.selection.ranges : []) {
    for (
      let line = state.doc.lineAt(range.from).number;
      line <= state.doc.lineAt(range.to).number;
      line++
    ) {
      activeLines.add(line)
    }
  }
  const raw = (pos: number) => activeLines.has(state.doc.lineAt(pos).number)
  const items: PreviewItem[] = []
  /** Tables shown as grids: their checkboxes are drawn by the grid. */
  const grids: { from: number; to: number }[] = []
  /**
   * Hides a syntax mark, plus the space after it when there is one (`## `, `> `). Marks on a
   * cursor line stay raw, unless `evenWithCursor`.
   */
  const hide = (node: SyntaxNode, withSpace = false, evenWithCursor = false) => {
    if (!evenWithCursor && raw(node.from)) return
    const to =
      withSpace && state.doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to
    items.push({ kind: 'hide', from: node.from, to })
  }

  tree.iterate({
    enter(ref) {
      const node = ref.node
      const heading = /^ATXHeading([1-6])$/.exec(node.name)
      if (heading !== null) {
        items.push({
          kind: 'line',
          from: state.doc.lineAt(node.from).from,
          className: `cm-h${heading[1] ?? '1'}`,
        })
        const mark = node.getChild('HeaderMark')
        if (mark !== null) hide(mark, true)
        return
      }
      const inline = INLINE[node.name]
      if (inline !== undefined) {
        items.push({ kind: 'mark', from: node.from, to: node.to, className: inline.className })
        for (const mark of node.getChildren(inline.mark)) hide(mark)
        return
      }
      switch (node.name) {
        case 'Table': {
          const editing =
            focused && state.selection.ranges.some((r) => r.to >= node.from && r.from <= node.to)
          if (!editing) {
            items.push({ kind: 'table', from: node.from, to: node.to })
            grids.push({ from: node.from, to: node.to })
          } else {
            // While editing, the table is aligned text: a monospace font keeps the columns straight.
            const first = state.doc.lineAt(node.from).number
            for (let line = first; line <= state.doc.lineAt(node.to).number; line++) {
              items.push({
                kind: 'line',
                from: state.doc.line(line).from,
                className: 'cm-table-line',
              })
            }
          }
          return false
        }
        case 'Link': {
          const marks = node.getChildren('LinkMark')
          const [open, close] = [marks[0], marks[1]]
          const url = node.getChild('URL')
          if (open === undefined || close === undefined || url === null) return
          if (state.facet(addresses).some((a) => a.from === url.from)) {
            const written = state.doc.sliceString(url.from, url.to)
            items.push({ kind: 'address', from: node.to, to: node.to, url: written })
          }
          items.push({ kind: 'mark', from: open.to, to: close.from, className: 'cm-link' })
          if (!raw(node.from)) {
            items.push({ kind: 'hide', from: open.from, to: open.to })
            items.push({ kind: 'hide', from: close.from, to: node.to })
          }
          // Children are still visited: link text can contain formatting.
          return
        }
        case 'ListItem': {
          const mark = node.getChild('ListMark')
          const task = node.getChild('Task')
          if (mark === null) return
          if (task !== null) {
            const marker = task.getChild('TaskMarker')
            // A bullet is hidden even on the cursor line (the checkbox says it is a to-do); shown
            // only while a cursor or selection is between the start of the line and the checkbox's
            // `]`. The number of an ordered to-do stays raw on the cursor line like any other mark.
            if (node.parent?.name !== 'BulletList') hide(mark, true)
            else {
              const touched =
                focused &&
                marker !== null &&
                state.selection.ranges.some(
                  (r) => r.to >= state.doc.lineAt(mark.from).from && r.from < marker.to,
                )
              if (!touched) hide(mark, true, true)
            }
            if (marker !== null && isChecked(state.doc.sliceString(marker.from, marker.to))) {
              items.push({
                kind: 'line',
                from: state.doc.lineAt(node.from).from,
                className: 'cm-task-done',
              })
            }
          } else if (node.parent?.name === 'BulletList' && !raw(mark.from)) {
            items.push({ kind: 'bullet', from: mark.from, to: mark.to })
          }
          return
        }
        case 'Blockquote': {
          for (
            let line = state.doc.lineAt(node.from).number;
            line <= state.doc.lineAt(node.to).number;
            line++
          ) {
            items.push({ kind: 'line', from: state.doc.line(line).from, className: 'cm-quote' })
          }
          return
        }
        case 'QuoteMark':
          hide(node, true)
          return
        case 'HorizontalRule':
          if (!raw(node.from)) items.push({ kind: 'rule', from: node.from, to: node.to })
          return
        default:
          return
      }
    },
  })
  for (const box of findCheckboxes(state)) {
    if (grids.some((grid) => box.from >= grid.from && box.to <= grid.to)) continue
    const editing =
      focused && state.selection.ranges.some((r) => r.from > box.from && r.to < box.to)
    if (!editing)
      items.push({
        kind: 'checkbox',
        from: box.from,
        to: box.to,
        checked: box.checked,
        label: box.label,
      })
  }
  return items
}

/** A range of a list line to style: its indenting spaces, or the text of a finished task. */
export type ListMark =
  | { kind: 'indent'; from: number; to: number; depth: number }
  | { kind: 'done'; from: number; to: number }

/**
 * The indents of nested to-dos and bullets, whose spaces are too narrow to show the nesting, and
 * the text of finished tasks, to be struck through from its first letter. Both are there whether
 * or not the cursor is on the line, so that the text does not move.
 */
export function listMarks(state: EditorState): ListMark[] {
  const marks: ListMark[] = []
  fullTree(state).iterate({
    enter(ref) {
      if (ref.name !== 'ListItem') return
      const item = ref.node
      const mark = item.getChild('ListMark')
      const task = item.getChild('Task')
      if (mark === null || (task === null && item.parent?.name !== 'BulletList')) return
      const line = state.doc.lineAt(mark.from)
      let depth = 0
      for (let node = item.parent; node !== null; node = node.parent) {
        if (node.name === 'ListItem') depth++
      }
      // Spaces only: a tab has a width of its own, and a quote's `>` is not an indent.
      if (depth > 0 && /^ +$/.test(state.doc.sliceString(line.from, mark.from))) {
        marks.push({ kind: 'indent', from: line.from, to: mark.from, depth })
      }
      const marker = task?.getChild('TaskMarker')
      if (marker != null && isChecked(state.doc.sliceString(marker.from, marker.to))) {
        const rest = state.doc.sliceString(marker.to, line.to)
        const from = line.to - rest.trimStart().length
        if (from < line.to) marks.push({ kind: 'done', from, to: line.to })
      }
    },
  })
  return marks
}

/** A level of nesting, in pixels at the medium text size. */
const INDENT = 26
/**
 * The width of a space in the writing font, in em: Source Serif 4 draws it 237 of its 1000 units
 * wide, at every size. Letter spacing adds to it, so it changes if the font does.
 */
const SPACE = 0.237

function listDecoration(mark: ListMark): Range<Decoration> {
  if (mark.kind === 'done') {
    return Decoration.mark({ class: 'cm-done-text' }).range(mark.from, mark.to)
  }
  const each = (mark.depth * INDENT) / (mark.to - mark.from)
  // Widened by letter spacing, the spaces stay text that the cursor moves through.
  const style = `letter-spacing: calc(${String(each)}px * var(--text-scale, 1) - ${String(SPACE)}em)`
  return Decoration.mark({ attributes: { style } }).range(mark.from, mark.to)
}

/** A blank line that gives up its height to a heading's spacing; `open` while the cursor is on it. */
export interface HeadingBlank {
  from: number
  open: boolean
}

/**
 * The blank line right after and right before each heading. The heading's own spacing stands for
 * them, so they take (almost) no height, unless the cursor is on one. One of several counts, and
 * never the last line, which is where one writes.
 */
export function headingBlanks(state: EditorState, { focused = true } = {}): HeadingBlank[] {
  const { doc } = state
  const blank = (line: number) => doc.line(line).text.trim() === ''
  const found = new Set<number>()
  fullTree(state).iterate({
    enter(ref) {
      if (!/^ATXHeading[1-6]$/.test(ref.name)) return
      const heading = doc.lineAt(ref.from).number
      // The first line has nothing above for the heading to be spaced from.
      if (heading > 2 && blank(heading - 1)) found.add(heading - 1)
      if (heading + 1 < doc.lines && blank(heading + 1)) found.add(heading + 1)
    },
  })
  const cursor = doc.lineAt(state.selection.main.head).number
  return [...found]
    .sort((a, b) => a - b)
    .map((line) => ({ from: doc.line(line).from, open: focused && line === cursor }))
}

/**
 * Up and down step onto a blank line that has given up its height, rather than over it: CodeMirror
 * moves by position on screen, where such a line is too thin to be found.
 */
function ontoBlank(forward: boolean, extend: boolean): Command {
  return (view) => {
    const { state } = view
    const range = state.selection.main
    if (state.selection.ranges.length > 1 || (!extend && !range.empty)) return false
    const lineOf = (pos: number) => state.doc.lineAt(pos).number
    const moved = view.moveVertically(range, forward)
    const from = lineOf(range.head)
    const to = lineOf(moved.head)
    // The first blank line passed over, on the way there (a table is passed over whole).
    const passed = headingBlanks(state)
      .map((blank) => blank.from)
      .filter((pos) => (lineOf(pos) - from) * (lineOf(pos) - to) < 0)
    const at = forward ? passed[0] : passed.at(-1)
    if (at === undefined) return false
    view.dispatch({
      selection: extend
        ? EditorSelection.range(range.anchor, at, moved.goalColumn)
        : EditorSelection.cursor(at, undefined, undefined, moved.goalColumn),
      scrollIntoView: true,
      userEvent: 'select',
    })
    return true
  }
}

const down = { run: ontoBlank(true, false), shift: ontoBlank(true, true) }
const up = { run: ontoBlank(false, false), shift: ontoBlank(false, true) }

/** The arrows, and the Mac's Ctrl+N and Ctrl+P, which move the same way. */
const blankLineKeys = Prec.high(
  keymap.of([
    { key: 'ArrowDown', ...down },
    { key: 'ArrowUp', ...up },
    { mac: 'Ctrl-n', ...down },
    { mac: 'Ctrl-p', ...up },
  ]),
)

function checkboxInput(view: EditorView, checked: boolean, label: string): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.className = 'cm-checkbox'
  input.checked = checked
  input.tabIndex = -1
  input.setAttribute('aria-label', view.state.facet(stateNames) ? stateName(checked) : label)
  if (view.state.readOnly) input.setAttribute('aria-readonly', 'true')
  return input
}

const DIFFERS = 'cm-differs'
const SHORT_CELL = 4

/** What names a checkbox where its text is read with it, as the description of an option. */
const stateName = (checked: boolean) => (checked ? 'Done' : 'Not done')

function differing(...content: (Node | string)[]): HTMLElement {
  const mark = document.createElement('mark')
  mark.className = DIFFERS
  mark.append(...content)
  return mark
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly label: string,
  ) {
    super()
  }
  override eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.label === this.label
  }
  toDOM(view: EditorView) {
    return checkboxInput(view, this.checked, this.label)
  }
  override ignoreEvent() {
    return false
  }
}

/**
 * Makes `area` a named tab stop while what is in it is wider than it is. Named by reference: an
 * `aria-label` would be read in place of the table where an option's text is read out.
 */
function nameIfScrolling(area: HTMLElement) {
  const name = area.closest('.conflict')?.querySelector('.conflict-table-name')
  if (name != null && area.scrollWidth > area.clientWidth) {
    area.tabIndex = 0
    area.setAttribute('role', 'region')
    area.setAttribute('aria-labelledby', name.id)
  } else {
    for (const attribute of ['tabindex', 'role', 'aria-labelledby']) area.removeAttribute(attribute)
  }
}

/** A table drawn as a grid; its checkbox cells stay clickable, and clicking a cell edits it. */
class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    /** What differs, as positions in `source`. */
    readonly marks: Difference[],
    /** The rows drawn, if not all of them. */
    readonly rows: Rows | undefined,
  ) {
    super()
  }
  override eq(other: TableWidget) {
    return (
      other.source === this.source &&
      JSON.stringify([other.marks, other.rows]) === JSON.stringify([this.marks, this.rows])
    )
  }
  /** Watches for the table becoming wider than its room, or fitting it again. */
  private observer: ResizeObserver | undefined
  override destroy() {
    this.observer?.disconnect()
  }
  toDOM(view: EditorView) {
    const wrapper = document.createElement('div')
    const drawn = (index: number) =>
      this.rows === undefined || (index === 0 ? this.rows.header : this.rows.body.includes(index))
    // A table with no row to show takes no room.
    if (this.rows !== undefined && !this.rows.header && this.rows.body.length === 0) return wrapper
    wrapper.className = 'cm-table-widget'
    const table = document.createElement('table')
    const checkColumns = new Set<number>()
    const lines = this.source.split('\n')
    const header = splitCells(lines[0] ?? '').map((c) => c.text)
    let offset = 0
    /** The marks that no cell has shown. */
    const unseen = new Set(this.marks)
    lines.forEach((line, index) => {
      const lineOffset = offset
      offset += line.length + 1
      if (index === 1 || !drawn(index)) return // the delimiter row has no cells to show
      const row = document.createElement('tr')
      const boxes = index === 0 ? [] : rowCheckboxes(line, header)
      splitCells(line).forEach((cell, col) => {
        const element = document.createElement(index === 0 ? 'th' : 'td')
        element.dataset.line = String(index)
        element.dataset.col = String(col)
        const raw = line.slice(cell.from, cell.to)
        const start = lineOffset + cell.from + raw.length - raw.trimStart().length
        const end = start + cell.text.length
        /** The parts of the cell's text that differ, as positions in that text. */
        const parts = this.marks
          .filter((mark) => mark.from < end && mark.to > start)
          .map((mark) => {
            unseen.delete(mark)
            return { from: Math.max(mark.from, start) - start, to: Math.min(mark.to, end) - start }
          })
          .sort((a, b) => a.from - b.from)
        const box = boxes.find((b) => b.col === col)
        // Kept whole where cells wrap (the conflict screen): "Mo" is not to stand on two lines.
        if (box !== undefined || cell.text.length <= SHORT_CELL) {
          element.classList.add('cm-cell-short')
        }
        if (box !== undefined) {
          checkColumns.add(col)
          const input = checkboxInput(view, box.checked, box.label)
          input.dataset.offset = String(lineOffset + box.offset)
          element.append(parts.length === 0 ? input : differing(input))
        } else {
          let done = 0
          for (const part of parts) {
            if (part.to <= done) continue
            const from = Math.max(part.from, done)
            element.append(cell.text.slice(done, from), differing(cell.text.slice(from, part.to)))
            done = part.to
          }
          element.append(cell.text.slice(done))
        }
        row.append(element)
      })
      table.append(row)
    })
    // A column of checkboxes is centred, its heading with it.
    for (const col of checkColumns) {
      table.querySelector(`th[data-col="${String(col)}"]`)?.classList.add('cm-check-col')
    }
    // A difference in no cell (the alignment, a pipe, an empty cell) is the table's.
    if (unseen.size > 0) table.classList.add(DIFFERS)
    wrapper.append(table)
    // Read-only views of a conflict: a table wider than its room scrolls, by keyboard too.
    if (view.state.facet(stateNames) && typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => {
        nameIfScrolling(wrapper)
      })
      this.observer.observe(wrapper)
      this.observer.observe(table)
    }
    return wrapper
  }
  override ignoreEvent(event: Event) {
    // Keys are the scrolling area's own.
    return event instanceof KeyboardEvent
  }
}

/** Clicks on checkboxes (inline or in a grid) and on grid cells. */
const clicks = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (view.state.readOnly) return false
    const target = event.target
    if (!(target instanceof HTMLElement)) return false
    const grid = target.closest('.cm-table-widget')
    if (target instanceof HTMLInputElement && target.classList.contains('cm-checkbox')) {
      event.preventDefault()
      const at =
        grid === null ? view.posAtDOM(target) : view.posAtDOM(grid) + Number(target.dataset.offset)
      const box = findCheckboxes(view.state).find((b) => b.from === at)
      // The text is the truth: toggling it redraws the checkbox.
      if (box !== undefined)
        view.dispatch({ changes: toggleCheckbox(box), userEvent: 'input.toggle' })
      return true
    }
    const cell = target.closest('td, th')
    if (grid === null || !(cell instanceof HTMLElement)) return false
    // Put the cursor at the end of that cell's text: the table opens as editable text there.
    event.preventDefault()
    const first = view.state.doc.lineAt(view.posAtDOM(grid)).number
    const line = view.state.doc.line(first + Number(cell.dataset.line))
    const content = splitCells(line.text)[Number(cell.dataset.col)]
    const end =
      content === undefined
        ? line.to
        : line.from + content.from + line.text.slice(content.from, content.to).trimEnd().length
    view.focus()
    view.dispatch({ selection: { anchor: end } })
    return true
  },
  click(event) {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.classList.contains('cm-checkbox')
    ) {
      event.preventDefault()
      return true
    }
    return false
  },
})

/** The address of a link, written after it where two versions have different ones. */
class AddressWidget extends WidgetType {
  constructor(readonly url: string) {
    super()
  }
  override eq(other: AddressWidget) {
    return other.url === this.url
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-link-address'
    span.append(' ', differing(`(${this.url})`))
    return span
  }
}

class BulletWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-bullet'
    span.textContent = '•'
    return span
  }
}

class RuleWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'cm-rule'
    return span
  }
}

const setFocused = StateEffect.define<boolean>()

/** Whether the editor has focus, kept in the state so the preview can depend on it. */
const focusedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setFocused)) return effect.value
    return value
  },
})

class DifferingBlankWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const mark = differing('\u200b')
    mark.classList.add('cm-differs-blank')
    return mark
  }
}

/** The preview's decorations, and the differences, which are drawn around them. */
interface Preview {
  decorations: DecorationSet
  differences: DecorationSet
}

function preview(state: EditorState): Preview {
  const focused = state.field(focusedField)
  const part = state.facet(shownPart)
  const all = livePreview(state, { focused })
  const shown = region(
    state,
    all.filter((item) => item.kind === 'table'),
  )
  const within = ({ from }: { from: number }) => from >= shown.from && from <= shown.to
  const differingEmpty = differingBlanks(state)
  const blanks = headingBlanks(state, { focused })
    .filter(within)
    .map((blank) => {
      // A line that differs is shown at its full height, to be seen.
      const open = blank.open || differingEmpty.includes(blank.from)
      return Decoration.line({ class: open ? 'cm-blank cm-blank-open' : 'cm-blank' }).range(
        blank.from,
      )
    })
  const emptyMarks = differingEmpty.map((from) =>
    Decoration.widget({ widget: new DifferingBlankWidget() }).range(from),
  )
  const items = all.filter(within)
  const ranges: Range<Decoration>[] = items.map((item) => {
    switch (item.kind) {
      case 'hide':
        return Decoration.replace({}).range(item.from, item.to)
      case 'bullet':
        return Decoration.replace({ widget: new BulletWidget() }).range(item.from, item.to)
      case 'rule':
        return Decoration.replace({ widget: new RuleWidget() }).range(item.from, item.to)
      case 'address':
        return Decoration.widget({ widget: new AddressWidget(item.url), side: 1 }).range(item.from)
      case 'line':
        return Decoration.line({ class: item.className }).range(item.from)
      case 'mark':
        return Decoration.mark({ class: item.className }).range(item.from, item.to)
      case 'checkbox':
        return Decoration.replace({ widget: new CheckboxWidget(item.checked, item.label) }).range(
          item.from,
          item.to,
        )
      case 'table':
        return Decoration.replace({
          widget: new TableWidget(
            state.doc.sliceString(item.from, item.to),
            state
              .facet(differences)
              .filter((mark) => mark.from < item.to && mark.to > item.from)
              .map((mark) => ({
                from: Math.max(mark.from, item.from) - item.from,
                to: Math.min(mark.to, item.to) - item.from,
              })),
            part === undefined ? undefined : shownRows(state, item, part),
          ),
          block: true,
        }).range(item.from, item.to)
    }
  })
  return {
    decorations: Decoration.set(
      [
        ...ranges,
        ...blanks,
        ...emptyMarks,
        ...listMarks(state).filter(within).map(listDecoration),
        ...hiddenLines(state, shown),
      ],
      true,
    ),
    differences: Decoration.set(
      shownDifferences(state, items).map(({ from, to }) =>
        Decoration.mark({ tagName: 'mark', class: DIFFERS, inclusive: true }).range(from, to),
      ),
    ),
  }
}

const previewField = StateField.define<Preview>({
  create: preview,
  update(value, tr) {
    const reparsed = syntaxTree(tr.startState) !== syntaxTree(tr.state)
    const focusChanged = tr.effects.some((effect) => effect.is(setFocused))
    const marked =
      tr.startState.facet(differences) !== tr.state.facet(differences) ||
      tr.startState.facet(addresses) !== tr.state.facet(addresses) ||
      tr.startState.facet(shownPart) !== tr.state.facet(shownPart)
    return tr.docChanged || tr.selection !== undefined || reparsed || focusChanged || marked
      ? preview(tr.state)
      : value
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.outerDecorations.from(field, (value) => value.differences),
  ],
})

/** The CodeMirror extension: recomputes the preview when the text, cursor, parse or focus changes. */
export const livePreviewExtension = [
  focusedField,
  clicks,
  blankLineKeys,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
  previewField,
]
