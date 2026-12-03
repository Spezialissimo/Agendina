import fc from 'fast-check'
import { DRAWER_EDGES, type Drawers, type Layout, type LayoutNode } from './layout.ts'

type Shape =
  | { leaf: 'note' | 'calendar' }
  | {
      group: 'split' | 'accordion'
      direction: 'row' | 'column'
      children: { shape: Shape; size: number }[]
    }

function shapes({ accordions }: { accordions: boolean }): fc.Arbitrary<Shape> {
  return fc.letrec<{ shape: Shape }>((tie) => ({
    shape: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.record({ leaf: fc.constantFrom('note' as const, 'calendar' as const) }),
      fc.record({
        group: accordions
          ? fc.constantFrom('split' as const, 'accordion' as const)
          : fc.constant('split' as const),
        direction: fc.constantFrom('row' as const, 'column' as const),
        children: fc.array(
          fc.record({ shape: tie('shape'), size: fc.double({ min: 0.1, max: 10, noNaN: true }) }),
          { minLength: 1, maxLength: 4 },
        ),
      }),
    ),
  })).shape
}

/** Builds trees from shapes, numbering ids and day pages across all of them. */
function builder({ valid }: { valid: boolean } = { valid: false }) {
  let nodes = 0
  let pages = 0
  let leaves = 0
  let calendars = 0
  const build = (s: Shape): LayoutNode => {
    const id = `n${String(nodes++)}`
    if ('leaf' in s) {
      // A valid layout writes in day 0 (its first leaf) and shows a calendar at most once.
      const note = s.leaf === 'note' || (valid && (leaves === 0 || calendars > 0))
      leaves++
      if (!note) calendars++
      return note
        ? { type: 'panel', id, panel: { type: 'note', kind: 'day', offset: pages++ } }
        : { type: 'panel', id, panel: { type: 'calendar' } }
    }
    return {
      type: s.group,
      id,
      direction: s.direction,
      children: s.children.map((child) => ({ node: build(child.shape), size: child.size })),
    }
  }
  return build
}

/**
 * Random trees for property tests: splits (and accordions, when asked) of day pages and
 * calendars, with unique ids and each day shown once (day `n` is the `n`th page, in order).
 */
export function anyLayout({ accordions }: { accordions: boolean }): fc.Arbitrary<LayoutNode> {
  return shapes({ accordions }).map((root) => builder()(root))
}

/**
 * Random valid layouts with 0 to 4 drawers: ids unique, each page shown once across every area
 * (at most one calendar), and a day 0 to write in.
 */
export function anyLayoutWithDrawers({
  accordions,
}: {
  accordions: boolean
}): fc.Arbitrary<Layout> {
  const shape = shapes({ accordions })
  return fc
    .tuple(
      shape,
      fc.array(fc.record({ edge: fc.constantFrom(...DRAWER_EDGES), shape }), { maxLength: 4 }),
      fc.double({ min: 0.1, max: 0.45, noNaN: true }),
      fc.boolean(),
    )
    .map(([main, drawerShapes, size, closeOnBlur]) => {
      const build = builder({ valid: true })
      const drawers: Drawers = {}
      const layoutMain = build(main)
      for (const { edge, shape: drawerShape } of drawerShapes) {
        if (drawers[edge] === undefined)
          drawers[edge] = { node: build(drawerShape), size, closeOnBlur }
      }
      return { main: layoutMain, drawers }
    })
}
