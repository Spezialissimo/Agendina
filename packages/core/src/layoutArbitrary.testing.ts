import fc from 'fast-check'
import type { LayoutNode } from './layout.ts'

type Shape =
  | { leaf: 'note' | 'calendar' }
  | {
      group: 'split' | 'accordion'
      direction: 'row' | 'column'
      children: { shape: Shape; size: number }[]
    }

/**
 * Random layouts for property tests: splits (and accordions, when asked) of day pages and
 * calendars, with unique ids and each day shown once (day `n` is the `n`th page, in order).
 */
export function anyLayout({ accordions }: { accordions: boolean }): fc.Arbitrary<LayoutNode> {
  const { shape } = fc.letrec<{ shape: Shape }>((tie) => ({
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
  }))
  return shape.map((root) => {
    let nodes = 0
    let pages = 0
    const build = (s: Shape): LayoutNode => {
      const id = `n${String(nodes++)}`
      if ('leaf' in s)
        return s.leaf === 'note'
          ? { type: 'panel', id, panel: { type: 'note', kind: 'day', offset: pages++ } }
          : { type: 'panel', id, panel: { type: 'calendar' } }
      return {
        type: s.group,
        id,
        direction: s.direction,
        children: s.children.map((child) => ({ node: build(child.shape), size: child.size })),
      }
    }
    return build(root)
  })
}
