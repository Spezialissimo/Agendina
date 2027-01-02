import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ISO_WEEK } from './calendar.ts'
import { layoutOf, resolveLayout, type Drawers, type LayoutNode } from './layout.ts'
import { anyLayoutWithDrawers } from './layoutArbitrary.testing.ts'
import { shownNotes, type OpenNotes } from './openNotes.ts'

const day = (id: string, offset = 0): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind: 'day', offset },
})
const browser: LayoutNode = { type: 'panel', id: 'browser', panel: { type: 'notesBrowser' } }
const group = (type: 'split' | 'accordion', ...nodes: LayoutNode[]): LayoutNode => ({
  type,
  id: 'group',
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 })),
})
const resolved = (main: LayoutNode, drawers: Drawers = {}) =>
  resolveLayout(layoutOf(main, drawers), '2026-12-26', ISO_WEEK)
const cover = (note: string) => ({ note, over: 'day/2026-12-26' })
const ALL_CLOSED = { children: {}, drawers: [] }

describe('shownNotes', () => {
  it('shows the note the browser stands on, to be edited there', () => {
    const shown = shownNotes(resolved(group('split', day('day'), browser)), ALL_CLOSED, {
      browser: 'plan',
      covers: {},
    })

    expect([...shown]).toEqual([['browser', { note: 'plan', editable: true }]])
  })

  it('leaves out a browser in a closed drawer or accordion part', () => {
    const open: OpenNotes = { browser: 'plan', covers: {} }
    const drawer = resolved(day('day'), {
      left: { node: browser, size: 0.3, closeOnBlur: true },
    })
    expect(shownNotes(drawer, ALL_CLOSED, open).size).toBe(0)
    expect(shownNotes(drawer, { children: {}, drawers: ['left'] }, open).size).toBe(1)

    const accordion = resolved(group('accordion', day('day'), browser))
    expect(shownNotes(accordion, ALL_CLOSED, open).size).toBe(0)
    expect(shownNotes(accordion, { children: { group: 'browser' }, drawers: [] }, open).size).toBe(
      1,
    )
  })

  it('lets a note be edited in the browser rather than where it covers a page', () => {
    const layout = resolved(group('split', day('day'), day('next', 1), browser))
    const covers = { day: cover('plan'), next: cover('home') }

    const shown = shownNotes(layout, ALL_CLOSED, { browser: 'plan', covers })

    expect(shown.get('browser')).toEqual({ note: 'plan', editable: true })
    expect(shown.get('day')).toEqual({ note: 'plan', editable: false })
    expect(shown.get('next')).toEqual({ note: 'home', editable: true })
  })

  it('lets a note be edited over a page while the browser on it is not on screen', () => {
    const layout = resolved(group('accordion', day('day'), browser))

    const shown = shownNotes(layout, ALL_CLOSED, {
      browser: 'plan',
      covers: { day: cover('plan') },
    })

    expect([...shown]).toEqual([['day', { note: 'plan', editable: true }]])
  })

  it('lets each note on screen be edited in exactly one panel', () => {
    const note = fc.constantFrom('root', 'plan', 'home')
    fc.assert(
      fc.property(
        anyLayoutWithDrawers({ accordions: true }),
        note,
        fc.array(note, { minLength: 30, maxLength: 30 }),
        fc.subarray(['left', 'right'] as const),
        (layout, stands, notes, drawers) => {
          const covers = Object.fromEntries(notes.map((n, i) => [`n${String(i)}`, cover(n)]))
          const shown = shownNotes(
            resolveLayout(layout, '2026-12-26', ISO_WEEK),
            { children: {}, drawers },
            { browser: stands, covers },
          )

          const all = [...shown.values()]
          for (const each of new Set(all.map((s) => s.note))) {
            expect(all.filter((s) => s.note === each && s.editable)).toHaveLength(1)
          }
        },
      ),
    )
  })
})
