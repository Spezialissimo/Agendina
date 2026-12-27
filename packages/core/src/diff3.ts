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

/**
 * The longest common subsequence, as pairs of places (Hunt and McIlroy). `last[k]` is the pair that
 * ends the best one of length `k + 1` so far: the one that ends earliest in `to`.
 */
function longestCommon(from: readonly string[], to: readonly string[]): [number, number][] {
  const places = new Map<string, number[]>()
  to.forEach((line, j) => {
    const known = places.get(line)
    if (known === undefined) places.set(line, [j])
    else known.push(j)
  })

  const pairs: { i: number; j: number; before: number }[] = []
  const last: number[] = []
  let length = 0
  /** Where each in `last` ends in `to`: ascending, and past any place where there is none yet. */
  const ends = new Int32Array(Math.min(from.length, to.length) + 1).fill(to.length)
  for (let i = 0; i < from.length; i++) {
    const js = places.get(from[i] as string)
    if (js === undefined) continue
    // What this line improves is written once it is no longer read for the same line.
    let pendingK = -1
    let pendingJ = -1
    let k = 0
    // A plain loop: a page with many equal lines comes through here millions of times.
    for (let at = 0; at < js.length; at++) {
      const j = js[at] as number
      while ((ends[k] as number) < j) k++
      // `k` is now the first that does not end before `j`.
      if (k === pendingK || ends[k] === j) continue
      const before = k === 0 ? -1 : (last[k - 1] as number)
      if (pendingK !== -1) {
        last[pendingK] = pairs.length - 1
        ends[pendingK] = pendingJ
      }
      pairs.push({ i, j, before })
      pendingK = k
      pendingJ = j
      if (k === length) break
    }
    if (pendingK !== -1) {
      last[pendingK] = pairs.length - 1
      ends[pendingK] = pendingJ
    }
    length = last.length
  }

  const common: [number, number][] = []
  for (let at = last.at(-1) ?? -1; at !== -1;) {
    const { i, j, before } = pairs[at] as (typeof pairs)[number]
    common.push([i, j])
    at = before
  }
  return common.reverse()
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
