import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { drawerWithPage, openChildId, revealPage, type OpenChildren } from './accordions.ts'
import { ISO_WEEK } from './calendar.ts'
import {
  layoutOf,
  resolveLayout,
  type LayoutNode,
  type NoteView,
  type ResolvedLayout,
  type ResolvedNode,
} from './layout.ts'
import { anyLayout } from './layoutArbitrary.testing.ts'

const FOCUS = '2026-10-28'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})
const group =
  (type: 'split' | 'accordion', direction: 'row' | 'column') =>
  (id: string, ...children: LayoutNode[]): LayoutNode => ({
    type,
    id,
    direction,
    children: children.map((node) => ({ node, size: 1 })),
  })
const row = group('split', 'row')
const stacked = group('accordion', 'column')
const sideBySide = group('accordion', 'row')

const resolved = (layout: LayoutNode): ResolvedLayout =>
  resolveLayout(layoutOf(layout), FOCUS, ISO_WEEK)

const WEEK = { kind: 'week', key: '2026-10-26' } as const
const TODAY = { kind: 'day', key: '2026-10-28' } as const
const TOMORROW = { kind: 'day', key: '2026-10-29' } as const
const IN_TWO_DAYS = { kind: 'day', key: '2026-10-30' } as const

const accordion = {
  id: 'acc',
  children: [{ node: { id: 'first' } }, { node: { id: 'second' } }],
}

describe('openChildId', () => {
  it('opens the first child when none is stored', () => {
    expect(openChildId(accordion, {})).toBe('first')
    expect(openChildId(accordion, { other: 'second' })).toBe('first')
  })

  it('opens the stored child', () => {
    expect(openChildId(accordion, { acc: 'second' })).toBe('second')
  })

  it('opens the first child when the stored one is gone', () => {
    expect(openChildId(accordion, { acc: 'removed' })).toBe('first')
  })

  it('opens the initial child when none is stored, or that is gone', () => {
    const withInitial = { ...accordion, initial: 'second' }

    expect(openChildId(withInitial, {})).toBe('second')
    expect(openChildId(withInitial, { acc: 'removed' })).toBe('second')
    expect(openChildId(withInitial, { acc: 'first' })).toBe('first')
  })

  it('opens the first child when the initial one is gone', () => {
    expect(openChildId({ ...accordion, initial: 'removed' }, {})).toBe('first')
  })
})

describe('revealPage', () => {
  // An accordion of the week and of a nested accordion of tomorrow and the day after.
  const layout = resolved(
    row(
      'pages',
      note('today', 'day', 0),
      stacked(
        'outer',
        note('week', 'week', 0),
        sideBySide('inner', note('tomorrow', 'day', 1), note('later', 'day', 2)),
      ),
    ),
  )

  it('opens the child holding the page, in every accordion around it', () => {
    expect(revealPage(layout, IN_TWO_DAYS, {})).toEqual({ outer: 'inner', inner: 'later' })
    expect(revealPage(layout, TOMORROW, { outer: 'week', inner: 'later', gone: 'x' })).toEqual({
      outer: 'inner',
      inner: 'tomorrow',
      gone: 'x',
    })
  })

  it('finds a page by its panel too', () => {
    expect(revealPage(layout, { panel: 'later' }, {})).toEqual({ outer: 'inner', inner: 'later' })
    expect(revealPage(layout, { panel: 'gone' }, {})).toEqual({})
  })

  it('changes nothing when the page is already open', () => {
    const open: OpenChildren = { outer: 'inner', inner: 'later' }
    expect(revealPage(layout, IN_TWO_DAYS, open)).toBe(open)
    // Open by default: the first child of each.
    const none: OpenChildren = {}
    expect(revealPage(layout, WEEK, none)).toBe(none)
    expect(revealPage(layout, TODAY, none)).toBe(none)
  })

  it('changes nothing for a page the layout does not show', () => {
    const open: OpenChildren = { outer: 'week' }
    expect(revealPage(layout, { kind: 'day', key: '2026-11-30' }, open)).toBe(open)
  })
})

describe('revealPage in any layout', () => {
  it('opens every accordion on the way to any page it shows', () => {
    fc.assert(
      fc.property(anyLayout({ accordions: true }), anyOpenChildren, (layout, stored) => {
        const tree = resolved(layout)
        for (const { view, path } of pathsToPages(tree.main)) {
          const open = revealPage(tree, view, stored)
          for (const { accordion, child } of path) {
            expect(openChildId(accordion, open)).toBe(child)
          }
        }
      }),
    )
  })
})

const someIds = Array.from({ length: 10 }, (_, i) => `n${String(i)}`)
/** Stored open children: ids of the layout's nodes, some of them not children of the accordion. */
const anyOpenChildren = fc.dictionary(
  fc.constantFrom(...someIds),
  fc.constantFrom(...someIds, 'gone'),
)

type AccordionStep = {
  accordion: Extract<ResolvedNode, { type: 'accordion' }>
  child: string
}

/** Every note page of `layout`, with the accordions around it and the child of each holding it. */
function pathsToPages(
  layout: ResolvedNode,
  path: AccordionStep[] = [],
): { view: NoteView; path: AccordionStep[] }[] {
  if (layout.type === 'panel')
    return layout.view.type === 'note' ? [{ view: layout.view, path }] : []
  return layout.children.flatMap(({ node }) =>
    pathsToPages(
      node,
      layout.type === 'accordion' ? [...path, { accordion: layout, child: node.id }] : path,
    ),
  )
}

describe('a notes browser among the pages', () => {
  const browser: LayoutNode = { type: 'panel', id: 'browser', panel: { type: 'notesBrowser' } }

  it('is passed over when a page beside it in an accordion is opened', () => {
    const layout = resolved(stacked('acc', browser, note('today', 'day', 0)))

    expect(revealPage(layout, TODAY, {})).toEqual({ acc: 'today' })
    expect(revealPage(layout, TOMORROW, {})).toEqual({})
  })

  it('shares a drawer with a page that is looked for', () => {
    const layout = resolveLayout(
      layoutOf(note('today', 'day', 0), {
        left: {
          node: row('side', browser, note('next', 'day', 1)),
          size: 0.3,
          closeOnBlur: false,
        },
      }),
      FOCUS,
      ISO_WEEK,
    )

    expect(drawerWithPage(layout, TOMORROW)).toBe('left')
    expect(drawerWithPage(layout, TODAY)).toBeUndefined()
  })
})

describe('pages in drawers', () => {
  const withDrawers = resolveLayout(
    layoutOf(note('today', 'day', 0), {
      left: {
        node: stacked('shelf', note('later', 'day', 2), note('next', 'day', 1)),
        size: 0.3,
        closeOnBlur: false,
      },
      right: { node: note('week', 'week', 0), size: 0.3, closeOnBlur: true },
    }),
    FOCUS,
    ISO_WEEK,
  )

  it('opens the accordion around a page in a drawer', () => {
    expect(revealPage(withDrawers, TOMORROW, { shelf: 'later' })).toEqual({ shelf: 'next' })
    expect(revealPage(withDrawers, TOMORROW, { shelf: 'next' })).toEqual({ shelf: 'next' })
  })

  it('names the drawer holding a page, and none for a page in the main area', () => {
    expect(drawerWithPage(withDrawers, TOMORROW)).toBe('left')
    expect(drawerWithPage(withDrawers, WEEK)).toBe('right')
    expect(drawerWithPage(withDrawers, { panel: 'next' })).toBe('left')
    expect(drawerWithPage(withDrawers, { panel: 'today' })).toBeUndefined()
    expect(drawerWithPage(withDrawers, TODAY)).toBeUndefined()
    expect(drawerWithPage(withDrawers, { kind: 'day', key: '2030-01-01' })).toBeUndefined()
  })
})
