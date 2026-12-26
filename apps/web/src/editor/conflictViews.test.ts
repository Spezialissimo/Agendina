import { differingRanges, type MergeChunk } from '@agendina/core'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { conflictViews, resolvedText, type Choice, type View } from './conflictViews.ts'

const ok = (...lines: string[]): MergeChunk => ({ type: 'ok', lines })
const clash = (mine: string[], theirs: string[]): MergeChunk => ({
  type: 'conflict',
  base: ['base'],
  mine,
  theirs,
})

const shown = (view: View) => view.text.slice(view.part.from, view.part.to)

function views(chunks: MergeChunk[]) {
  return conflictViews(chunks).map((item) =>
    item.type === 'context'
      ? { context: shown(item.view), in: item.view.text }
      : {
          mine: item.mine && { shown: shown(item.mine), in: item.mine.text },
          theirs: item.theirs && { shown: shown(item.theirs), in: item.theirs.text },
          note: item.note,
        },
  )
}

const HEAD = '| Exercise | Mo |'
const RULE = '|---|---|'

describe('conflictViews', () => {
  it('shows each part of the page inside the whole of it, so that it reads as on the page', () => {
    const chunks = [
      ok(HEAD, RULE),
      clash(['| Squat | [x] |'], ['| Front squat | [ ] |']),
      ok('| Row | [ ] |'),
    ]
    const mine = `${HEAD}\n${RULE}\n| Squat | [x] |\n| Row | [ ] |`

    expect(views(chunks)).toEqual([
      { context: `${HEAD}\n${RULE}`, in: mine },
      {
        mine: { shown: '| Squat | [x] |', in: mine },
        theirs: {
          shown: '| Front squat | [ ] |',
          in: `${HEAD}\n${RULE}\n| Front squat | [ ] |\n| Row | [ ] |`,
        },
        note: undefined,
      },
      { context: '| Row | [ ] |', in: mine },
    ])
  })

  it('reads the lines around a clash with the other version where mine removed the lines', () => {
    const [before, middle] = views([ok('a'), clash([], ['b']), ok('c')])

    expect(before).toEqual({ context: 'a', in: 'a\nb\nc' })
    expect(middle).toMatchObject({ mine: null, theirs: { shown: 'b', in: 'a\nb\nc' } })
  })

  it('tells where the other clashes are, for the lines around them', () => {
    const [context] = conflictViews([ok('a'), clash(['b'], ['c']), ok('d'), clash(['e'], ['f'])])

    expect(context).toMatchObject({
      view: {
        part: {
          open: [
            { from: 2, to: 3 },
            { from: 6, to: 7 },
          ],
        },
      },
    })
  })

  it('marks the words that differ, where they are in the page', () => {
    const [, item] = conflictViews([ok('# Today'), clash(['at eight.'], ['at nine.']), ok('end')])
    if (item?.type !== 'clash' || item.mine === null || item.theirs === null) throw new Error()

    const marked = (view: View) => view.marks.map((m) => view.text.slice(m.from, m.to))
    expect(marked(item.mine)).toEqual(['eight'])
    expect(marked(item.theirs)).toEqual(['nine'])
  })

  const SPACES = 'The only difference is in spaces or blank lines.'
  const ALIGNMENT = 'The only difference is in how table columns are aligned.'

  it.each([
    ['spaces', ['a  b '], ['a b'], SPACES],
    ['an indent', ['  - a'], ['- a'], SPACES],
    ['blank lines', ['a', '', 'b'], ['a', 'b'], SPACES],
    ['removed or blank', [], ['', ''], SPACES],
    ['the padding of a table', ['|a|b|', '|-|-|'], ['| a | b |', '| --- | --- |'], SPACES],
    ['the alignment of a table', ['|:--|--:|'], ['|---|---|'], ALIGNMENT],
    ['a word', ['a b'], ['a c'], undefined],
    ['joined words', ['a b'], ['ab'], undefined],
    ['punctuation', ['a.'], ['a!'], undefined],
    ['a longer rule', ['---'], ['----'], undefined],
  ])('says when nothing shows the difference: %s', (_, mine, theirs, note) => {
    expect(conflictViews([clash(mine, theirs)])[0]).toHaveProperty('note', note)
  })

  const line = fc.constantFrom('', 'a', '- [ ] b', '  c', '| d | e |', '|---|---|', '```', 'f\r')
  const lines = fc.array(line, { maxLength: 3 })
  const chunks = fc.array(
    fc.oneof(
      lines.filter((l) => l.length > 0).map((l) => ok(...l)),
      fc.tuple(lines, lines).map(([mine, theirs]) => clash(mine, theirs)),
    ),
    { maxLength: 6 },
  )

  it('shows exactly the lines of each part, with marks inside them', () => {
    fc.assert(
      fc.property(chunks, (all) => {
        conflictViews(all).forEach((item, i) => {
          const chunk = all[i] as MergeChunk
          const check = (view: View | null, expected: string[]) => {
            if (view === null) {
              expect(expected).toEqual([])
              return
            }
            expect(shown(view)).toBe(expected.join('\n'))
            for (const { from, to } of view.marks) {
              expect(from).toBeGreaterThanOrEqual(view.part.from)
              expect(to).toBeLessThanOrEqual(view.part.to)
            }
          }
          if (item.type === 'context') {
            check(item.view, chunk.type === 'ok' ? chunk.lines : [])
          } else if (chunk.type === 'conflict') {
            check(item.mine, chunk.mine)
            check(item.theirs, chunk.theirs)
            const { mine, theirs } = differingRanges(chunk.mine.join('\n'), chunk.theirs.join('\n'))
            expect(item.mine?.marks.length ?? 0).toBe(mine.length)
            expect(item.theirs?.marks.length ?? 0).toBe(theirs.length)
          }
        })
      }),
    )
  })

  it('saves the chosen lines and the lines around them, byte for byte', () => {
    const all = [
      ok('a  \r', ''),
      clash(['b\r'], ['c ']),
      ok('d'),
      clash([], ['e']),
      clash(['f'], ['g']),
      ok(''),
    ]
    const saved = (choices: Choice[]) => resolvedText(all, choices)

    expect(saved(['mine', 'mine', 'theirs'])).toBe('a  \r\n\nb\r\nd\ng\n')
    expect(saved(['theirs', 'theirs', 'mine'])).toBe('a  \r\n\nc \nd\ne\nf\n')
    expect(saved(['both', 'both', 'both'])).toBe('a  \r\n\nb\r\nc \nd\ne\nf\ng\n')
  })
})
