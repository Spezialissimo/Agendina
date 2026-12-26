import { diffIndices } from 'node-diff3'

export interface TextRange {
  from: number
  to: number
}

interface Word extends TextRange {
  text: string
  edge?: boolean
}

/** A checkbox (`[ ]`, `[x]`), else a run without spaces; a table's pipes separate like spaces. */
const RUN = /(?<![^\s|])\[[ xX]\](?![^\s|])|[^\s|]+/gu
/** What holds a word in its place: the ends of lines, and of a table's cells. */
const EDGE = /[\n|]/g
/** A checkbox, and nothing else. */
const CHECKBOX = /^\[[ xX]\]$/
/** The punctuation around a word, markdown's backticks and tildes with it. */
const AROUND = /^[\p{P}`~]+|[\p{P}`~]+$/gu
const PUNCTUATION = /^[\p{P}`~]+$/u
/** Scripts written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** `und`: no language is assumed; such scripts are split by dictionary. */
const segmenter = new Intl.Segmenter('und', { granularity: 'word' })

/** The words of `text`, without the punctuation around them, and where they are. */
export function wordsOf(text: string): Word[] {
  return [...text.matchAll(RUN)].flatMap(({ 0: run, index }): Word[] => {
    if (CHECKBOX.test(run)) {
      return [{ from: index, to: index + run.length, text: run.toLowerCase() }]
    }
    const word = run.replace(AROUND, '')
    if (word === '') return []
    const from = index + run.indexOf(word)
    if (!UNSPACED.test(word)) return [{ from, to: from + word.length, text: word }]
    return [...segmenter.segment(word)]
      .filter((part) => !PUNCTUATION.test(part.segment))
      .map((part) => ({
        from: from + part.index,
        to: from + part.index + part.segment.length,
        text: part.segment,
      }))
  })
}

/**
 * The words with the edges between them, which are compared too: equal words (the boxes of a
 * table row) are then paired with the one in the same place.
 */
function placed(text: string): Word[] {
  const edges = [...text.matchAll(EDGE)].map(({ 0: edge, index }) => ({
    from: index,
    to: index + 1,
    text: edge,
    edge: true,
  }))
  return [...wordsOf(text), ...edges].sort((a, b) => a.from - b.from)
}

/** Differing words that follow each other on a line, and in one cell of a table, as one range. */
function joined(text: string, words: Word[], differs: Set<number>): TextRange[] {
  const ranges: TextRange[] = []
  words.forEach(({ from, to }, i) => {
    if (!differs.has(i)) return
    const last = ranges.at(-1)
    if (last !== undefined && differs.has(i - 1) && !/[\n|]/.test(text.slice(last.to, from))) {
      last.to = to
    } else {
      ranges.push({ from, to })
    }
  })
  return ranges
}

/**
 * The words that differ between two versions of the same lines, as ranges of each text. Nothing is
 * marked where hardly anything is the same (under a third of the words): marking nearly everything
 * would say no more than marking nothing.
 */
export function differingRanges(
  mine: string,
  theirs: string,
): { mine: TextRange[]; theirs: TextRange[] } {
  const a = placed(mine)
  const b = placed(theirs)
  const differing = { mine: new Set<number>(), theirs: new Set<number>() }
  const add = (set: Set<number>, [start, count]: [number, number]) => {
    for (let i = start; i < start + count; i++) set.add(i)
  }
  for (const { buffer1, buffer2 } of diffIndices(
    a.map((word) => word.text),
    b.map((word) => word.text),
  )) {
    add(differing.mine, buffer1)
    add(differing.theirs, buffer2)
  }
  // The edges are no words: they are neither counted nor marked.
  const words = (list: Word[]) => list.filter((word) => !word.edge).length
  const changed = a.filter((word, i) => !word.edge && differing.mine.has(i)).length
  if (6 * (words(a) - changed) < words(a) + words(b)) return { mine: [], theirs: [] }
  for (const [list, set] of [
    [a, differing.mine],
    [b, differing.theirs],
  ] as const) {
    list.forEach((word, i) => {
      if (word.edge) set.delete(i)
    })
  }
  return { mine: joined(mine, a, differing.mine), theirs: joined(theirs, b, differing.theirs) }
}
