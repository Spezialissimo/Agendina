import { differingRanges, wordsOf, type MergeChunk, type TextRange } from '@agendina/core'
import { linkAddresses, tableRoles, type Address } from './readPage.ts'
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
  /** The link addresses that differ, to be shown: the page hides them. */
  addresses: TextRange[]
}

export type Item =
  | { type: 'context'; view: View }
  /** A side without lines has no view; `note` says why the two may look the same. */
  | {
      type: 'clash'
      mine: View | null
      theirs: View | null
      /** What "Keep both" shows: the lines of both, as they are saved. */
      both: View | null
      /** Whether a line of a table stops being one, or a line becomes one, when both are kept. */
      broken: boolean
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
    return 'The only difference is in spaces or line breaks.'
  }
  const unaligned = (lines: string[]) =>
    spacing(lines.map((line) => (DELIMITER_ROW.test(line) ? line.replace(/:/g, '') : line)))
  const table = [...mine, ...theirs].some((line) => line.includes('|'))
  if (table && unaligned(mine) === unaligned(theirs)) {
    return 'The only difference is in how table columns are aligned.'
  }
  const words = (lines: string[]) =>
    JSON.stringify(wordsOf(lines.join('\n')).map((word) => word.text))
  // Lines that one side removed differ in more than that, whatever they were made of.
  const both = [mine, theirs].every((lines) => lines.join('').trim() !== '')
  return both && words(mine) === words(theirs)
    ? 'The only difference is in punctuation or formatting.'
    : undefined
}

/** Which of the addresses of two sides to show: those the other side does not have. */
function differing(mine: Address[], theirs: Address[]): [Address[], Address[]] {
  // As many links on both sides are the same links, in the same order.
  if (mine.length === theirs.length) {
    const changed = (side: Address[], other: Address[]) =>
      side.filter((address, i) => address.url !== other[i]?.url)
    return [changed(mine, theirs), changed(theirs, mine)]
  }
  const missing = (side: Address[], other: Address[]) => {
    const left = other.map((address) => address.url)
    return side.filter((address) => {
      const at = left.indexOf(address.url)
      if (at !== -1) left.splice(at, 1)
      return at === -1
    })
  }
  return [missing(mine, theirs), missing(theirs, mine)]
}

/** Whether any line is something else in a table with both sides' lines than with one side's. */
function breaksATable(mine: View, theirs: View, both: View): boolean {
  const before = both.text.slice(0, both.part.from).split('\n').length - 1
  const count = (view: View) => view.text.slice(view.part.from, view.part.to).split('\n').length
  const [m, t] = [count(mine), count(theirs)]
  const [asMine, asTheirs] = [tableRoles(mine.text), tableRoles(theirs.text)]
  return tableRoles(both.text).some((role, line) => {
    if (line < before + m) return role !== asMine[line]
    if (line < before + m + t) return role !== asTheirs[line - m]
    return role !== asMine[line - t]
  })
}

export function conflictViews(chunks: MergeChunk[]): Item[] {
  const around = page(chunks)
  const open = around.places.filter((_, i) => chunks[i]?.type === 'conflict')
  return chunks.map((chunk, i): Item => {
    if (chunk.type === 'ok') {
      const place = around.places[i] as TextRange
      const view = { text: around.text, part: { ...place, open }, marks: [], addresses: [] }
      return { type: 'context', view }
    }
    const ranges = differingRanges(chunk.mine.join('\n'), chunk.theirs.join('\n'))
    const side = (lines: string[], marks: TextRange[]): View | null => {
      if (lines.length === 0) return null
      const { text, places } = page(chunks, i, lines)
      const part = places[i] as TextRange
      const moved = marks.map(({ from, to }) => ({ from: from + part.from, to: to + part.from }))
      return { text, part, marks: moved, addresses: [] }
    }
    const mine = side(chunk.mine, ranges.mine)
    const theirs = side(chunk.theirs, ranges.theirs)
    const skip = chunk.mine.length === 0 ? 0 : chunk.mine.join('\n').length + 1
    const moved = ranges.theirs.map(({ from, to }) => ({ from: from + skip, to: to + skip }))
    const both = side([...chunk.mine, ...chunk.theirs], [...ranges.mine, ...moved])
    const links = (view: View | null) => (view === null ? [] : linkAddresses(view.text, view.part))
    const [ofMine, ofTheirs] = differing(links(mine), links(theirs))
    const ranged = (addresses: Address[], offset = 0) =>
      addresses.map(({ from, to }) => ({ from: from + offset, to: to + offset }))
    if (mine !== null) mine.addresses = ranged(ofMine)
    if (theirs !== null) theirs.addresses = ranged(ofTheirs)
    if (both !== null) {
      // The same lines in the same page, theirs after mine.
      both.addresses = [...ranged(ofMine), ...ranged(ofTheirs, skip)]
    }
    const broken =
      mine !== null && theirs !== null && both !== null && breaksATable(mine, theirs, both)
    return { type: 'clash', mine, theirs, both, broken, note: note(chunk) }
  })
}
