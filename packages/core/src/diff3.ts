/** A run of lines that differ: `[start, count]` in each of the two texts. */
interface Hunk {
  from: [start: number, count: number]
  to: [start: number, count: number]
}

/** A part of a merge: lines that are clear, or those of all three where both sides changed them. */
export type Region =
  { ok: string[] } | { conflict: { base: string[]; mine: string[]; theirs: string[] } }

/**
 * The lines that differ between `from` and `to`. Where equal lines can be paired in several ways,
 * always the same as `diffIndices` of node-diff3, whose results merges are built on; that one takes
 * minutes for a page of 10,000 lines with many equal ones, such as empty lines.
 */
export function diffLines(from: readonly string[], to: readonly string[]): Hunk[] {
  const { start, end } = differingPart(from, to)
  const hunks: Hunk[] = []
  let [i, j] = [start, start]
  const add = (nextI: number, nextJ: number) => {
    if (nextI > i || nextJ > j) hunks.push({ from: [i, nextI - i], to: [j, nextJ - j] })
  }
  const pairs = longestCommon(
    from.slice(start, from.length - end),
    to.slice(start, to.length - end),
  )
  for (const [pairI, pairJ] of pairs) {
    add(start + pairI, start + pairJ)
    i = start + pairI + 1
    j = start + pairJ + 1
  }
  add(from.length - end, to.length - end)
  return hunks
}

/** At most how many pairs of lines `diffLines` compares: what its work grows with. */
export function pairsToCompare(from: readonly string[], to: readonly string[]): number {
  const { start, end } = differingPart(from, to)
  return (from.length - start - end) * (to.length - start - end)
}

/**
 * How many lines at the start and at the end are certain to be paired with each other. At the end,
 * that takes a line that is there only once: before it, an equal line further up could be paired
 * just as well, and is.
 */
function differingPart(from: readonly string[], to: readonly string[]) {
  const shorter = Math.min(from.length, to.length)
  let start = 0
  while (start < shorter && from[start] === to[start]) start++
  let same = 0
  while (same < shorter - start && from.at(-1 - same) === to.at(-1 - same)) same++

  const times = new Map<string, number>()
  for (const lines of [from, to]) {
    for (let i = start; i < lines.length; i++) {
      const line = lines[i] as string
      times.set(line, (times.get(line) ?? 0) + 1)
    }
  }
  let end = same
  while (end > 0 && times.get(from.at(-end) as string) !== 2) end--
  return { start, end }
}

/** Places kept in one number: with a bit more for the carry, it stays a small integer. */
const BITS = 30
const ALL = 2 ** BITS - 1

/**
 * The longest common subsequence, as pairs of places: those that Hunt and McIlroy's algorithm
 * finds, on which node-diff3 is built. That one keeps, for each length, where in `to` the common
 * subsequence that ends earliest ends, and goes through `from` line by line.
 *
 * Here these ends are the bits that are 0 in a row of bits, one for each place in `to`, so that one
 * addition moves up to 30 of them (Crochemore and others, 2001). Which line of `from` moved an end is
 * found by going back through the rows. Not all are kept, as that would fill the memory for a long
 * page: every so often one is, and those in between are worked out a second time.
 */
function longestCommon(from: readonly string[], to: readonly string[]): [number, number][] {
  const places = new Map<string, number[]>()
  to.forEach((line, j) => {
    const known = places.get(line)
    if (known === undefined) places.set(line, [j])
    else known.push(j)
  })
  // The others change nothing.
  const lines = [...from.keys()].filter((i) => places.has(from[i] as string))
  const width = Math.ceil(to.length / BITS)
  const placesOf = placesAsBits(places, width)

  /** The row after line `i` of `from`, given the one before it. */
  const step = (before: Int32Array, i: number, after: Int32Array) => {
    const same = placesOf(from[i] as string)
    let carry = 0
    for (let at = 0; at < width; at++) {
      const row = before[at] as number
      const both = row & (same[at] as number)
      const sum = row + both + carry
      carry = sum >>> BITS
      after[at] = (sum & ALL) | (row ^ both)
    }
  }

  const apart = Math.ceil(Math.sqrt(lines.length))
  const kept: Int32Array[] = []
  const row = new Int32Array(width).fill(ALL)
  lines.forEach((i, n) => {
    if (n % apart === 0) kept.push(row.slice())
    step(row, i, row)
  })

  const common: [number, number][] = []
  const between = Array.from({ length: apart }, () => new Int32Array(width))
  let end = lastEnd(row, to.length)
  for (let first = (kept.length - 1) * apart; first >= 0 && end !== -1; first -= apart) {
    const some = lines.slice(first, first + apart)
    /** `rows[n]` is the one before the line `some[n]`. */
    const rows = [kept.pop() as Int32Array, ...between]
    some.slice(0, -1).forEach((i, n) => {
      step(rows[n] as Int32Array, i, rows[n + 1] as Int32Array)
    })
    for (let n = some.length - 1; n >= 0 && end !== -1; n--) {
      const before = rows[n] as Int32Array
      // It was there already: an earlier line moved it there.
      if (lastEnd(before, end + 1) === end) continue
      common.push([some[n] as number, end])
      end = lastEnd(before, end)
    }
  }
  return common.reverse()
}

/** Where each line is, as bits. Kept for lines that are there often, which are few. */
function placesAsBits(places: ReadonlyMap<string, readonly number[]>, width: number) {
  const often = new Map<string, Int32Array>()
  const latest = new Int32Array(width)
  return (line: string): Int32Array => {
    const known = often.get(line)
    if (known !== undefined) return known
    const js = places.get(line) ?? []
    const bits = js.length > width ? new Int32Array(width) : latest.fill(0)
    for (const j of js) {
      const at = Math.floor(j / BITS)
      bits[at] = (bits[at] as number) | (1 << (j % BITS))
    }
    if (bits !== latest) often.set(line, bits)
    return bits
  }
}

/** The last place before `limit` where the bit in `row` is 0, or -1. */
function lastEnd(row: Int32Array, limit: number): number {
  let at = Math.floor((limit - 1) / BITS)
  let inside = (2 << ((limit - 1) % BITS)) - 1
  for (; at >= 0; at--) {
    const ends = ~(row[at] as number) & inside
    if (ends !== 0) return at * BITS + 31 - Math.clz32(ends)
    inside = ALL
  }
  return -1
}

/** Merges two changes to `base`, line by line, as `diff3Merge` of node-diff3 does. */
export function diff3(
  base: readonly string[],
  mine: readonly string[],
  theirs: readonly string[],
): Region[] {
  const sides = { mine, theirs }
  const hunks = (['mine', 'theirs'] as const)
    .flatMap((side) => diffLines(base, sides[side]).map((hunk) => ({ side, ...hunk })))
    .sort((a, b) => a.from[0] - b.from[0])

  const regions: Region[] = []
  const addOk = (lines: readonly string[]) => {
    if (lines.length === 0) return
    const region = regions.at(-1)
    if (region !== undefined && 'ok' in region) for (const line of lines) region.ok.push(line)
    else regions.push({ ok: [...lines] })
  }

  let at = 0
  /** How many lines each side has more than the base, up to `at`. */
  const shift = { mine: 0, theirs: 0 }
  for (let next = 0; next < hunks.length;) {
    // Changes that touch each other are decided on together.
    const [start] = (hunks[next] as (typeof hunks)[number]).from
    let end = start
    const before = { ...shift }
    const changed = new Set<'mine' | 'theirs'>()
    for (; next < hunks.length; next++) {
      const { side, from, to } = hunks[next] as (typeof hunks)[number]
      if (changed.size > 0 && from[0] > end) break
      end = Math.max(end, from[0] + from[1])
      shift[side] += to[1] - from[1]
      changed.add(side)
    }
    addOk(base.slice(at, start))
    at = end
    const [ofMine, ofTheirs] = (['mine', 'theirs'] as const).map((side) =>
      sides[side].slice(start + before[side], end + shift[side]),
    ) as [string[], string[]]
    if (!changed.has('theirs') || isSame(ofMine, ofTheirs)) addOk(ofMine)
    else if (!changed.has('mine')) addOk(ofTheirs)
    else {
      regions.push({ conflict: { base: base.slice(start, end), mine: ofMine, theirs: ofTheirs } })
    }
  }
  addOk(base.slice(at))
  return regions
}

const isSame = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, i) => line === b[i])
