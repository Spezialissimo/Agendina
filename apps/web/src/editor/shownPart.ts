import { type EditorState, Facet } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { Difference } from './differences.ts'

/**
 * The lines a read-only view shows of its text, the rest being there to read them as the page
 * does. `open` is given for the lines around the clashes of a conflict: where those clashes are.
 */
export interface Part {
  from: number
  to: number
  open?: readonly Difference[]
}

export const shownPart = Facet.define<Part | undefined, Part | undefined>({
  combine: (values) => values[0],
})

/** Whether checkboxes are named by their state rather than by their text. */
export const stateNames = Facet.define<boolean, boolean>({
  combine: (values) => values[0] ?? false,
})

/** Which rows of a table are drawn. */
export interface Rows {
  header: boolean
  /** Lines of the table's source, the first of which is the header. */
  body: number[]
}

/**
 * The rows of the table at `table` that `part` shows, under its header: rows without one would
 * not read as a table. A header in a clash is left out below it, since which one holds is still
 * open; so is a header alone above a clash, which each option has.
 */
export function shownRows(state: EditorState, table: Difference, part: Part): Rows {
  const { doc } = state
  const first = doc.lineAt(table.from).number
  const count = doc.lineAt(table.to).number - first + 1
  const from = doc.lineAt(part.from).number - first
  const to = doc.lineAt(part.to).number - first
  const body = Array.from({ length: count }, (_, i) => i).filter(
    (i) => i >= 2 && i >= from && i <= to,
  )
  const head = doc.line(first).from
  const own = from <= 0 && to >= 0
  const { open } = part
  const around = open !== undefined
  const header = own
    ? !(around && body.length === 0 && to < count - 1)
    : around
      ? body.length > 0 && !open.some((c) => c.from <= head && head <= c.to)
      : true
  return { header, body }
}

/** The lines to draw: those of the part, and the whole of a table it cuts, which draws itself. */
export function region(state: EditorState, tables: Difference[]): Difference {
  const part = state.facet(shownPart)
  if (part === undefined) return { from: 0, to: state.doc.length }
  let { from } = state.doc.lineAt(part.from)
  let { to } = state.doc.lineAt(part.to)
  for (const table of tables) {
    if (table.to < from || table.from > to) continue
    from = Math.min(from, table.from)
    to = Math.max(to, table.to)
  }
  return { from, to }
}

/** Takes the lines outside the region off the screen. */
export function hiddenLines(state: EditorState, { from, to }: Difference) {
  const hide = Decoration.replace({ block: true })
  return [
    ...(from > 0 ? [hide.range(0, from - 1)] : []),
    ...(to < state.doc.length ? [hide.range(to + 1, state.doc.length)] : []),
  ]
}
