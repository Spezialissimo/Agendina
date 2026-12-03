import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ISO_WEEK, US_WEEK, isDayKey } from './calendar.ts'
import * as frame from './layout.ts'
import { layoutProblems } from './layoutEdit.ts'
import {
  MIN_PANE_SIZE,
  MIN_STRIP_SIZE,
  OPEN_PLANNER as OPEN_PLANNER_LAYOUT,
  PHONE_JOURNAL,
  layoutOf,
  resolveNode as resolveLayout,
  type LayoutNode,
  type ResolvedNode,
} from './layout.ts'

// Most of these tests describe one tree of pages (the main area), so the functions that take a
// whole layout are used here on trees: each wraps the tree in a layout without drawers.
const OPEN_PLANNER = OPEN_PLANNER_LAYOUT.main
const setSplitSizes = (tree: LayoutNode, splitId: string, sizes: number[]) =>
  frame.setSplitSizes(layoutOf(tree), splitId, sizes).main
const selectedNote = (node: ResolvedNode, kind: 'day' | 'week') =>
  frame.selectedNote({ main: node, drawers: {} }, kind)

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

const row = (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
  type: 'split',
  id,
  direction: 'row',
  children: children.map(([node, size]) => ({ node, size })),
})

/** Open planner before the week strip became a panel: the week page, then the day page. */
const WEEK_AND_DAY = row('pages', [note('week', 'week', 0), 0.45], [note('day', 'day', 0), 0.55])

const strip = (id: string): LayoutNode => ({ type: 'panel', id, panel: { type: 'weekStrip' } })

const accordion = (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
  type: 'accordion',
  id,
  direction: 'column',
  children: children.map(([node, size]) => ({ node, size })),
})

describe('OPEN_PLANNER', () => {
  it('shows the week strip above the focused week on the left and the focused day on the right, both selected', () => {
    const resolved = resolveLayout(OPEN_PLANNER, '2026-10-24', ISO_WEEK)
    expect(resolved).toMatchObject({
      type: 'split',
      direction: 'column',
      // A low strip at first: its content keeps it as tall as it needs.
      children: [
        { size: 0.1, node: { type: 'panel', view: { type: 'weekStrip', focus: '2026-10-24' } } },
        { size: 0.9 },
      ],
    })
    const pages = resolved.type === 'split' ? resolved.children[1]?.node : undefined
    expect(pages).toEqual({
      type: 'split',
      id: 'pages',
      direction: 'row',
      children: [
        {
          size: 0.45,
          node: {
            type: 'panel',
            id: 'week',
            view: { type: 'note', kind: 'week', key: '2026-10-19', selected: true },
          },
        },
        {
          size: 0.55,
          node: {
            type: 'panel',
            id: 'day',
            view: { type: 'note', kind: 'day', key: '2026-10-24', selected: true },
          },
        },
      ],
    } satisfies ResolvedNode)
  })
})

describe('resolveLayout', () => {
  it('shows neighbour days as pages of their own, not selected', () => {
    const layout = row('r', [note('yesterday', 'day', -1), 1], [note('tomorrow', 'day', 1), 1])

    expect(resolveLayout(layout, '2026-10-19', ISO_WEEK)).toMatchObject({
      children: [
        {
          node: {
            view: { kind: 'day', key: '2026-10-18', selected: false },
          },
        },
        {
          node: {
            view: { kind: 'day', key: '2026-10-20', selected: false },
          },
        },
      ],
    })
  })

  it('gives the week strip the focused day, to show its week', () => {
    const layout: LayoutNode = {
      type: 'split',
      id: 'c',
      direction: 'column',
      children: [
        { node: strip('s'), size: 1 },
        { node: note('d', 'day', 0), size: 1 },
      ],
    }

    const resolved = resolveLayout(layout, '2026-10-24', ISO_WEEK)

    expect(resolved).toMatchObject({
      children: [
        { node: { type: 'panel', id: 's', view: { type: 'weekStrip', focus: '2026-10-24' } } },
        {},
      ],
    })
    // The strip is not a page to write in.
    expect(selectedNote(resolved, 'week')).toBeUndefined()
  })

  it('gives a calendar the focused day, to show its month', () => {
    const layout = row(
      'r',
      [{ type: 'panel', id: 'c', panel: { type: 'calendar' } }, 1],
      [note('d', 'day', 0), 1],
    )

    const resolved = resolveLayout(layout, '2026-10-24', ISO_WEEK)

    expect(resolved).toMatchObject({
      children: [
        { node: { type: 'panel', id: 'c', view: { type: 'calendar', focus: '2026-10-24' } } },
        { node: { view: { type: 'note', kind: 'day', key: '2026-10-24' } } },
      ],
    })
    // A calendar is not a page to write in.
    expect(selectedNote(resolved, 'day')).toMatchObject({ key: '2026-10-24' })
    expect(selectedNote(resolved, 'week')).toBeUndefined()
  })

  it('finds the selected page of a kind among its neighbours', () => {
    const layout = row('r', [note('yesterday', 'day', -1), 1], [note('today', 'day', 0), 1])

    expect(selectedNote(resolveLayout(layout, '2026-10-24', ISO_WEEK), 'day')).toMatchObject({
      key: '2026-10-24',
    })
  })

  it('keys week notes by the first day of the week, following the week rule', () => {
    const layout = row('r', [note('week', 'week', 0), 1])

    expect(resolveLayout(layout, '2026-10-24', ISO_WEEK)).toMatchObject({
      children: [{ node: { view: { key: '2026-10-19' } } }],
    })
    expect(resolveLayout(layout, '2026-10-24', US_WEEK)).toMatchObject({
      children: [{ node: { view: { key: '2026-10-18' } } }],
    })
  })

  it('shows the week a whole number of weeks away for a neighbour week', () => {
    const layout = row('r', [note('next', 'week', 1), 1])

    expect(resolveLayout(layout, '2026-12-30', ISO_WEEK)).toMatchObject({
      children: [{ node: { view: { key: '2027-01-04', selected: false } } }],
    })
  })

  it('resolves nested splits and keeps their structure', () => {
    const layout: LayoutNode = row('outer', [
      {
        type: 'split',
        id: 'inner',
        direction: 'column',
        children: [{ node: note('a', 'day', 0), size: 2 }],
      },
      1,
    ])

    expect(resolveLayout(layout, '2026-10-24', ISO_WEEK)).toEqual({
      type: 'split',
      id: 'outer',
      direction: 'row',
      children: [
        {
          size: 1,
          node: {
            type: 'split',
            id: 'inner',
            direction: 'column',
            children: [
              {
                size: 2,
                node: {
                  type: 'panel',
                  id: 'a',
                  view: { type: 'note', kind: 'day', key: '2026-10-24', selected: true },
                },
              },
            ],
          },
        },
      ],
    })
  })

  it('always produces valid note keys, and only offset 0 is selected', () => {
    const anyDay = fc
      .date({
        min: new Date(Date.UTC(1950, 0, 1)),
        max: new Date(Date.UTC(2150, 11, 31)),
        noInvalidDate: true,
      })
      .map((d) => d.toISOString().slice(0, 10))

    fc.assert(
      fc.property(
        anyDay,
        fc.constantFrom('day' as const, 'week' as const),
        fc.integer({ min: -60, max: 60 }),
        (day, kind, offset) => {
          const resolved = resolveLayout(row('r', [note('p', kind, offset), 1]), day, ISO_WEEK)
          const first = resolved.type === 'split' ? resolved.children[0]?.node : undefined
          const view =
            first?.type === 'panel' && first.view.type === 'note' ? first.view : undefined

          expect(view !== undefined && isDayKey(view.key)).toBe(true)
          expect(view?.selected).toBe(offset === 0)
        },
      ),
    )
  })
})

describe('PHONE_JOURNAL', () => {
  const anyDay = fc
    .date({
      min: new Date(Date.UTC(1950, 0, 1)),
      max: new Date(Date.UTC(2150, 11, 31)),
      noInvalidDate: true,
    })
    .map((d) => d.toISOString().slice(0, 10))

  it('resolves for any focus day and week rule, with a day page and a week page to write in', () => {
    fc.assert(
      fc.property(anyDay, fc.constantFrom(ISO_WEEK, US_WEEK), (day, rule) => {
        const resolved = frame.resolveLayout(PHONE_JOURNAL, day, rule)

        expect(layoutProblems(PHONE_JOURNAL)).toEqual([])
        expect(frame.selectedNote(resolved, 'day')?.key).toBe(day)
        const week = frame.selectedNote(resolved, 'week')
        expect(week !== undefined && isDayKey(week.key)).toBe(true)
      }),
    )
  })

  it('keeps the week strip above an accordion of the day and the week, with no drawers', () => {
    expect(PHONE_JOURNAL.drawers).toEqual({})
    expect(PHONE_JOURNAL.main).toEqual({
      type: 'split',
      id: 'phone-journal',
      direction: 'column',
      children: [
        // Only as tall as its content: the pages get the rest.
        {
          size: MIN_STRIP_SIZE,
          node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } },
        },
        {
          size: 1 - MIN_STRIP_SIZE,
          node: {
            type: 'accordion',
            id: 'phone-pages',
            direction: 'column',
            children: [
              {
                size: 0.5,
                node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
              },
              {
                size: 0.5,
                node: {
                  type: 'panel',
                  id: 'week',
                  panel: { type: 'note', kind: 'week', offset: 0 },
                },
              },
            ],
          },
        },
      ],
    })
  })
})

describe('accordions', () => {
  const layout = accordion('acc', [note('day', 'day', 0), 0.5], [note('week', 'week', 0), 0.5])

  it('resolves the pages inside an accordion', () => {
    const resolved = resolveLayout(layout, '2026-10-28', ISO_WEEK)

    expect(resolved).toEqual({
      type: 'accordion',
      id: 'acc',
      direction: 'column',
      children: [
        {
          size: 0.5,
          node: {
            type: 'panel',
            id: 'day',
            view: { type: 'note', kind: 'day', key: '2026-10-28', selected: true },
          },
        },
        {
          size: 0.5,
          node: {
            type: 'panel',
            id: 'week',
            view: { type: 'note', kind: 'week', key: '2026-10-26', selected: true },
          },
        },
      ],
    })
    expect(selectedNote(resolved, 'week')).toMatchObject({ kind: 'week', key: '2026-10-26' })
  })

  it('has no splitter sizes to set in an accordion', () => {
    expect(() => setSplitSizes(layout, 'acc', [0.5, 0.5])).toThrow('Layout has no split "acc"')
  })
})

describe('setSplitSizes', () => {
  it('stores the new sizes as fractions of the split', () => {
    const updated = setSplitSizes(WEEK_AND_DAY, 'pages', [3, 1])

    expect(updated).toMatchObject({ children: [{ size: 0.75 }, { size: 0.25 }] })
  })

  it('never lets a pane shrink below the minimum size', () => {
    const updated = setSplitSizes(WEEK_AND_DAY, 'pages', [0.99, 0.01])

    expect(updated).toMatchObject({
      children: [{ size: 1 - MIN_PANE_SIZE }, { size: MIN_PANE_SIZE }],
    })
  })

  it('always produces fractions that add up to 1, each at least the minimum', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1000, noNaN: true }), { minLength: 1, maxLength: 6 }),
        (sizes) => {
          const layout = row(
            'r',
            ...sizes.map((_, i): [LayoutNode, number] => [note(`p${i}`, 'day', i), 1]),
          )

          const updated = setSplitSizes(layout, 'r', sizes)
          const fractions = updated.type === 'split' ? updated.children.map((c) => c.size) : []

          expect(fractions.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
          const minimum = Math.min(MIN_PANE_SIZE, 1 / sizes.length)
          for (const f of fractions) expect(f).toBeGreaterThanOrEqual(minimum - 1e-9)
        },
      ),
      { numRuns: 1000 },
    )
  })

  it('keeps the requested sizes of a split of more pages than the minimums fit', () => {
    const seven = row(
      'r',
      ...[0, 1, 2, 3, 4, 5, 6].map((i): [LayoutNode, number] => [note(`p${i}`, 'day', i), 1]),
    )
    const sizesOf = (layout: LayoutNode) =>
      layout.type === 'split' ? layout.children.map((c) => c.size) : []

    const resized = sizesOf(setSplitSizes(seven, 'r', [4, 1, 1, 1, 1, 1, 1]))
    const squeezed = sizesOf(setSplitSizes(seven, 'r', [0.94, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01]))

    const expectClose = (actual: number[], expected: number[]) => {
      expect(actual).toHaveLength(expected.length)
      actual.forEach((size, i) => {
        expect(size).toBeCloseTo(expected[i] as number, 9)
      })
    }
    expectClose(resized, [0.4, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1])
    // Seven minimums of a page do not fit, so each page may shrink to 1 / 14.
    expectClose(squeezed, [8 / 14, 1 / 14, 1 / 14, 1 / 14, 1 / 14, 1 / 14, 1 / 14])
  })

  it('keeps any number of panes at or above their floor and in proportion, adding up to 1', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            strip: fc.boolean(),
            size: fc.double({ min: 1e-6, max: 1000, noNaN: true }),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (panes) => {
          const layout = row(
            'r',
            ...panes.map(({ strip: isStrip }, i): [LayoutNode, number] => [
              isStrip ? strip(`s${i}`) : note(`p${i}`, 'day', i),
              1,
            ]),
          )

          const updated = setSplitSizes(
            layout,
            'r',
            panes.map((p) => p.size),
          )
          const fractions = updated.type === 'split' ? updated.children.map((c) => c.size) : []

          expect(fractions.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
          const minimums = panes.map((p) => (p.strip ? MIN_STRIP_SIZE : MIN_PANE_SIZE))
          const fit = minimums.reduce((a, b) => a + b, 0) < 1
          const floors = minimums.map((m) => (fit ? m : Math.min(m, 1 / (2 * panes.length))))
          fractions.forEach((f, i) => {
            expect(f).toBeGreaterThanOrEqual((floors[i] as number) - 1e-9)
          })
          // Panes above their floor keep the proportions asked for.
          const free = fractions
            .map((f, i) => ({
              f,
              size: (panes[i] as { size: number }).size,
              floor: floors[i] as number,
            }))
            .filter(({ f, floor }) => f > floor + 1e-9)
          for (const a of free) {
            for (const b of free) {
              expect(a.f / a.size / (b.f / b.size)).toBeCloseTo(1, 6)
            }
          }
        },
      ),
      { numRuns: 1000 },
    )
  })

  it('updates nested splits without changing the original layout', () => {
    const original = row('outer', [
      {
        type: 'split',
        id: 'inner',
        direction: 'column',
        children: [
          { node: note('a', 'day', 0), size: 1 },
          { node: note('b', 'day', 1), size: 1 },
        ],
      },
      1,
    ])
    const snapshot = structuredClone(original)

    const updated = setSplitSizes(original, 'inner', [1, 3])

    expect(updated).toMatchObject({
      children: [{ node: { children: [{ size: 0.25 }, { size: 0.75 }] } }],
    })
    expect(original).toEqual(snapshot)
  })

  it('lets a week strip be smaller than a page, as its content keeps it readable', () => {
    const layout: LayoutNode = {
      type: 'split',
      id: 'c',
      direction: 'column',
      children: [
        { node: strip('s'), size: 0.1 },
        { node: note('d', 'day', 0), size: 0.9 },
      ],
    }

    expect(setSplitSizes(layout, 'c', [0.001, 0.999])).toMatchObject({
      children: [{ size: MIN_STRIP_SIZE }, { size: 1 - MIN_STRIP_SIZE }],
    })
    // The page beside it keeps the minimum of a page.
    expect(setSplitSizes(layout, 'c', [0.99, 0.01])).toMatchObject({
      children: [{ size: 1 - MIN_PANE_SIZE }, { size: MIN_PANE_SIZE }],
    })
  })

  it('resizes a week strip like a page, lying across or standing beside pages', () => {
    const across: LayoutNode = {
      type: 'split',
      id: 'c',
      direction: 'column',
      children: [
        { node: strip('s'), size: 0.1 },
        { node: note('d', 'day', 0), size: 0.9 },
      ],
    }
    const beside = row('r', [strip('s'), 1], [note('d', 'day', 0), 3])

    expect(setSplitSizes(across, 'c', [1, 3])).toMatchObject({
      children: [{ size: 0.25 }, { size: 0.75 }],
    })
    expect(setSplitSizes(beside, 'r', [1, 1])).toMatchObject({
      children: [{ size: 0.5 }, { size: 0.5 }],
    })
  })

  it('rejects an unknown split or the wrong number of sizes', () => {
    expect(() => setSplitSizes(WEEK_AND_DAY, 'nope', [1, 1])).toThrow(/split "nope"/)
    expect(() => setSplitSizes(WEEK_AND_DAY, 'pages', [1, 1, 1])).toThrow(/2 sizes/)
  })
})

describe('selectedNote', () => {
  const rule = ISO_WEEK

  it('finds the selected page of a kind', () => {
    const layout = resolveLayout(WEEK_AND_DAY, '2026-10-28', rule)
    expect(selectedNote(layout, 'week')).toMatchObject({ kind: 'week', key: '2026-10-26' })
    expect(selectedNote(layout, 'day')).toMatchObject({ kind: 'day', key: '2026-10-28' })
  })

  it('ignores neighbours and kinds the layout does not show', () => {
    const layout = resolveLayout(
      row('r', [note('prev', 'day', -1), 1], [note('w', 'week', 1), 1]),
      '2026-10-28',
      rule,
    )
    expect(selectedNote(layout, 'day')).toBeUndefined()
    expect(selectedNote(layout, 'week')).toBeUndefined()
  })
})

describe('a layout with drawers', () => {
  const drawer = (node: LayoutNode, size = 0.3) => ({ node, size, closeOnBlur: true })
  const withDrawers = layoutOf(note('main', 'day', 0), {
    bottom: drawer(row('b', [note('bw', 'week', 0), 1], [note('bd', 'day', 1), 1])),
    left: drawer(note('l', 'day', -1), 0.2),
  })

  it('lists the main area, then the drawers top, left, right, bottom', () => {
    const all = layoutOf(note('m', 'day', 0), {
      bottom: drawer(note('b', 'day', 1)),
      right: drawer(note('r', 'day', 2)),
      left: drawer(note('l', 'day', 3)),
      top: drawer(note('t', 'day', 4)),
    })

    expect(frame.treesOf(all).map((tree) => tree.id)).toEqual(['m', 't', 'l', 'r', 'b'])
  })

  it('resolves every area, keeping each drawer size and close setting', () => {
    const resolved = frame.resolveLayout(withDrawers, '2026-10-24', ISO_WEEK)

    expect(resolved.main).toMatchObject({ id: 'main', view: { key: '2026-10-24' } })
    expect(resolved.drawers.left).toMatchObject({
      size: 0.2,
      closeOnBlur: true,
      node: { id: 'l', view: { key: '2026-10-23' } },
    })
    expect(resolved.drawers.bottom?.node).toMatchObject({ type: 'split', id: 'b' })
    expect(resolved.drawers.top).toBeUndefined()
  })

  it('resizes a split inside a drawer', () => {
    const resized = frame.setSplitSizes(withDrawers, 'b', [3, 1])

    expect(resized.drawers.bottom?.node).toMatchObject({
      children: [{ size: 0.75 }, { size: 0.25 }],
    })
    expect(resized.main).toEqual(withDrawers.main)
  })

  it('finds the selected page in a drawer when the main area has none', () => {
    const layout = layoutOf(note('m', 'day', 1), { left: drawer(note('w', 'week', 0)) })
    const resolved = frame.resolveLayout(layout, '2026-10-28', ISO_WEEK)

    expect(frame.selectedNote(resolved, 'week')).toMatchObject({ key: '2026-10-26' })
  })
})
