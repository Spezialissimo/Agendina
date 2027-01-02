import { merge3, pairsToCompare } from '@agendina/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mayBeStored, withUnanswered } from './unanswered.ts'

vi.mock('@agendina/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@agendina/core')>()
  return { ...core, merge3: vi.fn(core.merge3) }
})

/** The text the server has once each of `sent` arrived, made on `base`. */
function serverAfter(base: string, ...sent: string[]): string {
  return sent.reduce((current, next) => {
    const merged = merge3(base, next, current)
    if (merged.status === 'conflict') throw new Error('a conflict')
    return merged.text
  })
}

/** What the merges asked for so far had to do: lines read, and pairs of lines compared. */
function workDone() {
  const texts = vi.mocked(merge3).mock.calls.map((each) => each.map((text) => text.split('\n')))
  return {
    read: texts.flat().reduce((sum, lines) => sum + lines.length, 0),
    compared: texts.reduce((sum, [base = [], mine = [], theirs = []]) => {
      return sum + pairsToCompare(base, mine) + pairsToCompare(base, theirs)
    }, 0),
  }
}
/** Two merges of a page of 10,000 lines changed at both ends; many more where little changed. */
const expectLittleWork = () => {
  const { read, compared } = workDone()
  expect(compared).toBeLessThan(400_000_000)
  expect(read).toBeLessThan(600_000)
  // Together, as they add up to the time that the app stands still.
  expect(compared + read * 1300).toBeLessThan(300_000_000)
}

/** Paragraphs with empty lines between. */
const paragraphs = (lines: number) =>
  Array.from({ length: lines }, (_, i) => (i % 2 === 0 ? `paragraph ${String(i)}` : ''))
const changed = (lines: readonly string[], changes: Record<number, string>) =>
  lines.map((line, i) => changes[i] ?? line).join('\n')

describe('saves without an answer', () => {
  beforeEach(() => {
    vi.mocked(merge3).mockClear()
  })

  it('are remembered once each, and of very many the first and the latest', () => {
    const texts = Array.from({ length: 100 }, (_, i) => `text ${String(i)}`)
    const kept = [...texts, 'text 99'].reduce<string[]>(withUnanswered, [])

    expect(kept.length).toBeLessThan(30)
    expect(kept[0]).toBe('text 0')
    expect(kept.slice(-3)).toEqual(['text 97', 'text 98', 'text 99'])
  })

  it('are not combined in every way there is, which would take forever', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`)
    const base = lines.join('\n')
    const unanswered = Array.from({ length: 20 }, (_, i) =>
      base.replace(`line ${String(i * 3)}\n`, `mine ${String(i)}\n`),
    )

    expect(mayBeStored(`${base}\nTHEIRS`, { sent: base, unanswered, base })).toBe(false)
    // The same without a line that is only theirs, which tells without combining any.
    expect(mayBeStored(`${base}\nline 7`, { sent: base, unanswered, base })).toBe(false)
    expect(vi.mocked(merge3).mock.calls.length).toBeLessThan(60)
  })

  it('count as what the server has when another device wrote exactly the same', () => {
    const [base, mine] = ['a', 'a\nmine']

    expect(mayBeStored(mine, { sent: `${mine} too`, unanswered: [mine], base })).toBe(true)
    expect(merge3).not.toHaveBeenCalled()
  })

  describe.each([300, 1000, 2000, 10_000])(
    'on a page of %i lines, half of them empty',
    (length) => {
      const page = paragraphs(length)
      const base = page.join('\n')
      const end = length - 2

      it.each<[string, string, string[]]>([
        [
          'typing on in one place, and a line of another device',
          changed([...page, 'THEIRS'], {}),
          [1, 2, 3, 4, 5].map((n) => changed(page, { 2: `typed ${String(n)}` })),
        ],
        [
          'typing on in one place, and an empty line of another device',
          changed([...page, ''], {}),
          [1, 2, 3, 4, 5].map((n) => changed(page, { 2: `typed ${String(n)}` })),
        ],
        [
          'typing all over the page, and an empty line of another device',
          changed([...page, ''], {}),
          Array.from({ length: 20 }, (_, i) =>
            changed(page, { [Math.floor((i * end) / 40) * 2]: `typed ${String(i)}` }),
          ),
        ],
        [
          'the first and the last line changed in each, and another device took one out',
          changed(page.slice(0, -4), {}),
          Array.from({ length: 20 }, (_, i) =>
            changed(page, { 0: `first ${String(i)}`, [end]: `last ${String(i)}` }),
          ),
        ],
      ])('finds out within bounds: %s', (_, theirs, unanswered) => {
        const sent = unanswered.at(-1) ?? ''

        expect(mayBeStored(theirs, { sent, unanswered, base })).toBe(false)

        expectLittleWork()
      })

      it('still finds those that arrived one after the other', () => {
        const one = changed(page, { 20: 'one' })
        const two = changed(page, { 20: 'one', 24: 'two' })
        const three = changed(page, { 28: 'three\n\nand more' })
        const all = serverAfter(base, one, two, three)
        vi.mocked(merge3).mockClear()

        expect(mayBeStored(all, { sent: three, unanswered: [one, two], base })).toBe(true)

        expectLittleWork()
      })
    },
  )

  it('are found on a page of 1000 lines after typing all over it, also what was taken out', () => {
    const page = paragraphs(1000)
    const base = page.join('\n')
    const unanswered = [
      { 998: 'taken out again' },
      { 0: 'one' },
      { 0: 'one', 300: 'two' },
      { 0: 'one', 300: 'two', 500: 'three' },
    ].map((typed) => changed(page, typed))
    const sent = changed(page, { 0: 'one', 300: 'two', 500: 'three', 700: 'four' })
    const stored = serverAfter(base, ...unanswered, sent)
    expect(stored).toContain('taken out again')
    vi.mocked(merge3).mockClear()

    expect(mayBeStored(stored, { sent, unanswered, base })).toBe(true)

    expectLittleWork()
  })

  it.each([2000, 5000, 10_000])('are not searched for long among %i equal lines', (length) => {
    const page = Array.from({ length }, () => '')
    const texts = Array.from({ length: 20 }, (_, i) =>
      changed(page, { 0: `first ${String(i)}`, [length - 1]: `last ${String(i)}` }),
    )

    const own = { sent: texts.at(-1) ?? '', unanswered: texts, base: page.join('\n') }
    expect(mayBeStored(changed(page, { 1: 'first 1' }), own)).toBe(false)

    expectLittleWork()
  })

  it('are not combined at all when a line is in none of them', () => {
    const [base, one, two] = ['a\n\nb', 'a one\n\nb', 'a\n\nb two']

    expect(mayBeStored('a one\n\nTHEIRS', { sent: two, unanswered: [one], base })).toBe(false)

    expect(merge3).not.toHaveBeenCalled()
  })

  it('are not searched for on a long page of equal lines only', () => {
    const page = Array.from({ length: 10_000 }, () => '')
    const texts = Array.from({ length: 20 }, (_, i) => changed(page, { [i * 400]: 'x' }))

    mayBeStored(changed(page, { 1: 'x' }), {
      sent: texts.at(-1) ?? '',
      unanswered: texts,
      base: page.join('\n'),
    })

    expectLittleWork()
  })

  it('are found as the server merges them on a short page, with many equal lines', () => {
    const page = ['', '', 'x', '', '', 'x', '', '']
    const base = page.join('\n')
    const one = ['', '', 'x', 'one', '', '', 'x', '', ''].join('\n')
    const two = ['', '', 'x', '', '', 'x', '', '', '', 'two'].join('\n')
    const stored = serverAfter(base, one, two)

    expect(mayBeStored(stored, { sent: two, unanswered: [one], base })).toBe(true)
  })
})
