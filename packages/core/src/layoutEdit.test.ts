import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ISO_WEEK, US_WEEK } from './calendar.ts'
import {
  MIN_PANE_SIZE,
  OPEN_PLANNER as OPEN_PLANNER_LAYOUT,
  layoutOf,
  resolveNode,
  type GroupNode,
  treesOf,
  type Layout,
  type LayoutNode,
} from './layout.ts'
import { addDrawer, areaOf } from './drawers.ts'
import * as edit from './layoutEdit.ts'
import { anyLayoutWithDrawers } from './layoutArbitrary.testing.ts'

// These tests describe the editing of one tree of pages (the main area), so the operations are
// used here on trees: each wraps the tree in a layout without drawers and unwraps the result.
const OPEN_PLANNER = OPEN_PLANNER_LAYOUT.main
const layoutProblems = (tree: LayoutNode) => edit.layoutProblems(layoutOf(tree))
const panelsOf = (tree: LayoutNode) => edit.panelsOf(layoutOf(tree))
const addPanel = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.addPanel> extends [unknown, ...infer R] ? R : never
) => edit.addPanel(layoutOf(tree), ...args).main
const arrangeGroup = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.arrangeGroup> extends [unknown, ...infer R] ? R : never
) => edit.arrangeGroup(layoutOf(tree), ...args).main
const movePanel = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.movePanel> extends [unknown, ...infer R] ? R : never
) => edit.movePanel(layoutOf(tree), ...args).main
const removePanel = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.removePanel> extends [unknown, ...infer R] ? R : never
) => edit.removePanel(layoutOf(tree), ...args).main
const setPanelContent = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.setPanelContent> extends [unknown, ...infer R] ? R : never
) => edit.setPanelContent(layoutOf(tree), ...args).main
const shiftPanel = (
  tree: LayoutNode,
  ...args: Parameters<typeof edit.shiftPanel> extends [unknown, ...infer R] ? R : never
) => edit.shiftPanel(layoutOf(tree), ...args).main

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

const split = (
  id: string,
  direction: 'row' | 'column',
  ...children: [LayoutNode, number][]
): LayoutNode => ({
  type: 'split',
  id,
  direction,
  children: children.map(([node, size]) => ({ node, size })),
})

const accordion = (
  id: string,
  direction: 'row' | 'column',
  ...children: [LayoutNode, number][]
): LayoutNode => ({
  type: 'accordion',
  id,
  direction,
  children: children.map(([node, size]) => ({ node, size })),
})

/** The pages a layout shows, in reading order, e.g. `['week 0', 'day 0']`. */
const pages = (layout: LayoutNode) =>
  panelsOf(layout).map(({ panel }) =>
    panel.type === 'note'
      ? `${panel.kind} ${String(panel.offset)}`
      : panel.type === 'pinnedNote'
        ? `pinned ${panel.noteKey}`
        : panel.type,
  )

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
/** The week page, then the day page. */
const WEEK_AND_DAY = split(
  'pages',
  'row',
  [note('week', 'week', 0), 0.45],
  [note('day', 'day', 0), 0.55],
)

/**
 * The smallest a page of a split may become (`setSplitSizes`): the usual minimum, or less when the
 * minimums of all the pages do not fit (7 pages or more).
 */
const floorOf = (panes: number) =>
  panes * MIN_PANE_SIZE < 1 ? MIN_PANE_SIZE : Math.min(MIN_PANE_SIZE, 1 / (2 * panes))

const idsOf = (layout: LayoutNode): string[] =>
  layout.type === 'panel'
    ? [layout.id]
    : [layout.id, ...layout.children.flatMap((c) => idsOf(c.node))]

const groupsOf = (layout: LayoutNode): GroupNode[] =>
  layout.type === 'panel' ? [] : [layout, ...layout.children.flatMap((c) => groupsOf(c.node))]

describe('layoutProblems', () => {
  it('finds nothing wrong with the default layout', () => {
    expect(layoutProblems(OPEN_PLANNER)).toEqual([])
  })

  it.each([
    ['only a day page', note('d', 'day', 0)],
    ['only a week page', note('w', 'week', 0)],
    [
      'neighbour days next to the focused day',
      split(
        'r',
        'row',
        [note('a', 'day', -1), 1],
        [note('b', 'day', 0), 1],
        [note('c', 'day', 1), 1],
      ),
    ],
  ])('accepts %s', (_, layout) => {
    expect(layoutProblems(layout)).toEqual([])
  })

  it('accepts a calendar next to a page to write in', () => {
    expect(layoutProblems(split('r', 'row', [calendar('c'), 1], [note('d', 'day', 0), 1]))).toEqual(
      [],
    )
  })

  it('does not take a calendar for a page to write in, and shows it once', () => {
    expect(layoutProblems(calendar('c'))).toEqual(['no-editable-page'])
    expect(
      layoutProblems(
        split('r', 'row', [calendar('a'), 1], [calendar('b'), 1], [note('d', 'day', 0), 1]),
      ),
    ).toEqual(['duplicate-page'])
  })

  it('needs a page that can be written in', () => {
    const layout = split('r', 'row', [note('a', 'day', -1), 1], [note('b', 'week', 1), 1])

    expect(layoutProblems(layout)).toEqual(['no-editable-page'])
  })

  it('accepts a notes browser next to a page to write in, also beside a calendar', () => {
    const layout = split(
      'r',
      'row',
      [browser('b'), 1],
      [calendar('c'), 1],
      [note('d', 'day', 0), 1],
    )

    expect(layoutProblems(layout)).toEqual([])
  })

  it('needs a page of a day or week, which a notes browser is not', () => {
    expect(layoutProblems(browser('b'))).toEqual(['no-editable-page'])
  })

  it('shows at most one notes browser, over every area', () => {
    const twice = split('r', 'row', [browser('a'), 1], [browser('b'), 1], [note('d', 'day', 0), 1])
    expect(layoutProblems(twice)).toEqual(['duplicate-page'])

    const inDrawer = layoutOf(split('r', 'row', [browser('a'), 1], [note('d', 'day', 0), 1]), {
      left: { node: browser('b'), size: 0.3, closeOnBlur: false },
    })
    expect(edit.layoutProblems(inDrawer)).toEqual(['duplicate-page'])
  })

  it('shows several pinned notes, but each of them once, over every area', () => {
    const layoutWith = (left: string, drawer: string) =>
      layoutOf(split('r', 'row', [pinned('a', left), 1], [note('d', 'day', 0), 1]), {
        left: { node: pinned('b', drawer), size: 0.3, closeOnBlur: false },
      })

    expect(edit.layoutProblems(layoutWith('root', 'plan'))).toEqual([])
    expect(edit.layoutProblems(layoutWith('plan', 'plan'))).toEqual(['duplicate-page'])
  })

  it('accepts a notes browser beside a pinned note, whichever that is', () => {
    const layout = split(
      'r',
      'row',
      [browser('b'), 1],
      [pinned('p', 'root'), 1],
      [note('d', 'day', 0), 1],
    )

    expect(layoutProblems(layout)).toEqual([])
  })

  it('needs a page of a day or week, which a pinned note is not', () => {
    expect(layoutProblems(pinned('p', 'root'))).toEqual(['no-editable-page'])
  })

  it.each([
    ['the focused day', 'day', 0],
    ['the focused week', 'week', 0],
    ['a neighbour day', 'day', -1],
  ] as const)('does not show %s twice', (_, kind, offset) => {
    const layout = split(
      'r',
      'row',
      [note('a', kind, offset), 1],
      [note('b', kind, offset), 1],
      [note('c', 'day', kind === 'day' && offset === 0 ? 1 : 0), 1],
    )

    expect(layoutProblems(layout)).toEqual(['duplicate-page'])
  })

  it('allows any number of pages', () => {
    const days = split(
      'r',
      'row',
      ...Array.from({ length: 12 }, (_, i): [LayoutNode, number] => [
        note(`d${String(i)}`, 'day', i),
        1,
      ]),
    )
    expect(layoutProblems(days)).toEqual([])
  })
})

describe('arrangeGroup', () => {
  it('stacks pages that were side by side, keeping their sizes', () => {
    const stacked = arrangeGroup(WEEK_AND_DAY, 'pages', { type: 'split', direction: 'column' })

    expect(stacked).toEqual({ ...WEEK_AND_DAY, direction: 'column' })
  })

  it('changes a nested split only', () => {
    const layout = split(
      'outer',
      'row',
      [note('w', 'week', 0), 1],
      [split('inner', 'column', [note('d', 'day', 0), 1], [note('n', 'day', 1), 1]), 1],
    )

    const changed = arrangeGroup(layout, 'inner', { type: 'split', direction: 'row' })

    expect(groupsOf(changed).map((s) => [s.id, s.direction])).toEqual([
      ['outer', 'row'],
      ['inner', 'row'],
    ])
  })

  it('refuses a group that does not exist', () => {
    expect(() =>
      arrangeGroup(WEEK_AND_DAY, 'nope', { type: 'split', direction: 'column' }),
    ).toThrow(/no group "nope"/)
  })
})

describe('accordions', () => {
  /** A column accordion of the day and the week, beside a calendar. */
  const folded = () =>
    split(
      'outer',
      'row',
      [calendar('cal'), 0.3],
      [
        accordion('acc', 'column', [note('day', 'day', 0), 0.6], [note('week', 'week', 0), 0.4]),
        0.7,
      ],
    )

  it('finds the pages inside accordions', () => {
    expect(pages(folded())).toEqual(['calendar', 'day 0', 'week 0'])
    expect(layoutProblems(folded())).toEqual([])

    const twice = split(
      'outer',
      'row',
      [note('again', 'day', 0), 0.3],
      [
        accordion('acc', 'column', [note('day', 'day', 0), 0.6], [note('week', 'week', 0), 0.4]),
        0.7,
      ],
    )
    expect(layoutProblems(twice)).toEqual(['duplicate-page'])
  })

  it('turns a split into an accordion and back, keeping its sizes', () => {
    const accordionLayout = arrangeGroup(OPEN_PLANNER, 'pages', {
      type: 'accordion',
      direction: 'column',
    })

    const group = groupsOf(accordionLayout).find((g) => g.id === 'pages')
    expect(group).toMatchObject({ type: 'accordion', direction: 'column' })
    expect(group?.children.map((c) => c.size)).toEqual([0.45, 0.55])
    expect(arrangeGroup(accordionLayout, 'pages', { type: 'split', direction: 'row' })).toEqual(
      OPEN_PLANNER,
    )
  })

  it('gives every page of an accordion turned into a split at least the least size', () => {
    const layout = accordion(
      'acc',
      'column',
      [note('day', 'day', 0), 0.05],
      [note('week', 'week', 0), 0.95],
    )

    const unfolded = arrangeGroup(layout, 'acc', { type: 'split', direction: 'column' })

    expect(groupsOf(unfolded)[0]?.children.map((c) => c.size)).toEqual([
      MIN_PANE_SIZE,
      1 - MIN_PANE_SIZE,
    ])
  })

  it('replaces an accordion left with one page by that page', () => {
    expect(removePanel(folded(), 'week')).toEqual(
      split('outer', 'row', [calendar('cal'), 0.3], [note('day', 'day', 0), 0.7]),
    )
  })

  it('adds a page to an accordion along its direction', () => {
    const below = addPanel(folded(), 'day', 'bottom')

    expect(groupsOf(below)[1]).toMatchObject({ type: 'accordion', id: 'acc' })
    expect(groupsOf(below)[1]?.children).toHaveLength(3)
    expect(pages(below)).toEqual(['calendar', 'day 0', 'day 1', 'week 0'])

    const beside = addPanel(folded(), 'day', 'right')

    expect(groupsOf(beside)[1]).toMatchObject({
      type: 'accordion',
      id: 'acc',
      children: [
        { size: 0.6, node: { type: 'split', direction: 'row' } },
        { size: 0.4, node: { id: 'week' } },
      ],
    })
    expect(pages(beside)).toEqual(['calendar', 'day 0', 'day 1', 'week 0'])
  })

  it('moves a page out of an accordion', () => {
    const shifted = shiftPanel(folded(), 'day', 'left')

    expect(pages(shifted)).toEqual(['calendar', 'day 0', 'week 0'])
    expect(groupsOf(shifted).map((g) => g.type)).toEqual(['split'])
    expect(layoutProblems(shifted)).toEqual([])

    const moved = movePanel(folded(), 'day', 'cal', 'bottom')

    expect(groupsOf(moved).map((g) => g.type)).toEqual(['split', 'split'])
    expect(layoutProblems(moved)).toEqual([])
  })
})

describe('setPanelContent', () => {
  it('shows another page in the panel, keeping its place and size', () => {
    const changed = setPanelContent(WEEK_AND_DAY, 'week', { kind: 'day', offset: -1 })

    expect(pages(changed)).toEqual(['day -1', 'day 0'])
    expect(changed).toMatchObject({ children: [{ size: 0.45 }, { size: 0.55 }] })
    expect(idsOf(changed)).toEqual(idsOf(WEEK_AND_DAY))
  })

  it('shows the calendar in the panel, and a page again', () => {
    const withCalendar = setPanelContent(WEEK_AND_DAY, 'week', { kind: 'calendar' })

    expect(panelsOf(withCalendar)[0]).toEqual({
      type: 'panel',
      id: 'week',
      panel: { type: 'calendar' },
    })
    expect(pages(withCalendar)).toEqual(['calendar', 'day 0'])
    expect(setPanelContent(withCalendar, 'week', { kind: 'week', offset: 0 })).toEqual(WEEK_AND_DAY)
  })

  it('shows the notes browser in the panel, and a page again', () => {
    const withBrowser = setPanelContent(WEEK_AND_DAY, 'week', { kind: 'notesBrowser' })

    expect(panelsOf(withBrowser)[0]).toEqual(browser('week'))
    expect(layoutProblems(withBrowser)).toEqual([])
    expect(setPanelContent(withBrowser, 'week', { kind: 'week', offset: 0 })).toEqual(WEEK_AND_DAY)
  })

  it('pins a note in the panel, then another, and shows a page again', () => {
    const withPin = setPanelContent(WEEK_AND_DAY, 'week', { kind: 'pinnedNote', noteKey: 'plan' })
    const withOther = setPanelContent(withPin, 'week', { kind: 'pinnedNote', noteKey: 'home' })

    expect(panelsOf(withPin)[0]).toEqual(pinned('week', 'plan'))
    expect(panelsOf(withOther)[0]).toEqual(pinned('week', 'home'))
    expect(setPanelContent(withOther, 'week', { kind: 'week', offset: 0 })).toEqual(WEEK_AND_DAY)
  })

  it('refuses a panel that does not exist', () => {
    expect(() => setPanelContent(WEEK_AND_DAY, 'nope', { kind: 'day', offset: 1 })).toThrow(
      /no panel "nope"/,
    )
  })
})

describe('addPanel', () => {
  it('adds a page after the given one in a split of the same direction, sharing its space', () => {
    const added = addPanel(WEEK_AND_DAY, 'week', 'right')

    expect(pages(added)).toEqual(['week 0', 'day 1', 'day 0'])
    expect(added).toMatchObject({
      type: 'split',
      id: 'pages',
      direction: 'row',
      children: [{ size: 0.225 }, { size: 0.225 }, { size: 0.55 }],
    })
  })

  it('splits the page itself when the new one goes the other way', () => {
    const added = addPanel(WEEK_AND_DAY, 'day', 'bottom')

    expect(added).toMatchObject({
      id: 'pages',
      direction: 'row',
      children: [
        { size: 0.45, node: { id: 'week' } },
        {
          size: 0.55,
          node: {
            type: 'split',
            direction: 'column',
            children: [
              { size: 0.5, node: { id: 'day' } },
              { size: 0.5, node: { type: 'panel', panel: { kind: 'day', offset: 1 } } },
            ],
          },
        },
      ],
    })
  })

  it('turns a single page into a split', () => {
    const added = addPanel(note('d', 'day', 0), 'd', 'right')

    expect(added).toMatchObject({ type: 'split', direction: 'row' })
    expect(pages(added)).toEqual(['day 0', 'week 0'])
  })

  it('first adds the page that can be written in and is missing, then the nearest free days', () => {
    let layout: LayoutNode = note('w', 'week', 0)
    const shown: string[] = []
    for (let i = 0; i < 4; i++) {
      const before = pages(layout)
      layout = addPanel(layout, 'w', 'right')
      shown.push(...pages(layout).filter((p) => !before.includes(p)))
    }

    expect(shown).toEqual(['day 0', 'day 1', 'day -1', 'day 2'])
  })

  it('never adds a calendar by itself, and counts around one', () => {
    const layout = split('r', 'row', [calendar('c'), 0.5], [note('d', 'day', 0), 0.5])

    expect(pages(addPanel(layout, 'c', 'right'))).toEqual(['calendar', 'week 0', 'day 0'])
  })

  it('never adds a notes browser by itself, and counts around one', () => {
    const layout = split('r', 'row', [browser('b'), 0.5], [note('d', 'day', 0), 0.5])

    expect(pages(addPanel(layout, 'b', 'right'))).toEqual(['notesBrowser', 'week 0', 'day 0'])
  })

  it('never adds a pinned note by itself, and counts around one', () => {
    const layout = split('r', 'row', [pinned('p', 'root'), 0.5], [note('d', 'day', 0), 0.5])

    expect(pages(addPanel(layout, 'p', 'right'))).toEqual(['pinned root', 'week 0', 'day 0'])
  })

  it('keeps every page at least the minimum size', () => {
    const layout = split('r', 'row', [note('w', 'week', 0), 0.2], [note('d', 'day', 0), 0.8])

    const added = addPanel(layout, 'w', 'right')

    expect(groupsOf(added)[0]?.children.map((c) => c.size)).toEqual([
      MIN_PANE_SIZE,
      MIN_PANE_SIZE,
      1 - 2 * MIN_PANE_SIZE,
    ])
  })

  it('refuses a panel that does not exist', () => {
    expect(() => addPanel(WEEK_AND_DAY, 'nope', 'right')).toThrow(/no panel "nope"/)
  })
})

describe('removePanel', () => {
  it('gives the space of the removed page to the others, in proportion', () => {
    const layout = split(
      'r',
      'row',
      [note('w', 'week', 0), 0.5],
      [note('d', 'day', 0), 0.3],
      [note('n', 'day', 1), 0.2],
    )

    const removed = removePanel(layout, 'w')

    expect(pages(removed)).toEqual(['day 0', 'day 1'])
    expect(groupsOf(removed)[0]?.children.map((c) => c.size)).toEqual([0.6, 0.4])
  })

  it('leaves the last page alone on the screen, without a split around it', () => {
    expect(removePanel(WEEK_AND_DAY, 'week')).toEqual(note('day', 'day', 0))
  })

  it('replaces a nested split left with one page by that page, at the split’s size', () => {
    const layout = split(
      'outer',
      'row',
      [note('w', 'week', 0), 0.4],
      [split('inner', 'column', [note('d', 'day', 0), 0.5], [note('n', 'day', 1), 0.5]), 0.6],
    )

    expect(removePanel(layout, 'n')).toEqual(
      split('outer', 'row', [note('w', 'week', 0), 0.4], [note('d', 'day', 0), 0.6]),
    )
  })

  it('undoes adding a page', () => {
    const added = addPanel(WEEK_AND_DAY, 'day', 'bottom')
    const newPanel = panelsOf(added).find((p) => !idsOf(WEEK_AND_DAY).includes(p.id))

    expect(removePanel(added, newPanel?.id ?? '')).toEqual(WEEK_AND_DAY)
  })

  it('refuses to remove the only page', () => {
    expect(() => removePanel(note('d', 'day', 0), 'd')).toThrow(/only page/)
  })

  it('refuses a panel that does not exist', () => {
    expect(() => removePanel(WEEK_AND_DAY, 'nope')).toThrow(/no panel "nope"/)
  })
})

describe('movePanel', () => {
  it('swaps two pages side by side', () => {
    const moved = movePanel(WEEK_AND_DAY, 'week', 'day', 'right')

    expect(moved).toMatchObject({
      type: 'split',
      direction: 'row',
      children: [{ node: { id: 'day' } }, { node: { id: 'week' } }],
    })
    expect(pages(moved)).toEqual(['day 0', 'week 0'])
  })

  it('stacks two pages that were side by side', () => {
    const moved = movePanel(WEEK_AND_DAY, 'week', 'day', 'top')

    expect(moved).toMatchObject({
      type: 'split',
      direction: 'column',
      children: [
        { size: 0.5, node: { id: 'week' } },
        { size: 0.5, node: { id: 'day' } },
      ],
    })
  })

  it.each([
    ['left', ['n', 'w', 'd']],
    ['right', ['w', 'n', 'd']],
  ] as const)('puts a page %s of another in the same row, sharing its space', (side, order) => {
    const layout = split(
      'r',
      'row',
      [note('w', 'week', 0), 0.4],
      [note('d', 'day', 0), 0.3],
      [note('n', 'day', 1), 0.3],
    )

    const moved = movePanel(layout, 'n', 'w', side)

    expect(panelsOf(moved).map((p) => p.id)).toEqual(order)
    expect(groupsOf(moved)).toHaveLength(1)
    const sizes = Object.fromEntries(
      groupsOf(moved)[0]?.children.map((c) => [c.node.id, c.size]) ?? [],
    )
    // The week kept 4/7 of the row when the day after left, and shares that with it now.
    expect(sizes.w).toBeCloseTo(2 / 7)
    expect(sizes.n).toBeCloseTo(2 / 7)
    expect(sizes.d).toBeCloseTo(3 / 7)
  })

  it('puts a page below another, splitting that one only', () => {
    const layout = split(
      'r',
      'row',
      [note('w', 'week', 0), 0.4],
      [note('d', 'day', 0), 0.3],
      [note('n', 'day', 1), 0.3],
    )

    const moved = movePanel(layout, 'n', 'd', 'bottom')

    expect(moved).toMatchObject({
      id: 'r',
      direction: 'row',
      children: [
        { node: { id: 'w' } },
        {
          node: {
            type: 'split',
            direction: 'column',
            children: [{ node: { id: 'd' } }, { node: { id: 'n' } }],
          },
        },
      ],
    })
  })

  it('keeps the page as it was: its id and what it shows', () => {
    const moved = movePanel(WEEK_AND_DAY, 'week', 'day', 'bottom')

    expect(panelsOf(moved)).toEqual([...panelsOf(WEEK_AND_DAY)].reverse())
  })

  it('refuses to move a page next to itself, or pages that do not exist', () => {
    expect(() => movePanel(WEEK_AND_DAY, 'day', 'day', 'left')).toThrow(/next to itself/)
    expect(() => movePanel(WEEK_AND_DAY, 'nope', 'day', 'left')).toThrow(/no panel "nope"/)
    expect(() => movePanel(WEEK_AND_DAY, 'day', 'nope', 'left')).toThrow(/no panel "nope"/)
  })
})

describe('addPanel on the other sides', () => {
  it('adds a page before the given one: on its left, or above it', () => {
    expect(pages(addPanel(WEEK_AND_DAY, 'day', 'left'))).toEqual(['week 0', 'day 1', 'day 0'])

    const above = addPanel(WEEK_AND_DAY, 'day', 'top')
    expect(above).toMatchObject({
      direction: 'row',
      children: [
        { node: { id: 'week' } },
        {
          size: 0.55,
          node: {
            direction: 'column',
            children: [{ node: { panel: { kind: 'day', offset: 1 } } }, { node: { id: 'day' } }],
          },
        },
      ],
    })
  })
})

describe('shiftPanel', () => {
  const nested = () =>
    split(
      'outer',
      'row',
      [note('w', 'week', 0), 0.4],
      [split('inner', 'column', [note('d', 'day', 0), 0.5], [note('n', 'day', 1), 0.5]), 0.6],
    )
  const order = (layout: LayoutNode) => panelsOf(layout).map((p) => p.id)

  it('swaps a page with its neighbour in that direction, each keeping its size', () => {
    expect(shiftPanel(WEEK_AND_DAY, 'week', 'right')).toEqual(
      split('pages', 'row', [note('day', 'day', 0), 0.55], [note('week', 'week', 0), 0.45]),
    )
    expect(order(shiftPanel(nested(), 'd', 'bottom'))).toEqual(['w', 'n', 'd'])
  })

  it('swaps a page wrapped alone in a group (from the API) like the page itself', () => {
    const wrapped = split(
      'outer',
      'row',
      [note('w', 'week', 0), 0.4],
      [split('alone', 'column', [note('d', 'day', 0), 1]), 0.6],
    )

    expect(order(shiftPanel(wrapped, 'd', 'left'))).toEqual(['d', 'w'])
  })

  it('swaps with a whole group of pages when that is the neighbour', () => {
    const moved = shiftPanel(nested(), 'w', 'right')

    expect(moved).toMatchObject({
      id: 'outer',
      children: [
        { size: 0.6, node: { id: 'inner' } },
        { size: 0.4, node: { id: 'w' } },
      ],
    })
  })

  it('leaves its group to stand between it and the neighbour', () => {
    const moved = shiftPanel(nested(), 'n', 'left')

    // The day below came out of its column: week, then it, then the day, all side by side.
    expect(moved).toMatchObject({
      type: 'split',
      id: 'outer',
      direction: 'row',
      children: [
        { size: 0.4, node: { id: 'w' } },
        { size: 0.3, node: { id: 'n' } },
        { size: 0.3, node: { id: 'd' } },
      ],
    })
  })

  it('goes to the edge of the screen when nothing is in the way', () => {
    // Up from a row: across the whole top.
    expect(shiftPanel(WEEK_AND_DAY, 'day', 'top')).toMatchObject({
      type: 'split',
      direction: 'column',
      children: [
        { size: 0.5, node: { id: 'day' } },
        { size: 0.5, node: { id: 'week' } },
      ],
    })

    // Right from inside the last column: a column of its own at the right edge.
    const moved = shiftPanel(nested(), 'd', 'right')
    expect(order(moved)).toEqual(['w', 'n', 'd'])
    expect(groupsOf(moved)).toHaveLength(1)
    const sizes = groupsOf(moved)[0]?.children.map((c) => c.size) ?? []
    expect(sizes[2]).toBeCloseTo(1 / 3)
    expect((sizes[0] ?? 0) / (sizes[1] ?? 1)).toBeCloseTo(0.4 / 0.6)
  })

  it('refuses when the page is already at that edge', () => {
    expect(() => shiftPanel(WEEK_AND_DAY, 'day', 'right')).toThrow(/further/)
    expect(() => shiftPanel(WEEK_AND_DAY, 'week', 'left')).toThrow(/further/)
    expect(() => shiftPanel(note('d', 'day', 0), 'd', 'top')).toThrow(/further/)
    expect(() => shiftPanel(WEEK_AND_DAY, 'nope', 'top')).toThrow(/no panel "nope"/)
  })
})

describe('editing a layout', () => {
  type Step =
    | { op: 'add'; panel: number; side: 'left' | 'right' | 'top' | 'bottom' }
    | { op: 'shift'; panel: number; side: 'left' | 'right' | 'top' | 'bottom' }
    | { op: 'remove'; panel: number }
    | { op: 'content'; panel: number; kind: 'day' | 'week'; offset: number }
    | { op: 'other'; panel: number; kind: 'calendar' | 'notesBrowser' }
    | { op: 'pin'; panel: number; noteKey: string }
    | { op: 'arrange'; group: number; type: GroupNode['type']; direction: 'row' | 'column' }
    | { op: 'move'; panel: number; target: number; side: 'left' | 'right' | 'top' | 'bottom' }

  const direction = fc.constantFrom('row' as const, 'column' as const)
  const side = fc.constantFrom('left' as const, 'right' as const, 'top' as const, 'bottom' as const)
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ op: fc.constant('add' as const), panel: fc.nat(), side }),
    fc.record({ op: fc.constant('shift' as const), panel: fc.nat(), side }),
    fc.record({ op: fc.constant('remove' as const), panel: fc.nat() }),
    fc.record({
      op: fc.constant('content' as const),
      panel: fc.nat(),
      kind: fc.constantFrom('day' as const, 'week' as const),
      offset: fc.integer({ min: -3, max: 3 }),
    }),
    fc.record({
      op: fc.constant('arrange' as const),
      group: fc.nat(),
      type: fc.constantFrom('split' as const, 'accordion' as const),
      direction,
    }),
    fc.record({
      op: fc.constant('other' as const),
      panel: fc.nat(),
      kind: fc.constantFrom('calendar' as const, 'notesBrowser' as const),
    }),
    fc.record({
      op: fc.constant('pin' as const),
      panel: fc.nat(),
      noteKey: fc.constantFrom('root', 'plan', 'home'),
    }),
    fc.record({
      op: fc.constant('move' as const),
      panel: fc.nat(),
      target: fc.nat(),
      side: fc.constantFrom('left' as const, 'right' as const, 'top' as const, 'bottom' as const),
    }),
  )

  /** Applies a step the way the editor does: a change that would break the layout is not offered. */
  const apply = (layout: LayoutNode, s: Step): LayoutNode => {
    const panels = panelsOf(layout)
    const panel = panels[('panel' in s ? s.panel : 0) % panels.length]?.id ?? ''
    let next = layout
    if (s.op === 'add') next = addPanel(layout, panel, s.side)
    if (s.op === 'shift') {
      try {
        next = shiftPanel(layout, panel, s.side)
      } catch {
        // Already at that edge.
      }
      expect(pages(next).sort()).toEqual(pages(layout).sort())
    }
    if (s.op === 'remove' && panels.length > 1) next = removePanel(layout, panel)
    if (s.op === 'content') next = setPanelContent(layout, panel, s)
    if (s.op === 'other') next = setPanelContent(layout, panel, { kind: s.kind })
    if (s.op === 'pin') {
      next = setPanelContent(layout, panel, { kind: 'pinnedNote', noteKey: s.noteKey })
    }
    if (s.op === 'move') {
      const target = panels[s.target % panels.length]?.id ?? ''
      if (target !== panel) {
        next = movePanel(layout, panel, target, s.side)
        // Moving never changes which pages are shown.
        expect(pages(next).sort()).toEqual(pages(layout).sort())
      }
    }
    if (s.op === 'arrange') {
      const groups = groupsOf(layout)
      const target = groups[s.group % Math.max(groups.length, 1)]
      if (target !== undefined) next = arrangeGroup(layout, target.id, s)
    }
    return layoutProblems(next).length === 0 ? next : layout
  }

  it('lets seven pages side by side be narrower than the usual minimum', () => {
    let layout: LayoutNode = WEEK_AND_DAY
    for (let added = 0; added < 5; added++) {
      layout = addPanel(layout, panelsOf(layout)[0]?.id ?? '', 'left')
    }

    const sizes = layout.type === 'split' ? layout.children.map((c) => c.size) : []
    expect(sizes).toHaveLength(7)
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(1 / 14 - 1e-9)
    expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
  })

  it('always leaves a layout that is valid, well-formed and shows on any day', () => {
    fc.assert(
      fc.property(
        fc.array(step, { maxLength: 30 }),
        fc.date({ min: new Date('1990-01-01'), max: new Date('2100-01-01'), noInvalidDate: true }),
        fc.constantFrom(ISO_WEEK, US_WEEK),
        (steps, date, rule) => {
          const layout = steps.reduce(apply, WEEK_AND_DAY)

          expect(layoutProblems(layout)).toEqual([])
          const ids = idsOf(layout)
          expect(new Set(ids).size).toBe(ids.length)
          for (const s of groupsOf(layout)) {
            // No group is left with a single page after an edit.
            expect(s.children.length).toBeGreaterThan(1)
            const sizes = s.children.map((c) => c.size)
            expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
            // An accordion has no splitters: its sizes only wait for it to become a split again.
            if (s.type === 'accordion') continue
            for (const size of sizes) {
              expect(size).toBeGreaterThanOrEqual(floorOf(sizes.length) - 1e-9)
            }
          }
          const day = date.toISOString().slice(0, 10)
          expect(() => resolveNode(layout, day, rule)).not.toThrow()
        },
      ),
    )
  })
})

describe('a layout with drawers', () => {
  const layout = layoutOf(
    split('pages', 'row', [note('a', 'day', 0), 1], [note('b', 'day', 1), 1]),
    {
      left: {
        node: split('side', 'column', [note('c', 'day', 2), 1], [note('d', 'day', 3), 1]),
        size: 0.3,
        closeOnBlur: true,
      },
    },
  )

  it('switches the week strip on and off, keeping the pages', () => {
    const off = edit.setWeekStrip(layout, false)

    expect(off).toEqual({ ...layout, weekStrip: false })
    expect(edit.setWeekStrip(off, true)).toEqual(layout)
  })

  it('keeps the week strip switch under any edit of the pages', () => {
    const off = edit.setWeekStrip(layout, false)

    for (const edited of [
      edit.addPanel(off, 'a', 'right'),
      edit.removePanel(off, 'c'),
      edit.movePanel(off, 'a', 'c', 'bottom'),
      edit.shiftPanel(off, 'a', 'right'),
      edit.setPanelContent(off, 'a', { kind: 'calendar' }),
      addDrawer(off, 'right'),
    ]) {
      expect(edited.weekStrip).toBe(false)
    }
  })

  it('lists the panels of every area, main first', () => {
    expect(edit.panelsOf(layout).map((p) => p.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('counts a page shown in a drawer when looking for pages shown twice', () => {
    const twice = edit.setPanelContent(layout, 'c', { kind: 'day', offset: 0 })

    expect(edit.layoutProblems(twice)).toEqual(['duplicate-page'])
  })

  it('edits the area that holds the panel and leaves the others as they are', () => {
    const changed = edit.setPanelContent(layout, 'd', { kind: 'week', offset: 0 })
    const arranged = edit.arrangeGroup(layout, 'side', { type: 'accordion', direction: 'column' })
    const removed = edit.removePanel(layout, 'c')
    const shifted = edit.shiftPanel(layout, 'c', 'bottom')

    expect(changed.main).toEqual(layout.main)
    expect(edit.panelsOf(changed).map((p) => p.panel)).toContainEqual({
      type: 'note',
      kind: 'week',
      offset: 0,
    })
    expect(arranged.main).toEqual(layout.main)
    expect(arranged.drawers.left?.node.type).toBe('accordion')
    expect(removed.main).toEqual(layout.main)
    expect(removed.drawers.left?.node).toMatchObject({ type: 'panel', id: 'd' })
    expect(shifted.drawers.left?.node).toMatchObject({
      children: [{ node: { id: 'd' } }, { node: { id: 'c' } }],
    })
  })

  it('adds a page next to a panel in a drawer, inside that drawer', () => {
    const added = edit.addPanel(layout, 'c', 'right')

    expect(added.main).toEqual(layout.main)
    expect(edit.panelsOf({ ...added, drawers: {} })).toHaveLength(2)
    expect(edit.panelsOf(added)).toHaveLength(5)
    expect(edit.layoutProblems(added)).toEqual([])
    const ids = edit.panelsOf(added).map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('moves a page from the main area into a drawer, and back', () => {
    const inDrawer = edit.movePanel(layout, 'a', 'c', 'bottom')

    expect(areaOf(inDrawer, 'a')).toBe('left')
    expect(inDrawer.main).toMatchObject({ type: 'panel', id: 'b' })
    expect(edit.layoutProblems(inDrawer)).toEqual([])
    const ids = (l: Layout) => [...new Set(edit.panelsOf(l).map((p) => p.id))].sort()
    expect(ids(inDrawer)).toEqual(['a', 'b', 'c', 'd'])

    const back = edit.movePanel(inDrawer, 'a', 'b', 'right')
    expect(areaOf(back, 'a')).toBe('main')
    expect(back.drawers.left?.node.type).toBe('split')
    expect(edit.panelsOf(back)).toHaveLength(4)
  })

  it('takes the drawer with its last page', () => {
    const one = layoutOf(note('a', 'day', 0), {
      left: { node: note('c', 'day', 1), size: 0.3, closeOnBlur: true },
      right: { node: note('d', 'day', 2), size: 0.3, closeOnBlur: true },
    })

    const removed = edit.removePanel(one, 'c')

    expect(removed.drawers.left).toBeUndefined()
    expect(removed.drawers.right).toBeDefined()
    const moved = edit.movePanel(one, 'c', 'a', 'right')
    expect(moved.drawers.left).toBeUndefined()
    expect(moved.main).toMatchObject({ type: 'split' })
  })

  it('still refuses to remove the only page of the main area', () => {
    expect(() => edit.removePanel(layoutOf(note('a', 'day', 0)), 'a')).toThrow()
  })

  it('never moves a page out of its drawer with the side arrows', () => {
    expect(() => edit.shiftPanel(layout, 'c', 'top')).toThrow()
    expect(areaOf(edit.shiftPanel(layout, 'c', 'left'), 'c')).toBe('left')
    expect(areaOf(edit.shiftPanel(layout, 'a', 'right'), 'a')).toBe('main')
  })

  it('chooses the ids of new splits over the whole layout', () => {
    const crowded = layoutOf(note('a', 'day', 0), {
      left: {
        node: split('split-1', 'column', [note('c', 'day', 1), 1], [note('d', 'day', 2), 1]),
        size: 0.3,
        closeOnBlur: true,
      },
    })

    const added = edit.addPanel(crowded, 'a', 'right')

    const ids = edit.panelsOf(added).map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(added.main.type).toBe('split')
    expect(added.main.id).not.toBe('split-1')
  })

  it('throws for a panel no area holds', () => {
    expect(() => edit.removePanel(layout, 'nope')).toThrow('Layout has no panel "nope"')
  })
})

describe('editing a layout with drawers', () => {
  it('keeps ids and pages unique across areas under any edit', () => {
    fc.assert(
      fc.property(
        anyLayoutWithDrawers({ accordions: true }),
        fc.nat(),
        fc.nat(),
        fc.constantFrom('left', 'right', 'top', 'bottom' as const),
        fc.constantFrom('addPanel', 'movePanel', 'removePanel', 'addDrawer', 'shiftPanel'),
        (layout, i, j, side, operation) => {
          expect(edit.layoutProblems(layout)).toEqual([])
          const ids = edit.panelsOf(layout).map((p) => p.id)
          const pick = (n: number) => ids[n % ids.length] as string
          let result: Layout
          try {
            result =
              operation === 'addPanel'
                ? edit.addPanel(layout, pick(i), side)
                : operation === 'movePanel'
                  ? edit.movePanel(layout, pick(i), pick(j), side)
                  : operation === 'removePanel'
                    ? edit.removePanel(layout, pick(i))
                    : operation === 'shiftPanel'
                      ? edit.shiftPanel(layout, pick(i), side)
                      : addDrawer(layout, side === 'left' || side === 'top' ? 'left' : 'right')
          } catch {
            return
          }
          const after = edit.panelsOf(result).map((p) => p.id)
          expect(new Set(after).size).toBe(after.length)
          expect(result.weekStrip).toBe(layout.weekStrip)
          expect(edit.layoutProblems(result)).not.toContain('duplicate-page')
          const nodeIds = treesOf(result).flatMap(nodeIdsOf)
          expect(new Set(nodeIds).size).toBe(nodeIds.length)
        },
      ),
    )
  })
})

const nodeIdsOf = (node: LayoutNode): string[] =>
  node.type === 'panel' ? [node.id] : [node.id, ...node.children.flatMap((c) => nodeIdsOf(c.node))]

describe('groupOf', () => {
  const page = (id: string, offset: number): LayoutNode => ({
    type: 'panel',
    id,
    panel: { type: 'note', kind: 'day', offset },
  })
  const group = (
    id: string,
    type: 'split' | 'accordion',
    ...children: LayoutNode[]
  ): GroupNode => ({
    type,
    id,
    direction: 'row',
    children: children.map((node) => ({ node, size: 1 / children.length })),
  })

  it('is the innermost of nested groups', () => {
    const inner = group('inner', 'accordion', page('b', 1), page('c', 2))
    const outer = group('outer', 'split', page('a', 0), inner)
    const layout = layoutOf(outer)

    expect(edit.groupOf(layout, 'b')).toEqual(inner)
    expect(edit.groupOf(layout, 'c')).toEqual(inner)
    expect(edit.groupOf(layout, 'a')).toEqual(outer)
  })

  it('is found in a drawer too', () => {
    const inside = group('inside', 'split', page('b', 1), page('c', 2))
    const layout = layoutOf(page('a', 0), {
      right: { node: inside, size: 0.3, closeOnBlur: false },
    })

    expect(edit.groupOf(layout, 'c')).toEqual(inside)
  })

  it('is none for a page alone in its area, or one that is not there', () => {
    const layout = layoutOf(page('a', 0), {
      left: { node: page('b', 1), size: 0.3, closeOnBlur: false },
    })

    expect(edit.groupOf(layout, 'a')).toBeUndefined()
    expect(edit.groupOf(layout, 'b')).toBeUndefined()
    expect(edit.groupOf(layout, 'nowhere')).toBeUndefined()
  })
})
