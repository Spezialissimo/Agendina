import fc from 'fast-check'
import { DRAWER_EDGES, type Drawers, type Layout, type LayoutNode } from './layout.ts'
import { ROOT_NOTE } from './noteTree.ts'
import type { LegacyLayout, LegacyNode } from './upgradeLayout.ts'

type Leaf = 'note' | 'calendar' | 'notesBrowser' | 'pinnedNote'

type Shape =
  | { leaf: Leaf }
  | {
      group: 'split' | 'accordion'
      direction: 'row' | 'column'
      children: { shape: Shape; size: number }[]
    }

function shapes({ accordions }: { accordions: boolean }): fc.Arbitrary<Shape> {
  return fc.letrec<{ shape: Shape }>((tie) => ({
    shape: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.record({ leaf: fc.constantFrom<Leaf>('note', 'calendar', 'notesBrowser', 'pinnedNote') }),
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

/** The key of the `n`th pinned note of a random layout, from 0: first the top note. */
export const pinnedKey = (n: number): string =>
  n === 0 ? ROOT_NOTE : `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** Builds trees from shapes, numbering ids and day pages across all of them. */
function builder({ valid }: { valid: boolean } = { valid: false }) {
  let nodes = 0
  let pages = 0
  let pins = 0
  let leaves = 0
  const others = new Set<Leaf>()
  const build = (s: Shape): LayoutNode => {
    const id = `n${String(nodes++)}`
    if ('leaf' in s) {
      // A valid layout writes in day 0 (its first leaf) and shows a calendar and a notes browser at
      // most once each.
      const { leaf } = s
      const first = leaves++ === 0
      if (leaf === 'note' || (valid && (first || others.has(leaf)))) {
        return { type: 'panel', id, panel: { type: 'note', kind: 'day', offset: pages++ } }
      }
      if (leaf === 'pinnedNote') {
        return { type: 'panel', id, panel: { type: leaf, noteKey: pinnedKey(pins++) } }
      }
      others.add(leaf)
      return { type: 'panel', id, panel: { type: leaf } }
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
 * Random trees for property tests: splits (and accordions, when asked) of day pages, calendars,
 * notes browsers and pinned notes, with unique ids, each note pinned once and each day shown once
 * (day `n` is the `n`th page, in order).
 */
export function anyLayout({ accordions }: { accordions: boolean }): fc.Arbitrary<LayoutNode> {
  return shapes({ accordions }).map((root) => builder()(root))
}

/**
 * Random valid layouts with 0 to 2 drawers: ids unique, each page shown once across every area
 * (at most one calendar and one notes browser), and a day 0 to write in.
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
      fc.array(fc.record({ edge: fc.constantFrom(...DRAWER_EDGES), shape }), { maxLength: 2 }),
      fc.double({ min: 0.1, max: 0.45, noNaN: true }),
      fc.boolean(),
      fc.boolean(),
    )
    .map(([main, drawerShapes, size, closeOnBlur, weekStrip]) => {
      const build = builder({ valid: true })
      const drawers: Drawers = {}
      const layoutMain = build(main)
      for (const { edge, shape: drawerShape } of drawerShapes) {
        if (drawers[edge] === undefined)
          drawers[edge] = { node: build(drawerShape), size, closeOnBlur }
      }
      return { weekStrip, main: layoutMain, drawers }
    })
}

type LegacyShape =
  | { leaf: 'note' | 'calendar' | 'weekStrip'; offset: number; kind: 'day' | 'week' }
  | {
      group: 'split' | 'accordion'
      direction: 'row' | 'column'
      children: { shape: LegacyShape; size: number }[]
    }

/** Any positive finite size, the extremes included: their sum overflows, their ratio is 0. */
const legacySize = fc.oneof(
  { arbitrary: fc.double({ min: 0.01, max: 10, noNaN: true }), weight: 6 },
  { arbitrary: fc.constantFrom(Number.MIN_VALUE, 1e-300, 1e308, Number.MAX_VALUE), weight: 1 },
)

const legacyLeaf = fc.record({
  leaf: fc.constantFrom('note' as const, 'calendar' as const, 'weekStrip' as const),
  offset: fc.integer({ min: -1, max: 1 }),
  kind: fc.constantFrom('day' as const, 'week' as const),
})

const legacyShape = fc.letrec<{ shape: LegacyShape }>((tie) => ({
  shape: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    legacyLeaf,
    fc.record({
      group: fc.constantFrom('split' as const, 'accordion' as const),
      direction: fc.constantFrom('row' as const, 'column' as const),
      children: fc.array(fc.record({ shape: tie('shape'), size: legacySize }), {
        minLength: 1,
        maxLength: 4,
      }),
    }),
  ),
})).shape

/**
 * Random layouts as the previous release stored them: week strip panels and up to four drawers,
 * ids unique. When `valid`, the previous release accepted them: each page, the calendar and the
 * strip at most once, and a selected page. Otherwise pages may repeat or none be selected.
 */
export function anyLegacyLayout({ valid }: { valid: boolean }): fc.Arbitrary<LegacyLayout> {
  const drawer = fc.option(
    fc.record({
      shape: legacyShape,
      size: fc.oneof(fc.constantFrom(0.1, 0.45), fc.double({ min: 0.1, max: 0.45, noNaN: true })),
      closeOnBlur: fc.boolean(),
    }),
    // Half of the edges are empty, so that layouts without any drawer come up often.
    { nil: undefined, freq: 2 },
  )
  return fc
    .record({
      main: legacyShape,
      top: drawer,
      left: drawer,
      right: drawer,
      bottom: drawer,
      selected: fc.nat(),
    })
    .map(({ main, selected, ...drawers }) => {
      let nodes = 0
      const panels: Extract<LegacyNode, { type: 'panel' }>[] = []
      const build = (s: LegacyShape): LegacyNode => {
        // The ids the editor makes, so that a new id has to avoid them.
        const id = `${'leaf' in s ? 'panel' : 'split'}-${String(++nodes)}`
        if ('leaf' in s) {
          const node = {
            type: 'panel' as const,
            id,
            panel:
              s.leaf === 'note'
                ? { type: 'note' as const, kind: s.kind, offset: s.offset }
                : { type: s.leaf },
          }
          panels.push(node)
          return node
        }
        return {
          type: s.group,
          id,
          direction: s.direction,
          children: s.children.map((child) => ({ node: build(child.shape), size: child.size })),
        }
      }
      const legacy: LegacyLayout = { main: build(main), drawers: {} }
      for (const edge of ['top', 'left', 'right', 'bottom'] as const) {
        const d = drawers[edge]
        if (d !== undefined)
          legacy.drawers[edge] = {
            node: build(d.shape),
            size: d.size,
            closeOnBlur: d.closeOnBlur,
          }
      }
      if (valid) makeValid(panels, selected)
      return legacy
    })
}

/**
 * Keeps one calendar and one strip, numbers the other panels as pages of their kind, and selects
 * one of them.
 */
function makeValid(panels: Extract<LegacyNode, { type: 'panel' }>[], selected: number): void {
  const seen = new Set<string>()
  const notes = panels.filter(({ panel }) => {
    if (panel.type === 'note' || seen.has(panel.type)) return true
    seen.add(panel.type)
    return false
  })
  // A layout of only the calendar and the strip becomes a single day page where it can.
  if (notes.length === 0) {
    const first = panels[0]
    if (first !== undefined) notes.push(first)
  }
  const kindOf = ({ panel }: (typeof panels)[number]) =>
    panel.type === 'note' ? panel.kind : 'day'
  const chosen = notes[selected % Math.max(notes.length, 1)]
  for (const kind of ['day', 'week'] as const) {
    const pages = notes.filter((node) => kindOf(node) === kind)
    const zero = chosen === undefined ? 0 : Math.max(pages.indexOf(chosen), 0)
    pages.forEach((node, i) => {
      node.panel = { type: 'note', kind, offset: i - zero }
    })
  }
}
