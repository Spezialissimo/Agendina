import fc from 'fast-check'
import { diffIndices } from 'node-diff3'
import { describe, expect, it, vi } from 'vitest'
import { diffLines } from './diff3.ts'
import { CLEARLY_LESS_THAN_QUADRATIC, SLOW, growthOf } from './growth.testing.ts'
import { differingRanges, type TextRange, wordsOf } from './wordDiff.ts'

vi.mock('./diff3.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./diff3.ts')>()
  return { ...original, diffLines: vi.fn(original.diffLines) }
})

const marked = (text: string, ranges: TextRange[]) =>
  ranges.map(({ from, to }) => text.slice(from, to))

/** The marked parts of both texts. */
function differ(mine: string, theirs: string) {
  const ranges = differingRanges(mine, theirs)
  return { mine: marked(mine, ranges.mine), theirs: marked(theirs, ranges.theirs) }
}

/** The words of `text` that no range touches. */
const unmarkedWords = (text: string, ranges: TextRange[]) =>
  wordsOf(text)
    .filter((word) => ranges.every((range) => word.to <= range.from || word.from >= range.to))
    .map((word) => word.text)

describe('differingRanges', () => {
  it('marks the differing words only, without the punctuation around them', () => {
    expect(differ('Dinner at eight. Bring it.', 'Dinner at nine. Bring it.')).toEqual({
      mine: ['eight'],
      theirs: ['nine'],
    })
  })

  it('marks words next to each other as one, to the end of their line', () => {
    expect(
      differ(
        'Dinner at eight. Bring the red notebook. And the camera.',
        'Dinner at nine. Bring the red notebook.',
      ),
    ).toEqual({ mine: ['eight', 'And the camera'], theirs: ['nine'] })
    expect(differ('keep these words\nnew one\nnew two', 'keep these words')).toEqual({
      mine: ['new one', 'new two'],
      theirs: [],
    })
  })

  it('marks nothing when hardly any word is the same', () => {
    expect(differ('Buy the milk today', 'Call Anna about a weekend')).toEqual({
      mine: [],
      theirs: [],
    })
  })

  it('marks when a third of the words are the same', () => {
    expect(differ('Run 5km', 'Run 10km')).toEqual({ mine: ['5km'], theirs: ['10km'] })
  })

  it.each([
    ['nothing on one side', 'Run 5km', ''],
    ['punctuation only', 'Dinner at eight.', 'Dinner at eight!'],
    ['spaces only', 'Dinner  at eight', 'Dinner at eight  '],
    ['blank lines only', 'a\n\nb', 'a\nb'],
    ['the case of a ticked box', '- [x] Call', '- [X] Call'],
  ])('marks nothing: %s', (_, mine, theirs) => {
    expect(differ(mine, theirs)).toEqual({ mine: [], theirs: [] })
  })

  it('takes a checkbox as a word: a tick is a difference', () => {
    expect(differ('- [ ] Call Anna', '- [x] Call Anna')).toEqual({
      mine: ['[ ]'],
      theirs: ['[x]'],
    })
    expect(differ('| Squat | [x] | [ ] |', '| Squat | [ ] | [ ] |')).toEqual({
      mine: ['[x]'],
      theirs: ['[ ]'],
    })
  })

  it('separates the cells of a table', () => {
    expect(differ('|Squat|10|fine|', '|Squat|12|fine|')).toEqual({ mine: ['10'], theirs: ['12'] })
  })

  it('compares a table cell by cell, and a list line by line', () => {
    const marked = differingRanges(
      '| Front squat | [x] | [ ] | [ ] |',
      '| Squat | [x] | [x] | [ ] |',
    )

    // The second of the three boxes, not whichever of the equal ones pairs up first.
    expect(marked.mine.map((r) => r.from)).toEqual([2, 22])
    expect(marked.theirs.map((r) => r.from)).toEqual([2, 16])
    expect(differ('- [ ] a\n- [ ] b', '- [x] a\n- [ ] b')).toEqual({
      mine: ['[ ]'],
      theirs: ['[x]'],
    })
  })

  it('knows words of any script, and keeps symbols and emoji', () => {
    expect(differ('Ça va très bien', 'Ça va très mal')).toEqual({
      mine: ['bien'],
      theirs: ['mal'],
    })
    expect(differ('Party tonight 🎉', 'Party tonight 🎂')).toEqual({
      mine: ['🎉'],
      theirs: ['🎂'],
    })
    expect(differ('Ужин в восемь', 'Ужин в девять')).toEqual({
      mine: ['восемь'],
      theirs: ['девять'],
    })
  })

  it('finds the words of a text written without spaces', () => {
    const { mine, theirs } = differ('我们今天晚上八点吃饭。', '我们今天晚上九点吃饭。')
    expect(mine.join('')).toContain('八')
    expect(theirs.join('')).toContain('九')
    for (const part of [...mine, ...theirs]) expect(part.length).toBeLessThanOrEqual(3)
  })

  const word = fc.constantFrom('a', 'run', 'km', '5', 'Anna', 'é', 'не', '🎉', "it's", 'e-mail')
  const gap = fc.constantFrom(' ', '  ', '. ', ', ', '\n', '\n\n', ' | ', ' **', '** ')
  const sentence = fc
    .array(fc.tuple(word, gap), { maxLength: 20 })
    .map((parts) => parts.flat().join(''))

  it('leaves the same words on both sides when the marked ones are taken out', () => {
    fc.assert(
      fc.property(sentence, sentence, (mine, theirs) => {
        const ranges = differingRanges(mine, theirs)
        if (ranges.mine.length === 0 && ranges.theirs.length === 0) return
        const without = (text: string, marks: TextRange[]) =>
          [...marks].reverse().reduce((rest, { from, to }) => {
            return `${rest.slice(0, from)} ${rest.slice(to)}`
          }, text)
        const words = (text: string) => wordsOf(text).map((w) => w.text)
        expect(words(without(mine, ranges.mine))).toEqual(words(without(theirs, ranges.theirs)))
      }),
    )
  })

  const anything = fc.oneof(
    fc.string({ unit: 'grapheme', maxLength: 60 }),
    fc.string({ unit: 'binary', maxLength: 40 }),
    sentence,
    fc
      .array(fc.constantFrom('八', '点', '吃饭', 'ไป', '。', '🎉', ' ', '[x]', '[ ]', '\r\n'))
      .map((parts) => parts.join('')),
  )

  it('returns ranges in order, apart, inside the text and never half a character', () => {
    fc.assert(
      fc.property(anything, anything, (mine, theirs) => {
        const ranges = differingRanges(mine, theirs)
        for (const [text, side] of [
          [mine, ranges.mine],
          [theirs, ranges.theirs],
        ] as const) {
          let end = 0
          for (const { from, to } of side) {
            expect(from).toBeGreaterThanOrEqual(end)
            expect(to).toBeGreaterThan(from)
            expect(to).toBeLessThanOrEqual(text.length)
            for (const at of [from, to]) {
              expect(text.slice(at - 1, at + 1)).not.toMatch(/^[\uD800-\uDBFF][\uDC00-\uDFFF]$/)
            }
            end = to
          }
        }
        expect(unmarkedWords(mine, ranges.mine).length).toBeLessThanOrEqual(wordsOf(mine).length)
      }),
    )
  })

  it('marks what it marks with the diff of node-diff3', { timeout: SLOW }, () => {
    const ours = vi.mocked(diffLines)
    fc.assert(
      fc.property(fc.oneof(fc.tuple(sentence, sentence), fc.tuple(anything, anything)), (texts) => {
        const ranges = differingRanges(...texts)
        ours.mockClear()
        ours.mockImplementationOnce((from, to) =>
          diffIndices([...from], [...to]).map(({ buffer1, buffer2 }) => ({
            from: buffer1,
            to: buffer2,
          })),
        )

        expect(ranges).toEqual(differingRanges(...texts))
        expect(ours).toHaveBeenCalledOnce()
      }),
      { numRuns: 3000 },
    )
  })

  it('does not take much longer than the texts are longer', { timeout: SLOW }, () => {
    const growth = growthOf(100, (lines) => {
      const text = (who: string) =>
        Array.from({ length: lines }, (_, i) => `- [ ] ${who} ${String(i)} of the day`).join('\n')
      const [mine, theirs] = [text('mine'), text('theirs')]
      return () => differingRanges(mine, theirs)
    })
    // Every pair of words is compared, many at once: it grows a little faster than the texts, by 5.
    expect(growth).toBeLessThan(CLEARLY_LESS_THAN_QUADRATIC)
  })
})
