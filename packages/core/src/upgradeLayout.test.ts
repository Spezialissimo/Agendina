import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MIN_PANE_SIZE, OPEN_PLANNER, layoutOf, treesOf, type LayoutNode } from './layout.ts'
import { anyLegacyLayout } from './layoutArbitrary.testing.ts'
import { contentKey, layoutProblems, panelContent, panelsOf } from './layoutEdit.ts'
import { upgradeLayout, type LegacyLayout, type LegacyNode } from './upgradeLayout.ts'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})
const strip = (id: string): LegacyNode => ({ type: 'panel', id, panel: { type: 'weekStrip' } })
const split = (
  id: string,
  direction: 'row' | 'column',
  ...children: [LegacyNode, number][]
): LegacyNode => ({
  type: 'split',
  id,
  direction,
  children: children.map(([node, size]) => ({ node, size })),
})
const drawer = <Node extends LegacyNode>(node: Node, size = 0.3) => ({
  node,
  size,
  closeOnBlur: false,
})

/** Open planner as the previous release had it. */
const OLD_OPEN_PLANNER: LegacyLayout = {
  main: split(
    'planner',
    'column',
    [strip('strip'), 0.1],
    [split('pages', 'row', [note('week', 'week', 0), 0.45], [note('day', 'day', 0), 0.55]), 0.9],
  ),
  drawers: {},
}

const sizesOf = (node: LayoutNode) =>
  node.type === 'panel' ? [] : node.children.map((c) => c.size)
const idsOfChildren = (node: LayoutNode) =>
  node.type === 'panel' ? [] : node.children.map((c) => c.node.id)

describe('upgradeLayout', () => {
  it('turns the week strip panel into the switch', () => {
    expect(upgradeLayout(OLD_OPEN_PLANNER)).toEqual(OPEN_PLANNER)
  })

  it('leaves the switch off for a layout without a strip', () => {
    const main = split('r', 'row', [note('w', 'week', 0), 2], [note('d', 'day', 0), 3])

    expect(upgradeLayout({ main, drawers: {} })).toEqual(layoutOf(main as LayoutNode, {}, false))
  })

  it('shares the space of a removed strip among the others, in proportion', () => {
    const main = split(
      'r',
      'column',
      [strip('s'), 0.5],
      [note('w', 'week', 0), 0.1],
      [note('d', 'day', 0), 0.4],
    )

    expect(sizesOf(upgradeLayout({ main, drawers: {} }).main)).toEqual([0.2, 0.8])
  })

  it.each([Number.MAX_VALUE, Number.MIN_VALUE])(
    'never makes a size that is not positive (beside a size of %s)',
    (size) => {
      const main = split(
        'r',
        'column',
        [strip('s'), 1],
        [note('w', 'week', 0), size],
        [note('d', 'day', 0), Number.MAX_VALUE],
      )

      for (const s of sizesOf(upgradeLayout({ main, drawers: {} }).main)) {
        expect(s).toBeGreaterThan(0)
        expect(Number.isFinite(s)).toBe(true)
      }
    },
  )

  it('stacks the pages of top and bottom drawers around the main area', () => {
    const upgraded = upgradeLayout({
      main: note('m', 'day', 0),
      drawers: {
        bottom: drawer(note('b', 'day', 2), 0.2),
        top: drawer(note('t', 'day', 1), 0.3),
      },
    })

    expect(upgraded.drawers).toEqual({})
    expect(upgraded.main).toMatchObject({ type: 'split', direction: 'column' })
    expect(idsOfChildren(upgraded.main)).toEqual(['t', 'm', 'b'])
    const sizes = sizesOf(upgraded.main)
    expect(sizes[0]).toBeCloseTo(0.3, 9)
    expect(sizes[1]).toBeCloseTo(0.5, 9)
    expect(sizes[2]).toBeCloseTo(0.2, 9)
  })

  it('keeps the main area at least the minimum size between large drawers', () => {
    const upgraded = upgradeLayout({
      main: note('m', 'day', 0),
      drawers: {
        top: drawer(note('t', 'day', 1), 0.45),
        bottom: drawer(note('b', 'day', 2), 0.45),
      },
    })

    const [top, main, bottom] = sizesOf(upgraded.main)
    expect(main).toBeCloseTo(MIN_PANE_SIZE, 9)
    expect(top).toBeCloseTo((1 - MIN_PANE_SIZE) / 2, 9)
    expect(bottom).toBeCloseTo((1 - MIN_PANE_SIZE) / 2, 9)
  })

  it('gives the new split an id no other area uses', () => {
    const upgraded = upgradeLayout({
      main: note('split-1', 'day', 0),
      drawers: { top: drawer(note('t', 'day', 1)), left: drawer(note('split-2', 'day', 2)) },
    })

    expect(upgraded.main.id).toBe('split-3')
  })

  it('keeps left and right drawers, and drops one that held only the strip', () => {
    const left = drawer(note('l', 'day', 1), 0.2)
    const upgraded = upgradeLayout({
      main: note('m', 'day', 0),
      drawers: { left, right: drawer(strip('s')) },
    })

    expect(upgraded).toEqual(layoutOf(note('m', 'day', 0), { left }, true))
  })

  it('fills a main area that held only the strip from a drawer', () => {
    const page = (id: string, offset: number) => drawer(note(id, 'day', offset))
    const only = (drawers: LegacyLayout['drawers']) => upgradeLayout({ main: strip('s'), drawers })

    expect(only({ left: page('l', 0), right: page('r', 1) })).toEqual(
      layoutOf(note('l', 'day', 0), { right: page('r', 1) }),
    )
    expect(only({ right: page('r', 0) })).toEqual(layoutOf(note('r', 'day', 0)))
    // The pages of top and bottom drawers come first.
    expect(only({ left: page('l', 1), bottom: page('b', 0) })).toEqual(
      layoutOf(note('b', 'day', 0), { left: page('l', 1) }),
    )
    const both = only({ top: page('t', 1), bottom: page('b', 0), left: page('l', 2) })
    expect(idsOfChildren(both.main)).toEqual(['t', 'b'])
    expect(sizesOf(both.main)).toEqual([0.5, 0.5])
    expect(Object.keys(both.drawers)).toEqual(['left'])
  })

  it('keeps every page, unique ids, and a usable layout usable', () => {
    fc.assert(
      fc.property(
        fc.oneof(anyLegacyLayout({ valid: true }), anyLegacyLayout({ valid: false })),
        (legacy) => {
          const upgraded = upgradeLayout(legacy)

          const before = legacyPages(legacy)
          const after = panelsOf(upgraded).map((p) => contentKey(panelContent(p.panel)))
          // Only a layout of nothing but strips has no page left to keep.
          if (before.length > 0) expect(after.sort()).toEqual([...before].sort())
          const ids = treesOf(upgraded).flatMap(idsOf)
          expect(new Set(ids).size).toBe(ids.length)
          for (const tree of treesOf(upgraded)) {
            for (const size of allSizes(tree)) {
              expect(size > 0 && Number.isFinite(size)).toBe(true)
            }
          }
          const usable =
            before.some((key) => key.endsWith(':0')) && new Set(before).size === before.length
          if (usable) expect(layoutProblems(upgraded)).toEqual([])
        },
      ),
      { numRuns: 2000 },
    )
  })
})

/** The keys of the pages (and the calendar) a legacy layout shows, the strip left out. */
function legacyPages(legacy: LegacyLayout): string[] {
  const keys = (node: LegacyNode): string[] => {
    if (node.type !== 'panel') return node.children.flatMap((c) => keys(c.node))
    return node.panel.type === 'weekStrip' ? [] : [contentKey(panelContent(node.panel))]
  }
  return [legacy.main, ...Object.values(legacy.drawers).map((d) => d.node)].flatMap(keys)
}

const idsOf = (node: LayoutNode): string[] =>
  node.type === 'panel' ? [node.id] : [node.id, ...node.children.flatMap((c) => idsOf(c.node))]

const allSizes = (node: LayoutNode): number[] =>
  node.type === 'panel' ? [] : node.children.flatMap((c) => [c.size, ...allSizes(c.node)])
