import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { drawerWithPage, revealPage } from './accordions.ts'
import { ISO_WEEK } from './calendar.ts'
import {
  DRAWER_EDGES,
  PHONE_JOURNAL,
  layoutOf,
  resolveLayout,
  selectedNote,
  type Drawers,
  type LayoutNode,
} from './layout.ts'
import { anyLayoutWithDrawers, pinnedKey } from './layoutArbitrary.testing.ts'
import {
  changedPanels,
  coversOn,
  openNoteAt,
  pageId,
  pageUnder,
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
const pinned = (noteKey: string, id = noteKey): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'pinnedNote', noteKey },
})
const group = (type: 'split' | 'accordion', ...nodes: LayoutNode[]): LayoutNode => ({
  type,
  id: 'group',
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 })),
})
const resolved = (main: LayoutNode, drawers: Drawers = {}) =>
  resolveLayout(layoutOf(main, drawers), '2026-12-26', ISO_WEEK)
const cover = (note: string, day = '2026-12-26') => ({ note, over: `day/${day}` })
const overPinned = (note: string, noteKey: string) => ({ note, over: `note/${noteKey}` })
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

  it('lets a note be edited where it is pinned, rather than in the browser or over a page', () => {
    const layout = resolved(group('split', day('day'), browser, pinned('plan')))
    const covers = { day: cover('plan') }

    expect([...shownNotes(layout, { browser: 'plan', covers }, ALL_CLOSED)]).toEqual([
      ['plan', { note: 'plan', role: 'pinned', editable: true }],
      ['browser', { note: 'plan', role: 'browser', editable: false }],
      ['day', { note: 'plan', role: 'cover', editable: false }],
    ])
  })

  it('leaves the note to the browser while the panel it is pinned in is not on screen', () => {
    const layout = resolved(group('split', day('day'), browser), {
      left: { node: pinned('plan'), size: 0.3, closeOnBlur: false },
    })
    const open: OpenNotes = { browser: 'plan', covers: {} }

    expect(shownNotes(layout, open, ALL_CLOSED).get('browser')?.editable).toBe(true)
    const on: OnScreen = { openChildren: {}, openDrawers: ['left'] }
    expect(shownNotes(layout, open, on).get('browser')?.editable).toBe(false)
  })

  it('leaves the note to the browser while another one lies over it', () => {
    const layout = resolved(group('split', day('day'), browser, pinned('plan')))
    const covers = { plan: overPinned('home', 'plan') }

    expect([...shownNotes(layout, { browser: 'plan', covers }, ALL_CLOSED)]).toEqual([
      ['browser', { note: 'plan', role: 'browser', editable: true }],
      ['plan', { note: 'home', role: 'cover', editable: true }],
    ])
  })

  it('shows no note where the pinned one is known to be deleted', () => {
    const layout = resolved(group('split', day('day'), browser, pinned('plan')))
    const on: OnScreen = { ...ALL_CLOSED, deleted: new Set(['plan']) }

    expect([...shownNotes(layout, { browser: 'plan', covers: {} }, on)]).toEqual([
      ['browser', { note: 'plan', role: 'browser', editable: true }],
    ])
    const covers = { plan: overPinned('home', 'plan') }
    expect(shownNotes(layout, { browser: 'root', covers }, on).get('plan')?.note).toBe('home')
  })

  it('leaves out a note over a pinned one that its panel has no longer', () => {
    const layout = resolved(group('split', day('day'), pinned('plan', 'panel')))
    const at = (over: Covers[string]) =>
      shownNotes(layout, { browser: 'root', covers: { panel: over } }, ALL_CLOSED).get('panel')

    expect(at(overPinned('home', 'apps'))).toMatchObject({ note: 'plan', role: 'pinned' })
    // Nor does it lie over itself.
    expect(at(overPinned('plan', 'plan'))).toMatchObject({ note: 'plan', role: 'pinned' })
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

  it('lets a note be edited where it is pinned, else in the browser, else over a page', () => {
    const order = ['pinned', 'browser', 'cover']
    fc.assert(
      fc.property(anyState, ({ layout, open, on }) => {
        const all = [...shownNotes(layout, open, on).values()]
        for (const { note, role } of all.filter((s) => s.editable)) {
          const roles = all.filter((s) => s.note === note).map((s) => order.indexOf(s.role))
          expect(order.indexOf(role)).toBe(Math.min(...roles))
        }
      }),
    )
  })
})

// Some of them are also pinned.
const NOTES = [pinnedKey(0), 'plan', 'home', pinnedKey(1)]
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
      const page = pageUnder(view)
      if (over == null || page === undefined) return
      covers[id] = { note: over.note, over: over.stale ? 'day/2020-01-01' : page }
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

  it('goes to the panel that has the note pinned, also a closed one', () => {
    const at = (layout: ReturnType<typeof resolved>, open = nothing) =>
      whereNoteOpens(layout, open, ALL_CLOSED, 'plan', 'day')
    const there = { panelId: 'plan', action: 'focus' }

    expect(at(beside(day('day'), browser, pinned('plan')))).toEqual(there)
    expect(at(resolved(group('accordion', day('day'), pinned('plan'))))).toEqual(there)
    // In both: where it is edited.
    const both = { browser: 'plan', covers: {} }
    expect(at(beside(day('day'), browser, pinned('plan')), both)).toEqual(there)
  })

  it('takes off what lies over the note where it is pinned, rather than show it elsewhere', () => {
    const layout = beside(day('day'), browser, pinned('plan'))
    const open: OpenNotes = {
      browser: 'root',
      covers: { plan: overPinned('home', 'plan'), day: cover('apps') },
    }

    const opening = whereNoteOpens(layout, open, ALL_CLOSED, 'plan', 'plan')

    expect(opening).toEqual({ panelId: 'plan', action: 'uncover' })
    if (opening === undefined) return
    expect(openNoteAt(layout, open, opening, 'plan')).toEqual({
      browser: 'root',
      covers: { day: cover('apps') },
    })
  })

  it('covers the pinned note rather than a page: the one it is opened from, or else the first', () => {
    const layout = beside(day('day'), pinned('home'), pinned('apps'))
    const at = (from: string | undefined) =>
      whereNoteOpens(layout, nothing, ALL_CLOSED, 'plan', from)

    expect(at('apps')).toEqual({ panelId: 'apps', action: 'cover' })
    expect(at('day')).toEqual({ panelId: 'home', action: 'cover' })
    expect(at(undefined)).toEqual({ panelId: 'home', action: 'cover' })
    const opening = at('apps')
    if (opening === undefined) return
    expect(openNoteAt(layout, nothing, opening, 'plan').covers).toEqual({
      apps: overPinned('plan', 'apps'),
    })
  })

  it('takes the browser rather than cover a pinned note', () => {
    const layout = beside(day('day'), pinned('home'), browser)

    expect(whereNoteOpens(layout, nothing, ALL_CLOSED, 'plan', 'home')).toEqual({
      panelId: 'browser',
      action: 'browse',
    })
  })

  describe('over the page that it is opened from, as on the phone', () => {
    const phone = resolveLayout(PHONE_JOURNAL, '2026-12-26', ISO_WEEK)
    const at = (from: string | undefined, open = nothing) =>
      whereNoteOpens(phone, open, ALL_CLOSED, 'plan', from, { overItsPage: true })

    it('covers that page rather than take the browser', () => {
      expect(at('day')).toEqual({ panelId: 'day', action: 'cover' })
      expect(at('week')).toEqual({ panelId: 'week', action: 'cover' })
    })

    it('takes the browser from there, and from nowhere', () => {
      expect(at('notes')).toEqual({ panelId: 'notes', action: 'browse' })
      expect(at(undefined)).toEqual({ panelId: 'notes', action: 'browse' })
    })

    it('goes to a closed part that has the note', () => {
      const there = (panelId: string) => ({ panelId, action: 'focus' })

      expect(at('day', { browser: 'plan', covers: {} })).toEqual(there('notes'))
      expect(at('week', { browser: 'root', covers: { day: cover('plan') } })).toEqual(there('day'))
    })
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
        const pins = panels.filter(({ view }) => view.type === 'pinnedNote')
        const pinnedAt = pins.find(
          ({ view }) => view.type === 'pinnedNote' && view.noteKey === note,
        )
        const isCovered = covering.some(([id]) => id === pinnedAt?.id)

        const onScreen = [...shownNotes(layout, open, on)].filter(([, s]) => s.note === note)
        const inLayout =
          (browserAt !== undefined && open.browser === note) ||
          covering.some(([, over]) => over.note === note) ||
          (pinnedAt !== undefined && !isCovered)
        if (onScreen.length > 0) {
          expect(action).toBe('focus')
          expect(onScreen.find(([, s]) => s.editable)?.[0]).toBe(panelId)
        } else if (inLayout) expect(action).toBe('focus')
        else if (pinnedAt !== undefined) {
          expect(opening).toEqual({ panelId: pinnedAt.id, action: 'uncover' })
        } else if (browserAt !== undefined) {
          expect(opening).toEqual({ panelId: browserAt.id, action: 'browse' })
        } else if (pins.length > 0) {
          const over = pins.find(({ id }) => id === from) ?? pins[0]
          expect(opening).toEqual({ panelId: over?.id, action: 'cover' })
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
        const view = panel?.view
        const under = view?.type === 'pinnedNote' ? view.noteKey : undefined
        const shownThere =
          view?.type === 'notesBrowser' ? next.browser : (after[panelId]?.note ?? under)
        expect(shownThere).toBe(note)
        for (const id of all.filter((id) => id !== panelId)) {
          expect(after[id]).toEqual(coversOn(layout, open.covers)[id])
        }
        if (action === 'focus') expect(next).toEqual(open)
      }),
    )
  })
})

describe('changedPanels', () => {
  const phone = resolveLayout(PHONE_JOURNAL, '2026-12-26', ISO_WEEK)
  const before: OpenNotes = { browser: 'root', covers: { day: cover('plan') } }

  it('names the panels that show another note, or a note no more', () => {
    expect(changedPanels(phone, before, before)).toEqual([])
    expect(changedPanels(phone, before, { ...before, browser: 'plan' })).toEqual(['notes'])
    expect(changedPanels(phone, before, { ...before, covers: {} })).toEqual(['day'])
    expect(
      changedPanels(phone, before, { browser: 'root', covers: { day: cover('home') } }),
    ).toEqual(['day'])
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

  it('keeps a note over a pinned one on every day, whatever page is asked for', () => {
    const layout = group('split', day('day'), pinned('plan'))
    const covers = { plan: overPinned('home', 'plan'), day: cover('apps') }
    const next = resolveLayout(layoutOf(layout), '2026-12-27', ISO_WEEK)

    expect(coversOn(next, covers)).toEqual({ plan: covers.plan })
    expect(coversOn(resolved(layout), covers, 'day')).toEqual({ plan: covers.plan })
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
