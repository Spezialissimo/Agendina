import { OPEN_PLANNER, layoutOf, type Drawers, type Layout, type LayoutNode } from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { LayoutSchema } from './layout.ts'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

const calendar = (id: string): LayoutNode => ({ type: 'panel', id, panel: { type: 'calendar' } })
const browser = (id: string): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'notesBrowser' },
})
const pinned = (id: string, noteKey: string): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'pinnedNote', noteKey },
})
const PLAN = '3f2a0000-0000-4000-8000-000000000001'
/** A week strip panel, as the previous release stored it. */
const strip = (id: string) =>
  ({ type: 'panel', id, panel: { type: 'weekStrip' } }) as unknown as LayoutNode

const row = (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
  type: 'split',
  id,
  direction: 'row',
  children: children.map(([node, size]) => ({ node, size })),
})

const accordion = (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
  type: 'accordion',
  id,
  direction: 'column',
  children: children.map(([node, size]) => ({ node, size })),
})

describe('LayoutSchema', () => {
  it('accepts the default layout', () => {
    expect(LayoutSchema.parse(OPEN_PLANNER)).toEqual(OPEN_PLANNER)
  })

  it.each([
    ['a non-positive size', row('r', [note('a', 'day', 0), 0])],
    ['a duplicate id', row('r', [note('a', 'day', 0), 1], [note('a', 'week', 0), 1])],
    ['a split without children', { type: 'split', id: 'r', direction: 'row', children: [] }],
    ['an unknown panel type', { type: 'panel', id: 'p', panel: { type: 'habits' } }],
    [
      'an unknown direction',
      {
        type: 'split',
        id: 'r',
        direction: 'diagonal',
        children: [{ node: note('a', 'day', 0), size: 1 }],
      },
    ],
    ['a fractional offset', note('a', 'day', 0.5)],
    ['only a calendar', calendar('c')],
    ['two calendars', row('r', [calendar('a'), 1], [calendar('b'), 1], [note('d', 'day', 0), 1])],
    [
      'a calendar with a field it does not have',
      {
        type: 'split',
        id: 'r',
        direction: 'row',
        children: [
          { node: { type: 'panel', id: 'c', panel: { type: 'calendar', kind: 'day' } }, size: 1 },
          { node: note('d', 'day', 0), size: 1 },
        ],
      },
    ],
    ['only a notes browser', browser('b')],
    [
      'two notes browsers',
      row('r', [browser('a'), 1], [browser('b'), 1], [note('d', 'day', 0), 1]),
    ],
    [
      'a notes browser with a field it does not have',
      row(
        'r',
        [{ type: 'panel', id: 'b', panel: { type: 'notesBrowser', noteKey: 'root' } } as never, 1],
        [note('d', 'day', 0), 1],
      ),
    ],
    ['only a pinned note', pinned('p', 'root')],
    ...['', 'plan', 'day/2026-12-26', PLAN.toUpperCase()].map((key): [string, LayoutNode] => [
      `a pinned note with the key ${JSON.stringify(key)}`,
      row('r', [pinned('p', key), 1], [note('d', 'day', 0), 1]),
    ]),
    [
      'a pinned note without a key',
      row(
        'r',
        [{ type: 'panel', id: 'p', panel: { type: 'pinnedNote' } } as never, 1],
        [note('d', 'day', 0), 1],
      ),
    ],
    [
      'a pinned note with a field it does not have',
      row(
        'r',
        [
          {
            type: 'panel',
            id: 'p',
            panel: { type: 'pinnedNote', noteKey: 'root', title: 'Notes' },
          } as never,
          1,
        ],
        [note('d', 'day', 0), 1],
      ),
    ],
    ['only a week strip', strip('s')],
    [
      'a week strip with a field it does not have',
      row(
        'r',
        [{ type: 'panel', id: 's', panel: { type: 'weekStrip', offset: 1 } } as never, 1],
        [note('d', 'day', 0), 1],
      ),
    ],
    [
      'no page that can be written in',
      row('r', [note('a', 'day', -1), 1], [note('b', 'week', 1), 1]),
    ],
    ['two editors for the same day', row('r', [note('a', 'day', 0), 1], [note('b', 'day', 0), 1])],
    [
      'the same read-only page twice',
      row('r', [note('a', 'day', 0), 1], [note('b', 'day', 1), 1], [note('c', 'day', 1), 1]),
    ],
    ['not an object', 'open-planner'],
  ])('rejects %s', (_, value) => {
    expect(LayoutSchema.safeParse(layoutOf(value as LayoutNode)).success).toBe(false)
  })

  it.each([
    ['only a day page', note('d', 'day', 0)],
    ['only a week page', note('w', 'week', 0)],
    [
      'a neighbour day next to the focused day',
      row('r', [note('a', 'day', -1), 1], [note('b', 'day', 0), 1]),
    ],
  ])('accepts %s', (_, value) => {
    expect(LayoutSchema.safeParse(layoutOf(value)).success).toBe(true)
  })

  it('accepts a calendar next to a page to write in, and keeps it as it is', () => {
    const layout = row('r', [calendar('c'), 1], [note('d', 'day', 0), 1])

    expect(LayoutSchema.parse(layoutOf(layout))).toEqual(layoutOf(layout))
  })

  it('accepts a notes browser next to a page to write in, and keeps it as it is', () => {
    const layout = layoutOf(row('r', [browser('b'), 1], [note('d', 'day', 0), 1]), {
      right: { node: calendar('c'), size: 0.3, closeOnBlur: false },
    })

    expect(LayoutSchema.parse(layout)).toEqual(layout)
  })

  it('accepts several pinned notes beside a notes browser, and keeps them as they are', () => {
    const layout = layoutOf(
      row('r', [pinned('a', 'root'), 1], [browser('b'), 1], [note('d', 'day', 0), 1]),
      { right: { node: pinned('c', PLAN), size: 0.3, closeOnBlur: false } },
    )

    expect(LayoutSchema.parse(layout)).toEqual(layout)
  })

  it('rejects a note pinned a second time in a drawer', () => {
    const layout = layoutOf(row('r', [pinned('a', PLAN), 1], [note('d', 'day', 0), 1]), {
      left: { node: pinned('b', PLAN), size: 0.3, closeOnBlur: false },
    })

    expect(LayoutSchema.safeParse(layout).error?.issues.map((issue) => issue.message)).toEqual([
      'Invalid layout: duplicate-page',
    ])
  })

  it('rejects a second notes browser in a drawer', () => {
    const layout = layoutOf(row('r', [browser('a'), 1], [note('d', 'day', 0), 1]), {
      left: { node: browser('b'), size: 0.3, closeOnBlur: false },
    })

    expect(LayoutSchema.safeParse(layout).error?.issues.map((issue) => issue.message)).toEqual([
      'Invalid layout: duplicate-page',
    ])
  })

  it('rejects a week strip panel in a layout with the switch', () => {
    const layout = row('r', [strip('s'), 1], [note('d', 'day', 0), 1])

    expect(LayoutSchema.safeParse(layoutOf(layout)).success).toBe(false)
  })

  it('reads a week strip panel stored by the previous release as the switch', () => {
    const main = row('r', [strip('s'), 1], [note('d', 'day', 0), 1])

    expect(LayoutSchema.parse({ main, drawers: {} })).toEqual(layoutOf(note('d', 'day', 0)))
  })

  it('accepts an accordion', () => {
    const layout = row(
      'r',
      [calendar('c'), 1],
      [accordion('acc', [note('d', 'day', 0), 1], [note('w', 'week', 0), 1]), 3],
    )

    expect(LayoutSchema.parse(layoutOf(layout))).toEqual(layoutOf(layout))
  })

  it('keeps which part of an accordion is open at first, also one that is gone', () => {
    const parts = accordion('acc', [note('d', 'day', 0), 1], [note('w', 'week', 0), 1])

    for (const initial of ['w', 'gone']) {
      const layout = layoutOf({ ...parts, initial } as LayoutNode)
      expect(LayoutSchema.parse(layout)).toEqual(layout)
    }
  })

  it('rejects duplicate ids across an accordion', () => {
    const layout = row(
      'r',
      [note('a', 'day', 1), 1],
      [accordion('acc', [note('d', 'day', 0), 1], [note('a', 'week', 0), 1]), 3],
    )

    expect(
      LayoutSchema.safeParse(layoutOf(layout)).error?.issues.map((issue) => issue.message),
    ).toEqual(['Invalid layout: duplicate id "a"'])
  })

  it('says what is wrong with the pages', () => {
    const result = LayoutSchema.safeParse(
      layoutOf(row('r', [note('a', 'day', 1), 1], [note('b', 'day', 1), 1])),
    )

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'Invalid layout: no-editable-page',
      'Invalid layout: duplicate-page',
    ])
  })

  it('names a duplicate id once, even when it is nested', () => {
    const layout = row('outer', [
      row('inner', [note('a', 'day', 0), 1], [note('a', 'day', 1), 1]),
      1,
    ])

    const result = LayoutSchema.safeParse(layoutOf(layout))

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'Invalid layout: duplicate id "a"',
    ])
  })

  describe('drawers', () => {
    const drawer = (node: LayoutNode, size = 0.3) => ({ node, size, closeOnBlur: true })
    const withDrawers = (drawers: unknown): unknown => ({
      weekStrip: true,
      main: note('d', 'day', 0),
      drawers,
    })

    it('reads a layout saved before drawers as a main area without drawers', () => {
      expect(LayoutSchema.parse(OPEN_PLANNER.main)).toEqual({ ...OPEN_PLANNER, weekStrip: false })
    })

    it('accepts a drawer on each side', () => {
      const drawers: Drawers = {
        left: drawer(note('l', 'day', 2)),
        right: drawer(calendar('r')),
      }
      const layout: Layout = layoutOf(note('d', 'day', 0), drawers, false)

      expect(LayoutSchema.parse(layout)).toEqual(layout)
    })

    it('rejects an id used both in the main area and in a drawer', () => {
      const result = LayoutSchema.safeParse(withDrawers({ left: drawer(note('d', 'day', 1)) }))

      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        'Invalid layout: duplicate id "d"',
      ])
    })

    it('rejects a page shown both in the main area and in a drawer', () => {
      const result = LayoutSchema.safeParse(withDrawers({ left: drawer(note('x', 'day', 0)) }))

      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        'Invalid layout: duplicate-page',
      ])
    })

    it.each([
      ['a size below 0.1', { left: drawer(note('x', 'day', 1), 0.05) }],
      ['a size above 0.45', { left: drawer(note('x', 'day', 1), 0.5) }],
      ['a top drawer in a layout with the switch', { top: drawer(note('x', 'day', 1)) }],
      ['an unknown edge', { middle: drawer(note('x', 'day', 1)) }],
    ])('rejects %s', (_, drawers) => {
      expect(LayoutSchema.safeParse(withDrawers(drawers)).success).toBe(false)
    })
  })
})
