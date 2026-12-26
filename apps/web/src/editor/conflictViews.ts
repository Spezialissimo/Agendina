import { differingRanges, type MergeChunk, type TextRange } from '@agendina/core'
import { DELIMITER_ROW } from './tables.ts'

export type Choice = 'mine' | 'theirs' | 'both'

type Clash = Extract<MergeChunk, { type: 'conflict' }>

/**
 * Some lines of a page, shown inside the whole of it: a table, a list or a code block that a clash
 * cuts through is then read as it is on the page. For display only.
 */
export interface View {
  /** The page as it reads with these lines in it. */
  text: string
  /** The lines shown. `open`: for the lines around the clashes, where those are. */
  part: { from: number; to: number; open?: TextRange[] }
  /** The words that differ, as positions in `text`. */
  marks: TextRange[]
}

export type Item =
  | { type: 'context'; view: View }
  /** A side without lines has no view; `note` says why the two may look the same. */
  | {
      type: 'clash'
      mine: View | null
      theirs: View | null
      /** What "Keep both" shows. */
      both: View[]
      note: string | undefined
    }

/** The text to save: the chosen lines and the lines around them, exactly as they are. */
export function resolvedText(chunks: MergeChunk[], choices: Choice[]): string {
  let index = 0
  return chunks
    .flatMap((chunk) => {
      if (chunk.type === 'ok') return chunk.lines
      const choice = choices[index++]
      if (choice === 'mine') return chunk.mine
      if (choice === 'theirs') return chunk.theirs
      return [...chunk.mine, ...chunk.theirs]
    })
    .join('\n')
}

/** What the lines around a clash are read with: mine, unless mine removed the lines. */
const reference = (clash: Clash) => (clash.mine.length > 0 ? clash.mine : clash.theirs)

/** The page with `lines` as its chunk `at`, and the places of the chunks in it. */
function page(chunks: MergeChunk[], at?: number, lines?: string[]) {
  const all: string[] = []
  const places: TextRange[] = []
  let offset = 0
  chunks.forEach((chunk, i) => {
    const own =
      i === at && lines !== undefined ? lines : chunk.type === 'ok' ? chunk.lines : reference(chunk)
    const length = own.join('\n').length
    // A line break comes before every line but the first.
    const from = own.length > 0 && all.length > 0 ? offset + 1 : offset
    places.push({ from, to: from + length })
    if (own.length > 0) offset = from + length
    all.push(...own)
  })
  return { text: all.join('\n'), places }
}

/** The lines as they show: spacing within a line or a table, and blank lines, aside. */
const spacing = (lines: string[]) =>
  lines
    .flatMap((line) => {
      const rule = line.includes('|') && DELIMITER_ROW.test(line)
      const spaced = (rule ? line.replace(/-+/g, '-') : line).replace(/\|/g, ' | ')
      return spaced.split(/\s+/).filter((word) => word !== '')
    })
    .join(' ')

/** Why two sides can look the same although they differ, if that is so. */
function note({ mine, theirs }: Clash): string | undefined {
  if (spacing(mine) === spacing(theirs)) {
    return 'The only difference is in spaces or blank lines.'
  }
  const unaligned = (lines: string[]) =>
    spacing(lines.map((line) => (DELIMITER_ROW.test(line) ? line.replace(/:/g, '') : line)))
  const table = [...mine, ...theirs].some((line) => line.includes('|'))
  return table && unaligned(mine) === unaligned(theirs)
    ? 'The only difference is in how table columns are aligned.'
    : undefined
}

/** Whether the clash at `at` is rows of a table that begins above it. */
function rowsOfATable(chunks: MergeChunk[], at: number, { mine, theirs }: Clash): boolean {
  const row = (line: string) => line.includes('|')
  const rule = (line: string) => row(line) && DELIMITER_ROW.test(line)
  if (![...mine, ...theirs].every((line) => row(line) && !rule(line))) return false
  const before = chunks[at - 1]
  if (before?.type !== 'ok') return false
  const lines = [...before.lines].reverse()
  const end = lines.findIndex((line) => !row(line))
  return lines.slice(0, end === -1 ? lines.length : end).some(rule)
}

export function conflictViews(chunks: MergeChunk[]): Item[] {
  const around = page(chunks)
  const open = around.places.filter((_, i) => chunks[i]?.type === 'conflict')
  return chunks.map((chunk, i): Item => {
    if (chunk.type === 'ok') {
      const place = around.places[i] as TextRange
      return { type: 'context', view: { text: around.text, part: { ...place, open }, marks: [] } }
    }
    const ranges = differingRanges(chunk.mine.join('\n'), chunk.theirs.join('\n'))
    const side = (lines: string[], marks: TextRange[]): View | null => {
      if (lines.length === 0) return null
      const { text, places } = page(chunks, i, lines)
      const part = places[i] as TextRange
      const moved = marks.map(({ from, to }) => ({ from: from + part.from, to: to + part.from }))
      return { text, part, marks: moved }
    }
    const mine = side(chunk.mine, ranges.mine)
    const theirs = side(chunk.theirs, ranges.theirs)
    // Rows are one table when both are kept. Anything else is shown one after the other, each
    // read where it comes from: together they may not read at all (two header rows).
    let both = [mine, theirs].filter((view) => view !== null)
    if (both.length === 2 && rowsOfATable(chunks, i, chunk)) {
      const skip = chunk.mine.join('\n').length + 1
      const moved = ranges.theirs.map(({ from, to }) => ({ from: from + skip, to: to + skip }))
      both = [side([...chunk.mine, ...chunk.theirs], [...ranges.mine, ...moved]) as View]
    }
    return { type: 'clash', mine, theirs, both, note: note(chunk) }
  })
}
