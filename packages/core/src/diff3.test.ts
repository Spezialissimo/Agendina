import fc from 'fast-check'
import { diff3Merge, diffIndices } from 'node-diff3'
import { describe, expect, it } from 'vitest'
import { diff3, diffLines } from './diff3.ts'
import { CLEARLY_LESS_THAN_QUADRATIC, SLOW, growthOf } from './growth.testing.ts'
import { lineEdits, merge3 } from './merge.ts'

/** Few different lines, so that many can be paired in several ways, and some that are there once. */
const anyLines = (maxLength: number) =>
  fc
    .array(fc.constantFrom('', '', '', 'a', 'b', '- [ ]', '__proto__'), { maxLength })
    .chain((lines) =>
      fc
        .array(fc.nat({ max: maxLength }), { maxLength: 6 })
        .map((places) => lines.map((line, i) => (places.includes(i) ? `only ${String(i)}` : line))),
    )

/** `base` with some lines changed, added or taken out. */
const changesTo = (base: readonly string[]) =>
  fc
    .array(
      fc.record({
        at: fc.nat({ max: base.length }),
        remove: fc.nat({ max: 3 }),
        insert: fc.array(fc.constantFrom('', 'a', 'b', 'new', 'newer'), { maxLength: 3 }),
      }),
      { maxLength: 4 },
    )
    .map((changes) =>
      changes.reduce<string[]>(
        (lines, { at, remove, insert }) => lines.toSpliced(at, remove, ...insert),
        [...base],
      ),
    )

const anyMerge = fc.oneof(
  fc
    .integer({ min: 0, max: 40 })
    .chain((length) =>
      anyLines(length).chain((base) =>
        fc.tuple(fc.constant(base), changesTo(base), changesTo(base)),
      ),
    ),
  fc.tuple(anyLines(8), anyLines(8), anyLines(8)),
)

describe('the diff of lines gives what node-diff3 gives', () => {
  it('for two texts', { timeout: SLOW }, () => {
    fc.assert(
      fc.property(anyMerge, ([from, to]) => {
        expect(diffLines(from, to)).toEqual(
          diffIndices(from, to).map(({ buffer1, buffer2 }) => ({ from: buffer1, to: buffer2 })),
        )
      }),
      { numRuns: 3000 },
    )
  })

  it('for a merge', { timeout: SLOW }, () => {
    fc.assert(
      fc.property(anyMerge, ([base, mine, theirs]) => {
        expect(diff3(base, mine, theirs)).toEqual(
          diff3Merge(mine, base, theirs).map(({ ok, conflict }) =>
            conflict === undefined
              ? { ok }
              : { conflict: { base: conflict.o, mine: conflict.a, theirs: conflict.b } },
          ),
        )
      }),
      { numRuns: 3000 },
    )
  })
})

describe('on a long page of paragraphs with empty lines between', () => {
  const page = (lines: number) =>
    Array.from({ length: lines }, (_, i) => (i % 2 === 0 ? `paragraph ${String(i)}` : ''))
  const edited = (lines: string[], place: number, text: string) =>
    lines.with(Math.floor((lines.length * place) / 2) * 2, text).join('\n')

  it('a merge does not take much longer than the page is longer', { timeout: SLOW }, () => {
    const growth = growthOf(1000, (length) => {
      const lines = page(length)
      const [mine, theirs] = [edited(lines, 0.1, 'mine'), edited(lines, 0.9, 'theirs')]
      return () => merge3(lines.join('\n'), mine, theirs)
    })
    expect(growth).toBeLessThan(CLEARLY_LESS_THAN_QUADRATIC)
  })

  it.each([0.1, 0.95])(
    'nor do the edits between two texts, %f down the page',
    { timeout: SLOW },
    (place) => {
      const growth = growthOf(1000, (length) => {
        const lines = page(length)
        return () => lineEdits(lines.join('\n'), edited(lines, place, 'changed'))
      })
      expect(growth).toBeLessThan(CLEARLY_LESS_THAN_QUADRATIC)
    },
  )
})
