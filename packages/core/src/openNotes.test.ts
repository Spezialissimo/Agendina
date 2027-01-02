import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { drawerWithPage, revealPage } from './accordions.ts'
import { ISO_WEEK } from './calendar.ts'
import {
  DRAWER_EDGES,
  layoutOf,
  resolveLayout,
  selectedNote,
  type Drawers,
  type LayoutNode,
} from './layout.ts'
import { anyLayoutWithDrawers } from './layoutArbitrary.testing.ts'
import {
  coversOn,
  openNoteAt,
  pageId,
  resolvedPanels,
  shownNotes,
  whereNoteOpens,
  type Covers,
  type OnScreen,
  type OpenNotes,
} from './openNotes.ts'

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
const cover = (note: string, day = '2026-12-26') => ({ note, over: `day/${day}` })
const ALL_CLOSED: OnScreen = { openChildren: {}, openDrawers: [] }

describe('shownNotes', () => {
  it('shows the note the browser stands on, to be edited there', () => {
    const shown = shownNotes(
      resolved(group('split', day('day'), browser)),
      { browser: 'plan', covers: {} },
      ALL_CLOSED,
    )

    expect([...shown]).toEqual([['browser', { note: 'plan', role: 'browser', editable: true }]])
  })

  it('leaves out a browser in a closed drawer or accordion part', () => {
    const open: OpenNotes = { browser: 'plan', covers: {} }
    const drawer = resolved(day('day'), {
      left: { node: browser, size: 0.3, closeOnBlur: true },
    })
    expect(shownNotes(drawer, open, ALL_CLOSED).size).toBe(0)
    expect(shownNotes(drawer, open, { openChildren: {}, openDrawers: ['left'] }).size).toBe(1)

    const accordion = resolved(group('accordion', day('day'), browser))
    expect(shownNotes(accordion, open, ALL_CLOSED).size).toBe(0)
    const other = { openChildren: { group: 'browser' }, openDrawers: [] }
    expect(shownNotes(accordion, open, other).size).toBe(1)
  })

  it('lets a note be edited in the browser rather than where it covers a page', () => {
    const layout = resolved(group('split', day('day'), day('next', 1), browser))
    const covers = { day: cover('plan'), next: cover('home', '2026-12-27') }

    const shown = shownNotes(layout, { browser: 'plan', covers }, ALL_CLOSED)

    expect(shown.get('browser')).toEqual({ note: 'plan', role: 'browser', editable: true })
    expect(shown.get('day')).toEqual({ note: 'plan', role: 'cover', editable: false })
    expect(shown.get('next')).toEqual({ note: 'home', role: 'cover', editable: true })
  })

  it('lets a note be edited over a page while the browser on it is not on screen', () => {
    const layout = resolved(group('accordion', day('day'), browser))

    const covers = { day: cover('plan') }
    const shown = shownNotes(layout, { browser: 'plan', covers }, ALL_CLOSED)

    expect([...shown]).toEqual([['day', { note: 'plan', role: 'cover', editable: true }]])
  })

  it('leaves out a note over a page that its panel does not show', () => {
    const layout = resolved(group('split', day('day'), day('next', 1)))
    const covers = { day: cover('plan', '2026-12-25'), next: cover('home'), gone: cover('plan') }

    expect(shownNotes(layout, { browser: 'root', covers }, ALL_CLOSED).size).toBe(0)
  })

  it('lets each note on screen be edited in exactly one panel', () => {
    fc.assert(
      fc.property(anyState, ({ layout, open, on }) => {
        const all = [...shownNotes(layout, open, on).values()]
        for (const each of new Set(all.map((s) => s.note))) {
          expect(all.filter((s) => s.note === each && s.editable)).toHaveLength(1)
        }
      }),
    )
  })
})

const NOTES = ['root', 'plan', 'home', 'apps']
const anyNote = fc.constantFrom(...NOTES)

/** Any layout, what is on screen of it and what is open in it, also over pages it does not show. */
const anyState = fc
  .record({
    layout: anyLayoutWithDrawers({ accordions: true }),
    browser: anyNote,
    covered: fc.array(fc.option(fc.record({ note: anyNote, stale: fc.boolean() })), {
      minLength: 40,
      maxLength: 40,
    }),
    opened: fc.array(fc.nat(), { minLength: 40, maxLength: 40 }),
    openDrawers: fc.subarray([...DRAWER_EDGES]),
  })
  .map(({ layout: made, browser, covered, opened, openDrawers }) => {
    const layout = resolveLayout(made, '2026-12-26', ISO_WEEK)
    const covers: Record<string, Covers[string]> = {}
    resolvedPanels(layout).forEach(({ id, view }, i) => {
      const over = covered[i]
      if (over == null || view.type !== 'note') return
      covers[id] = { note: over.note, over: over.stale ? 'day/2020-01-01' : pageId(view) }
    })
    const openChildren: Record<string, string> = {}
    let at = 0
    const visit = (node: LayoutNode) => {
      if (node.type === 'panel') return
      if (node.type === 'accordion') {
        const child = node.children[(opened[at++] ?? 0) % node.children.length]
        if (child !== undefined) openChildren[node.id] = child.node.id
      }
      for (const child of node.children) visit(child.node)
    }
    for (const tree of [made.main, made.drawers.left?.node, made.drawers.right?.node]) {
      if (tree !== undefined) visit(tree)
    }
    const open: OpenNotes = { browser, covers }
    return { layout, open, on: { openChildren, openDrawers } satisfies OnScreen }
  })

describe('whereNoteOpens', () => {
  const beside = (...nodes: LayoutNode[]) => resolved(group('split', ...nodes))
  const nothing: OpenNotes = { browser: 'root', covers: {} }

  it('goes to where the note is on screen, before anything else', () => {
    const layout = beside(day('day'), day('next', 1), browser)
    const covers = { next: cover('plan', '2026-12-27') }

    expect(whereNoteOpens(layout, { browser: 'root', covers }, ALL_CLOSED, 'plan', 'day')).toEqual({
      panelId: 'next',
      action: 'focus',
    })
    // In both: where it is edited.
    expect(whereNoteOpens(layout, { browser: 'plan', covers }, ALL_CLOSED, 'plan', 'day')).toEqual({
      panelId: 'browser',
      action: 'focus',
    })
  })

  it('goes to where the note is in a closed drawer or part of an accordion', () => {
    const drawer = resolved(day('day'), {
      left: { node: day('next', 1), size: 0.3, closeOnBlur: false },
    })
    const covers = { next: cover('plan', '2026-12-27') }
    const there = { panelId: 'next', action: 'focus' }
    const open = { browser: 'root', covers }
    expect(whereNoteOpens(drawer, open, ALL_CLOSED, 'plan', 'day')).toEqual(there)
    const accordion = resolved(group('accordion', day('day'), day('next', 1)))
    expect(whereNoteOpens(accordion, open, ALL_CLOSED, 'plan', 'day')).toEqual(there)
  })

  it('takes the browser, also a closed one', () => {
    const accordion = resolved(group('accordion', day('day'), browser))

    expect(whereNoteOpens(accordion, nothing, ALL_CLOSED, 'plan', 'day')).toEqual({
      panelId: 'browser',
      action: 'browse',
    })
  })

  it('covers the page it is opened from, or else the selected one on screen', () => {
    const layout = beside(day('before', -1), day('day'), day('next', 1))
    const at = (from: string | undefined) =>
      whereNoteOpens(layout, nothing, ALL_CLOSED, 'plan', from)

    expect(at('next')).toEqual({ panelId: 'next', action: 'cover' })
    expect(at(undefined)).toEqual({ panelId: 'day', action: 'cover' })
    expect(at('gone')).toEqual({ panelId: 'day', action: 'cover' })
  })

  it('covers a page on screen rather than the selected one that is not', () => {
    const layout = resolved(day('next', 1), {
      left: { node: day('day'), size: 0.3, closeOnBlur: false },
    })

    expect(whereNoteOpens(layout, nothing, ALL_CLOSED, 'plan', undefined)?.panelId).toBe('next')
  })

  it('follows its rules in order in any layout, and the note is then on screen', () => {
    fc.assert(
      fc.property(anyState, anyNote, fc.nat(), ({ layout, open, on }, note, pick) => {
        const panels = resolvedPanels(layout)
        const from = [undefined, ...panels.map(({ id }) => id)][pick % (panels.length + 1)]
        const opening = whereNoteOpens(layout, open, on, note, from)
        if (opening === undefined) throw new Error('a layout has a page')
        const { panelId, action } = opening
        const panel = panels.find(({ id }) => id === panelId)
        const browserAt = panels.find(({ view }) => view.type === 'notesBrowser')
        const covering = Object.entries(coversOn(layout, open.covers))

        const onScreen = [...shownNotes(layout, open, on)].filter(([, s]) => s.note === note)
        const inLayout =
          (browserAt !== undefined && open.browser === note) ||
          covering.some(([, over]) => over.note === note)
        if (onScreen.length > 0) {
          expect(action).toBe('focus')
          expect(onScreen.find(([, s]) => s.editable)?.[0]).toBe(panelId)
        } else if (inLayout) expect(action).toBe('focus')
        else if (browserAt !== undefined) {
          expect(opening).toEqual({ panelId: browserAt.id, action: 'browse' })
        } else {
          expect(action).toBe('cover')
          expect(panel?.view.type).toBe('note')
          const source = panels.find(({ id }) => id === from)
          if (source?.view.type === 'note') expect(panelId).toBe(from)
        }

        // Applied, with its panel brought on screen, it shows there and can be edited there.
        const next = openNoteAt(layout, open, opening, note)
        const drawer = drawerWithPage(layout, { panel: panelId })
        const shown = shownNotes(layout, next, {
          openChildren: revealPage(layout, { panel: panelId }, on.openChildren),
          openDrawers: drawer === undefined ? on.openDrawers : [...on.openDrawers, drawer],
        })
        expect(shown.get(panelId)).toMatchObject({ note, editable: true })

        // Nothing else moved.
        const all = resolvedPanels(layout).map(({ id }) => id)
        const after = coversOn(layout, next.covers)
        const shownThere = panel?.view.type === 'notesBrowser' ? next.browser : after[panelId]?.note
        expect(shownThere).toBe(note)
        for (const id of all.filter((id) => id !== panelId)) {
          expect(after[id]).toEqual(coversOn(layout, open.covers)[id])
        }
        if (action === 'focus') expect(next).toEqual(open)
      }),
    )
  })
})

describe('coversOn', () => {
  const layout = resolved(group('split', day('day'), day('next', 1)))
  const covers = { day: cover('plan'), next: cover('home', '2026-12-27') }

  it('keeps the notes whose page is still in its panel', () => {
    expect(coversOn(layout, covers)).toEqual(covers)
    const week: LayoutNode = {
      type: 'panel',
      id: 'week',
      panel: { type: 'note', kind: 'week', offset: 0 },
    }
    const open = { week: { note: 'plan', over: 'week/2026-12-21' }, day: cover('home') }
    const on = (focus: '2026-12-27' | '2026-12-28') =>
      coversOn(resolveLayout(layoutOf(group('split', week, day('day'))), focus, ISO_WEEK), open)
    // Sunday is in the same week, Monday in the next.
    expect(on('2026-12-27')).toEqual({ week: open.week })
    expect(on('2026-12-28')).toEqual({})
  })

  it('takes the note off the page that was asked for, in each panel that shows it', () => {
    expect(coversOn(layout, covers, 'day')).toEqual({ next: covers.next })
    // Without a week page, a link to a week goes to the day.
    expect(coversOn(layout, covers, 'week')).toEqual({ next: covers.next })
    const twice = resolved(group('split', day('day'), day('again')))
    expect(coversOn(twice, { day: cover('plan'), again: cover('home') }, 'day')).toEqual({})
  })

  it('never covers the page that a link has selected', () => {
    fc.assert(
      fc.property(anyState, fc.constantFrom('day' as const, 'week' as const), (state, side) => {
        const { layout, open } = state
        const page = selectedNote(layout, side) ?? selectedNote(layout, 'day')
        if (page === undefined) throw new Error('a layout has a selected page')

        const left = coversOn(layout, open.covers, side)

        expect(Object.values(left).map(({ over }) => over)).not.toContain(pageId(page))
        for (const [id, each] of Object.entries(left)) expect(open.covers[id]).toEqual(each)
      }),
    )
  })
})
