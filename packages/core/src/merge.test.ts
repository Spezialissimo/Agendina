import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lineEdits, merge3, type MergeResult } from './merge.ts'

const lines = (...ls: string[]) => ls.join('\n')

describe('merge3: examples', () => {
  it('merges edits on different lines of a day note', () => {
    const base = lines('- [ ] Finish report', '- [ ] Call dentist', '', 'Notes:', '')
    const mine = lines('- [ ] Finish report', '- [x] Call dentist', '', 'Notes:', '')
    const theirs = lines('- [ ] Finish report', '- [ ] Call dentist', '', 'Notes:', 'Felt good', '')

    expect(merge3(base, mine, theirs)).toEqual({
      status: 'clean',
      text: lines('- [ ] Finish report', '- [x] Call dentist', '', 'Notes:', 'Felt good', ''),
    })
  })

  it('merges ticks on different rows of the workout table', () => {
    const base = lines(
      '| Exercise | Mo | Tu |',
      '|---|---|---|',
      '| Squat | [ ] | [ ] |',
      '| Bench | [ ] | [ ] |',
    )
    const mine = lines(
      '| Exercise | Mo | Tu |',
      '|---|---|---|',
      '| Squat | [x] | [ ] |',
      '| Bench | [ ] | [ ] |',
    )
    const theirs = lines(
      '| Exercise | Mo | Tu |',
      '|---|---|---|',
      '| Squat | [ ] | [ ] |',
      '| Bench | [ ] | [x] |',
    )

    expect(merge3(base, mine, theirs)).toEqual({
      status: 'clean',
      text: lines(
        '| Exercise | Mo | Tu |',
        '|---|---|---|',
        '| Squat | [x] | [ ] |',
        '| Bench | [ ] | [x] |',
      ),
    })
  })

  it('reports a conflict instead of combining two edits of the same line', () => {
    const base = lines('Goals', '- [ ] Run 5km', 'End')
    const mine = lines('Goals', '- [ ] Run 10km', 'End')
    const theirs = lines('Goals', '- [ ] Run 8km', 'End')

    expect(merge3(base, mine, theirs)).toEqual({
      status: 'conflict',
      chunks: [
        { type: 'ok', lines: ['Goals'] },
        {
          type: 'conflict',
          base: ['- [ ] Run 5km'],
          mine: ['- [ ] Run 10km'],
          theirs: ['- [ ] Run 8km'],
        },
        { type: 'ok', lines: ['End'] },
      ],
    } satisfies MergeResult)
  })

  it('narrows a conflict to the lines both sides changed differently', () => {
    const base = lines('| Squat | [ ] |', '| Bench | [ ] |', '| Row | [ ] |')
    const mine = lines('| Squat | [x] |', '| Bench | [x] |', '| Row | [ ] |')
    const theirs = lines('| Squat | [ ] |', '| Bench | [-] |', '| Row | [x] |')

    expect(merge3(base, mine, theirs)).toEqual({
      status: 'conflict',
      chunks: [
        { type: 'ok', lines: ['| Squat | [x] |'] },
        {
          type: 'conflict',
          base: ['| Bench | [ ] |'],
          mine: ['| Bench | [x] |'],
          theirs: ['| Bench | [-] |'],
        },
        { type: 'ok', lines: ['| Row | [x] |'] },
      ],
    } satisfies MergeResult)
  })

  it('treats the same edit made on both sides as clean', () => {
    const base = lines('- [ ] Squat')
    const both = lines('- [x] Squat')

    expect(merge3(base, both, both)).toEqual({ status: 'clean', text: both })
  })

  it('keeps a deletion on one side when the other side did not touch the line', () => {
    const base = lines('a', 'b', 'c')
    const mine = lines('a', 'c')

    expect(merge3(base, mine, base)).toEqual({ status: 'clean', text: lines('a', 'c') })
  })

  it('conflicts when one side edits a line the other side deleted', () => {
    const base = lines('a', 'b', 'c')
    const mine = lines('a', 'B', 'c')
    const theirs = lines('a', 'c')

    expect(merge3(base, mine, theirs)).toMatchObject({
      status: 'conflict',
      chunks: [{ type: 'ok' }, { type: 'conflict', mine: ['B'], theirs: [] }, { type: 'ok' }],
    })
  })

  it('handles empty notes', () => {
    expect(merge3('', '', '')).toEqual({ status: 'clean', text: '' })
    expect(merge3('', 'hello', '')).toEqual({ status: 'clean', text: 'hello' })
    expect(merge3('', '', 'hello')).toEqual({ status: 'clean', text: 'hello' })
  })

  it('preserves the trailing newline exactly', () => {
    expect(merge3('a\n', 'a\nb\n', 'a\n')).toEqual({ status: 'clean', text: 'a\nb\n' })
    expect(merge3('a', 'a\nb', 'a')).toEqual({ status: 'clean', text: 'a\nb' })
  })

  it('known behaviour of diff3: a line that both sides moved can come out twice', () => {
    // To the merge, each took it out above and added it below; what each added stays.
    expect(merge3('moved\na\nb', 'a\nb\nmoved', 'a\nmoved')).toEqual({
      status: 'clean',
      text: 'a\nmoved\nmoved',
    })
  })
})

// Lines are drawn from a small alphabet so that edits often touch the same lines.
const anyText = fc
  .array(fc.constantFrom('a', 'b', 'c', '- [ ] x', '- [x] x', ''), { maxLength: 12 })
  .map((ls) => ls.join('\n'))

describe('merge3: properties', () => {
  it('returns the other side when one side is unchanged', () => {
    fc.assert(
      fc.property(anyText, anyText, (base, changed) => {
        expect(merge3(base, changed, base)).toEqual({ status: 'clean', text: changed })
        expect(merge3(base, base, changed)).toEqual({ status: 'clean', text: changed })
      }),
    )
  })

  it('returns the edit when both sides made the same edit', () => {
    fc.assert(
      fc.property(anyText, anyText, (base, changed) => {
        expect(merge3(base, changed, changed)).toEqual({ status: 'clean', text: changed })
      }),
    )
  })

  it('never invents lines', () => {
    fc.assert(
      fc.property(anyText, anyText, anyText, (base, mine, theirs) => {
        const known = new Set([...base.split('\n'), ...mine.split('\n'), ...theirs.split('\n')])
        for (const line of outputLines(merge3(base, mine, theirs))) {
          expect(known).toContain(line)
        }
      }),
      { numRuns: 1000 },
    )
  })

  it('is symmetric: swapping the sides swaps mine and theirs', () => {
    fc.assert(
      fc.property(anyText, anyText, anyText, (base, mine, theirs) => {
        expect(merge3(base, theirs, mine)).toEqual(swapSides(merge3(base, mine, theirs)))
      }),
      { numRuns: 1000 },
    )
  })

  it('merges in-place edits of different lines without conflict, even adjacent ones', () => {
    // Ticking checkboxes edits lines in place: the line count never changes.
    const scenario = fc
      .uniqueArray(fc.nat({ max: 99 }), { minLength: 1, maxLength: 10 })
      .chain((ids) =>
        fc.record({
          base: fc.constant(ids.map((id) => `- [ ] task ${id}`)),
          owner: fc.array(fc.constantFrom('none', 'mine', 'theirs'), {
            minLength: ids.length,
            maxLength: ids.length,
          }),
        }),
      )

    fc.assert(
      fc.property(scenario, ({ base, owner }) => {
        const tick = (side: string) =>
          base.map((l, i) => (owner[i] === side ? l.replace('[ ]', '[x]') : l))
        const expected = base.map((l, i) => (owner[i] === 'none' ? l : l.replace('[ ]', '[x]')))

        expect(merge3(base.join('\n'), tick('mine').join('\n'), tick('theirs').join('\n'))).toEqual(
          {
            status: 'clean',
            text: expected.join('\n'),
          },
        )
      }),
    )
  })

  it('merges a row added next to a row ticked on the other side', () => {
    const base = ['| Exercise | Mo |', '|---|---|', '| Squat | [ ] |'].join('\n')
    const ticked = base.replace('| Squat | [ ] |', '| Squat | [x] |')
    const added = `${base}\n| Bench | [ ] |`

    const expected = { status: 'clean', text: `${ticked}\n| Bench | [ ] |` }
    expect(merge3(base, ticked, added)).toEqual(expected)
    expect(merge3(base, added, ticked)).toEqual(expected)
  })

  it('merges lines added around lines edited in place on the other side', () => {
    const scenario = fc
      .uniqueArray(fc.nat({ max: 99 }), { minLength: 1, maxLength: 6 })
      .chain((ids) =>
        fc.record({
          base: fc.constant(ids.map((id) => `- [ ] task ${id}`)),
          ticked: fc.array(fc.boolean(), { minLength: ids.length, maxLength: ids.length }),
          before: fc.uniqueArray(fc.nat({ max: 50 }), { maxLength: 3 }),
          after: fc.uniqueArray(fc.nat({ max: 50 }), { maxLength: 3 }),
        }),
      )

    fc.assert(
      fc.property(scenario, ({ base, ticked, before, after }) => {
        const edited = base.map((l, i) => (ticked[i] === true ? l.replace('[ ]', '[x]') : l))
        const top = before.map((n) => `new above ${n}`)
        const bottom = after.map((n) => `new below ${n}`)
        const grown = [...top, ...base, ...bottom]

        expect(merge3(base.join('\n'), edited.join('\n'), grown.join('\n'))).toEqual({
          status: 'clean',
          text: [...top, ...edited, ...bottom].join('\n'),
        })
      }),
    )
  })

  it('still conflicts when both sides add different lines at the same place', () => {
    expect(merge3('a', 'a\nmine', 'a\ntheirs').status).toBe('conflict')
  })

  it('conflicts when it is unclear which copy of a repeated line was edited', () => {
    // "| [ ] |" was duplicated on one side and ticked on the other: which copy is the original?
    expect(merge3('| [ ] |', '| [x] |', '| [ ] |\n| [ ] |').status).toBe('conflict')
  })

  it.each([
    ['an empty page', '', 'x', 'y\n\nz'],
    ['an empty page, one side ending with a new line', '', 'milk', 'eggs\n'],
    [
      'the same empty line of a page',
      'Goals\n\nNotes',
      'Goals\nrun\nNotes',
      'Goals\nswim\n\nNotes',
    ],
    ['the same two empty lines', 'a\n\n\nb', 'a\nx\ny\nb', 'a\nz\n\n\nb'],
  ])('asks when both sides write on %s: an empty line shows no place', (_, base, mine, theirs) => {
    expect(merge3(base, mine, theirs).status).toBe('conflict')
    expect(merge3(base, theirs, mine).status).toBe('conflict')
  })

  it.each([
    ['', 'milk', 'milk\n\neggs'],
    ['Goals\n\nNotes', 'Goals\nmilk\nNotes', 'Goals\nmilk\n\nNotes'],
  ])('never takes a line twice when one side went on writing (%j)', (base, before, after) => {
    // As when the answer to the first save was lost: the server has it, and gets the rest.
    expect(merge3(base, after, before).status).toBe('conflict')
  })

  it('merges edits separated by an untouched line without conflict', () => {
    // Unique lines keep the diff unambiguous; the separator is never edited.
    const block = (prefix: string) =>
      fc
        .uniqueArray(fc.nat({ max: 50 }), { maxLength: 4 })
        .map((ns) => ns.map((n) => `${prefix}${n}`))

    fc.assert(
      fc.property(
        block('top'),
        block('top-new'),
        block('bottom'),
        block('bottom-new'),
        (top, topNew, bottom, bottomNew) => {
          const base = [...top, 'separator', ...bottom].join('\n')
          const mine = [...topNew, 'separator', ...bottom].join('\n')
          const theirs = [...top, 'separator', ...bottomNew].join('\n')

          expect(merge3(base, mine, theirs)).toEqual({
            status: 'clean',
            text: [...topNew, 'separator', ...bottomNew].join('\n'),
          })
        },
      ),
    )
  })
})

function outputLines(result: MergeResult): string[] {
  if (result.status === 'clean') return result.text.split('\n')
  return result.chunks.flatMap((c) =>
    c.type === 'ok' ? c.lines : [...c.base, ...c.mine, ...c.theirs],
  )
}

function swapSides(result: MergeResult): MergeResult {
  if (result.status === 'clean') return result
  return {
    status: 'conflict',
    chunks: result.chunks.map((c) =>
      c.type === 'ok' ? c : { ...c, mine: c.theirs, theirs: c.mine },
    ),
  }
}

describe('the edits between two texts, line by line', () => {
  const apply = (text: string, edits: ReturnType<typeof lineEdits>) =>
    edits.reduceRight((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text)

  it('leaves the lines between two changes alone', () => {
    expect(lineEdits('a\nb\nc', 'A\nb\nC')).toEqual([
      { from: 0, to: 2, insert: 'A\n' },
      { from: 4, to: 5, insert: 'C' },
    ])
  })

  it('always turns the one text into the other, in order and without overlap', () => {
    const text = fc
      .array(fc.constantFrom('', 'a', 'b', 'ab'), { maxLength: 8 })
      .map((l) => l.join('\n'))
    fc.assert(
      fc.property(text, text, (before, after) => {
        const edits = lineEdits(before, after)
        expect(apply(before, edits)).toBe(after)
        edits.forEach((edit, i) => {
          expect(edit.from).toBeGreaterThanOrEqual(edits[i - 1]?.to ?? 0)
          expect(edit.to).toBeGreaterThanOrEqual(edit.from)
        })
      }),
    )
  })
})
