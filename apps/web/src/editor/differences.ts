import { type EditorState, Facet } from '@codemirror/state'
import type { PreviewItem } from './livePreview.ts'
import { fullTree } from './tables.ts'

/** A range of the text that differs from another version of it. */
export interface Difference {
  from: number
  to: number
}

/** The ranges the live preview marks as differing (read-only views only). */
export const differences = Facet.define<readonly Difference[], readonly Difference[]>({
  combine: (values) => values.flat(),
})

/** The link addresses that differ, which the preview hides and therefore writes out. */
export const addresses = Facet.define<readonly Difference[], readonly Difference[]>({
  combine: (values) => values.flat(),
})

/** A position of `source` as the editor has it, where a Windows line ending is one character. */
export const editorPosition = (source: string, at: number) =>
  at - (source.slice(0, at).match(/\r\n/g)?.length ?? 0)

/**
 * The ranges of `marks` that lie within `source`, as positions in the editor's text, where a
 * Windows line ending is one character. Empty, reversed and out-of-range marks are dropped.
 */
export function marksWithin(source: string, marks: readonly Difference[]): Difference[] {
  const position = (at: number) => editorPosition(source, at)
  // Half a surrogate pair (of an emoji) cannot be drawn: a mark that has one takes both.
  const halves = (at: number) => /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(source.slice(at - 1, at + 1))
  return marks
    .filter(
      ({ from, to }) =>
        Number.isInteger(from) &&
        Number.isInteger(to) &&
        from >= 0 &&
        from < to &&
        to <= source.length,
    )
    .map(({ from, to }) => ({
      from: position(halves(from) ? from - 1 : from),
      to: position(halves(to) ? to + 1 : to),
    }))
}

const CONSTRUCTS = new Set([
  'StrongEmphasis',
  'Emphasis',
  'Strikethrough',
  'InlineCode',
  'Link',
  'Image',
])

/** The formatted text around `pos`, or else its line: what stands for syntax that is hidden. */
function constructAt(state: EditorState, pos: number): Difference {
  for (let node = fullTree(state).resolveInner(pos, 1); node.parent !== null; node = node.parent) {
    if (CONSTRUCTS.has(node.name)) return { from: node.from, to: node.to }
  }
  const { from, to } = state.doc.lineAt(pos)
  return { from, to }
}

/** Whether any character of the range is on screen, given what the preview hides. */
function shows(state: EditorState, range: Difference, hidden: Difference[]): boolean {
  for (let pos = range.from; pos < range.to; pos++) {
    if (state.doc.sliceString(pos, pos + 1) === '\n') continue
    if (!hidden.some((item) => item.from <= pos && pos < item.to)) return true
  }
  return false
}

/** What is drawn in the place of several characters, one line at most. */
const isWidget = (
  item: PreviewItem,
): item is Extract<PreviewItem, { kind: 'checkbox' | 'bullet' | 'rule' }> =>
  item.kind === 'checkbox' || item.kind === 'bullet' || item.kind === 'rule'

/** The ranges to draw as differing, so that each mark is seen whatever the preview hides. */
export function shownDifferences(state: EditorState, items: PreviewItem[]): Difference[] {
  const length = state.doc.length
  const widgets = items.filter(isWidget)
  const hidden = items.flatMap((item) => (item.kind === 'hide' ? [item] : []))
  // One that the preview does not hide is marked where it is.
  const written = state
    .facet(addresses)
    .filter((a) => hidden.some((item) => item.from <= a.from && a.to <= item.to))
  const ranges = state
    .facet(differences)
    // A difference within an address that is written out is marked there, not on the link.
    .filter((mark) => mark.to <= length)
    .filter((mark) => !written.some((a) => mark.from >= a.from && mark.to <= a.to))
    .map((mark) => {
      let { from, to } = mark
      // A checkbox or bullet stands for several characters: a mark on one of them is on it.
      for (const item of widgets) {
        if (item.to <= mark.from || item.from >= mark.to) continue
        from = Math.min(from, item.from)
        to = Math.max(to, item.to)
      }
      return shows(state, { from, to }, hidden) ? { from, to } : constructAt(state, mark.from)
    })
    .sort((a, b) => a.from - b.from)

  // Joined where they overlap, so that nothing is drawn twice; a table draws its own.
  const joined: Difference[] = []
  for (const range of ranges) {
    const last = joined.at(-1)
    if (last !== undefined && range.from < last.to) last.to = Math.max(last.to, range.to)
    else joined.push({ ...range })
  }
  return items
    .filter((item) => item.kind === 'table')
    .reduce(
      (rest, table) =>
        rest.flatMap((range) => [
          { from: range.from, to: Math.min(range.to, table.from) },
          { from: Math.max(range.from, table.to), to: range.to },
        ]),
      joined,
    )
    .filter((range) => range.from < range.to)
}

/** Where the empty lines that differ start: they have no text to mark. */
export function differingBlanks(state: EditorState): number[] {
  const starts = new Set<number>()
  for (const { from, to } of state.facet(differences)) {
    for (let pos = from; pos < to && pos <= state.doc.length;) {
      const line = state.doc.lineAt(pos)
      if (line.length === 0 && line.from >= from) starts.add(line.from)
      pos = line.to + 1
    }
  }
  return [...starts]
}
