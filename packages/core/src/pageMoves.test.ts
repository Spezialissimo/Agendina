import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ISO_WEEK, addDays } from './calendar.ts'
import {
  OPEN_PLANNER,
  layoutOf,
  resolveLayout,
  type Drawers,
  type Edge,
  type LayoutNode,
  type ResolvedLayout,
} from './layout.ts'
import { anyLayout } from './layoutArbitrary.testing.ts'
import { DRAWER_STRIP_SHARE, pageInDirection, type Direction } from './pageMoves.ts'

const FOCUS = '2026-10-28'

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
const split =
  (direction: 'row' | 'column') =>
  (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
    type: 'split',
    id,
    direction,
    children: children.map(([node, size]) => ({ node, size })),
  })
const row = split('row')
const column = split('column')
const accordion =
  (direction: 'row' | 'column') =>
  (id: string, ...children: LayoutNode[]): LayoutNode => ({
    type: 'accordion',
    id,
    direction,
    children: children.map((node) => ({ node, size: 1 })),
  })

const resolved = (layout: LayoutNode): ResolvedLayout =>
  resolveLayout(layoutOf(layout), FOCUS, ISO_WEEK)

const WEEK = { kind: 'week', key: '2026-10-26' } as const
const TODAY = { kind: 'day', key: '2026-10-28' } as const
const YESTERDAY = { kind: 'day', key: '2026-10-27' } as const
const TOMORROW = { kind: 'day', key: '2026-10-29' } as const

/** The page reached from `from`, as kind and key. */
const move = (
  layout: LayoutNode,
  from: { kind: 'day' | 'week'; key: string } | { panel: string },
  to: Direction,
  open: Record<string, string> = {},
) => {
  return pageOf(pageInDirection(resolved(layout), from, to, open))
}

/** What was found: the day or week, or the panel of the notes browser. */
const pageOf = (found: ReturnType<typeof pageInDirection>) => {
  if (found === undefined) return undefined
  const { panel, view } = found
  return view.type === 'note' ? { kind: view.kind, key: view.key } : { panel }
}

describe('pageInDirection', () => {
  it('moves between the week and the day of Open planner', () => {
    expect(move(OPEN_PLANNER.main, WEEK, 'right')).toEqual(TODAY)
    expect(move(OPEN_PLANNER.main, TODAY, 'left')).toEqual(WEEK)
  })

  it('finds nothing past the edge of the layout', () => {
    expect(move(OPEN_PLANNER.main, WEEK, 'left')).toBeUndefined()
    expect(move(OPEN_PLANNER.main, TODAY, 'right')).toBeUndefined()
    expect(move(OPEN_PLANNER.main, TODAY, 'up')).toBeUndefined()
    expect(move(OPEN_PLANNER.main, TODAY, 'down')).toBeUndefined()
  })

  it('moves up and down in a column', () => {
    const layout = column('pages', [note('week', 'week', 0), 0.4], [note('day', 'day', 0), 0.6])
    expect(move(layout, WEEK, 'down')).toEqual(TODAY)
    expect(move(layout, TODAY, 'up')).toEqual(WEEK)
    expect(move(layout, WEEK, 'right')).toBeUndefined()
  })

  it('goes to a pinned note and back', () => {
    const pinned: LayoutNode = {
      type: 'panel',
      id: 'pinned',
      panel: { type: 'pinnedNote', noteKey: 'plan' },
    }
    const layout = row('pages', [pinned, 0.4], [note('day', 'day', 0), 0.6])

    expect(move(layout, TODAY, 'left')).toEqual({ panel: 'pinned' })
    expect(move(layout, { panel: 'pinned' }, 'right')).toEqual(TODAY)
  })

  it('goes to the nearest page on that side', () => {
    const layout = row(
      'pages',
      [note('yesterday', 'day', -1), 1],
      [note('today', 'day', 0), 1],
      [note('tomorrow', 'day', 1), 1],
    )
    expect(move(layout, YESTERDAY, 'right')).toEqual(TODAY)
    expect(move(layout, TOMORROW, 'left')).toEqual(TODAY)
  })

  it('skips panels without a page to write in, such as the calendar', () => {
    const layout = row(
      'pages',
      [note('week', 'week', 0), 1],
      [calendar('calendar'), 1],
      [note('day', 'day', 0), 1],
    )
    expect(move(layout, WEEK, 'right')).toEqual(TODAY)
    expect(move(layout, TODAY, 'left')).toEqual(WEEK)
  })

  it('goes to the notes browser, and on from it', () => {
    const layout = row(
      'pages',
      [note('week', 'week', 0), 1],
      [browser('browser'), 1],
      [note('day', 'day', 0), 1],
    )
    const BROWSER = { panel: 'browser' }
    expect(move(layout, WEEK, 'right')).toEqual(BROWSER)
    expect(move(layout, TODAY, 'left')).toEqual(BROWSER)
    expect(move(layout, BROWSER, 'left')).toEqual(WEEK)
    expect(move(layout, BROWSER, 'right')).toEqual(TODAY)
    expect(move(layout, BROWSER, 'up')).toBeUndefined()
  })

  it('only goes to pages level with the one it starts from', () => {
    // The week fills the top left; nothing is to the right of it, as the day is below its row.
    const layout = column(
      'pages',
      [row('top', [note('week', 'week', 0), 0.5], [calendar('calendar'), 0.5]), 0.5],
      [row('bottom', [calendar('spacer'), 0.5], [note('day', 'day', 0), 0.5]), 0.5],
    )
    expect(move(layout, WEEK, 'right')).toBeUndefined()
    expect(move(layout, TODAY, 'left')).toBeUndefined()
  })

  it('enters a stack of pages at the one that overlaps it most', () => {
    const stack = (top: number) =>
      row(
        'pages',
        [note('week', 'week', 0), 0.5],
        [
          column('days', [note('yesterday', 'day', -1), top], [note('today', 'day', 0), 1 - top]),
          0.5,
        ],
      )
    expect(move(stack(0.7), WEEK, 'right')).toEqual(YESTERDAY)
    expect(move(stack(0.3), WEEK, 'right')).toEqual(TODAY)
    // Level: the first one, top to bottom.
    expect(move(stack(0.5), WEEK, 'right')).toEqual(YESTERDAY)
    expect(move(stack(0.5), YESTERDAY, 'left')).toEqual(WEEK)
    expect(move(stack(0.5), TODAY, 'left')).toEqual(WEEK)
  })

  it('finds nothing for a page the layout does not show', () => {
    expect(move(OPEN_PLANNER.main, TOMORROW, 'left')).toBeUndefined()
  })

  it('reaches a page in a closed child of an accordion', () => {
    const layout = row(
      'pages',
      [note('day', 'day', 0), 1],
      [accordion('column')('side', note('week', 'week', 0), note('tomorrow', 'day', 1)), 1],
    )
    const open = { side: 'week' }
    expect(move(layout, TODAY, 'right', open)).toEqual(WEEK)
    expect(move(layout, WEEK, 'down', open)).toEqual(TOMORROW)
    expect(move(layout, TOMORROW, 'up', open)).toEqual(WEEK)
  })

  it('moves between children of a side-by-side accordion', () => {
    const layout = accordion('row')('pages', note('today', 'day', 0), note('tomorrow', 'day', 1))
    expect(move(layout, TODAY, 'right', { pages: 'today' })).toEqual(TOMORROW)
    expect(move(layout, TOMORROW, 'left', { pages: 'today' })).toEqual(TODAY)
  })

  it('gives the open child of an accordion most of its length', () => {
    // The open tomorrow is level with nearly all of the week; the closed day only with its bar.
    const layout = row(
      'pages',
      [note('week', 'week', 0), 1],
      [accordion('column')('days', note('today', 'day', 0), note('tomorrow', 'day', 1)), 1],
    )
    expect(move(layout, WEEK, 'right')).toEqual(TODAY)
    expect(move(layout, WEEK, 'right', { days: 'tomorrow' })).toEqual(TOMORROW)
  })

  it('moves the same whatever is stored as open, in layouts without accordions', () => {
    const someIds = Array.from({ length: 10 }, (_, i) => `n${String(i)}`)
    fc.assert(
      fc.property(
        anyLayout({ accordions: false }),
        fc.dictionary(fc.constantFrom(...someIds), fc.constantFrom(...someIds)),
        (layout, open) => {
          // Day n is the nth page of the layout: from each page it shows, in every direction.
          for (let day = 0; day < 20; day++) {
            const from = { kind: 'day' as const, key: addDays(FOCUS, day) }
            for (const direction of ['left', 'right', 'up', 'down'] as const)
              expect(move(layout, from, direction, open)).toEqual(move(layout, from, direction))
          }
        },
      ),
    )
  })

  it('walks a row of pages there and back', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.1, max: 10, noNaN: true }), { minLength: 1, maxLength: 6 }),
        (sizes) => {
          const layout = row(
            'pages',
            ...sizes.map((size, i): [LayoutNode, number] => [
              note(`p${String(i)}`, 'day', i),
              size,
            ]),
          )
          const day = (i: number) => ({ kind: 'day' as const, key: addDays(FOCUS, i) })
          for (let i = 0; i < sizes.length; i++) {
            const right = i + 1 < sizes.length ? day(i + 1) : undefined
            expect(move(layout, day(i), 'right')).toEqual(right)
            if (right !== undefined) expect(move(layout, right, 'left')).toEqual(day(i))
            expect(move(layout, day(i), 'up')).toBeUndefined()
          }
        },
      ),
    )
  })
})

describe('pageInDirection with drawers', () => {
  const drawer = (node: LayoutNode, size = 0.3) => ({ node, size, closeOnBlur: false })
  const DAY_AFTER = { kind: 'day', key: '2026-10-29' } as const
  const WEEK_AFTER = { kind: 'week', key: '2026-11-02' } as const
  const both = (main: LayoutNode, drawers: Drawers) =>
    resolveLayout(layoutOf(main, drawers), FOCUS, ISO_WEEK)
  const go = (
    layout: ResolvedLayout,
    from: { kind: 'day' | 'week'; key: string } | { panel: string },
    to: Direction,
    openDrawers: readonly Edge[] = [],
  ) => {
    return pageOf(pageInDirection(layout, from, to, {}, openDrawers))
  }
  const mainRow = row('main', [note('week', 'week', 0), 0.5], [note('day', 'day', 0), 0.5])

  it('reaches a page in a closed left drawer from the leftmost page', () => {
    const layout = both(mainRow, { left: drawer(note('after', 'day', 1)) })
    expect(go(layout, WEEK, 'left')).toEqual(DAY_AFTER)
    expect(go(layout, DAY_AFTER, 'right')).toEqual(WEEK)
  })

  it('does not reach a closed drawer from a page that is not level with its edge', () => {
    const layout = both(mainRow, { left: drawer(note('after', 'day', 1)) })
    expect(go(layout, TODAY, 'left')).toEqual(WEEK)
    expect(go(layout, WEEK, 'up')).toBeUndefined()
  })

  it('reaches a page in an open drawer, and back into the main area', () => {
    const layout = both(mainRow, { right: drawer(note('after', 'day', 1)) })
    expect(go(layout, TODAY, 'right', ['right'])).toEqual(DAY_AFTER)
    expect(go(layout, DAY_AFTER, 'left', ['right'])).toEqual(TODAY)
  })

  it('gives an open drawer its size, so its page is as wide as the drawer', () => {
    const layout = both(column('main', [note('week', 'week', 0), 1], [note('day', 'day', 0), 1]), {
      right: drawer(column('r', [note('a', 'day', 1), 1], [note('b', 'day', 2), 1])),
    })
    // Level with the upper half of the right drawer: the week page.
    expect(go(layout, DAY_AFTER, 'left', ['right'])).toEqual(WEEK)
  })

  it('gives the drawers the full height of the pages area', () => {
    const layout = both(column('main', [note('week', 'week', 0), 1], [note('day', 'day', 0), 1]), {
      left: drawer(note('beside', 'week', 1)),
    })
    for (const open of [[], ['left']] as Edge[][]) {
      expect(go(layout, WEEK, 'left', open)).toEqual(WEEK_AFTER)
      expect(go(layout, TODAY, 'left', open)).toEqual(WEEK_AFTER)
    }
  })

  it('reaches the notes browser in a closed drawer, and back', () => {
    const layout = both(mainRow, { left: drawer(browser('browser')) })
    expect(go(layout, WEEK, 'left')).toEqual({ panel: 'browser' })
    expect(go(layout, { panel: 'browser' }, 'right', ['left'])).toEqual(WEEK)
  })

  it('has a closed drawer take a thin strip of the pages area', () => {
    expect(DRAWER_STRIP_SHARE).toBe(0.02)
  })

  it('treats a layout without drawers as before', () => {
    expect(go(both(mainRow, {}), WEEK, 'left')).toBeUndefined()
    expect(go(both(mainRow, {}), WEEK, 'right')).toEqual(TODAY)
  })

  it('moves from any page of a drawer layout to a neighbour and back', () => {
    const layout = both(mainRow, {
      left: drawer(note('l', 'day', 1)),
      right: drawer(note('r', 'day', 2)),
    })
    for (const open of [[], ['left'], ['right'], ['left', 'right']] as Edge[][]) {
      expect(go(layout, WEEK, 'left', open)).toEqual(DAY_AFTER)
      expect(go(layout, TODAY, 'right', open)).toEqual({ kind: 'day', key: '2026-10-30' })
    }
  })
})
