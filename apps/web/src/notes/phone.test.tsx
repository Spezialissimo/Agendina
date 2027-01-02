import { ROOT_NOTE } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetUnsavedOpenChildren } from '../planner/openChildren.ts'
import { placeCursor, typeInto } from '../test/editor.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const HOME = '3f2a0000-0000-4000-8000-000000000002'
const KITCHEN = '3f2a0000-0000-4000-8000-000000000003'

const DAY = 'Monday, October 26, 2026'
const WEEK = 'Week 44'
const DAY_EDGE = 'Back to Monday, Oct 26'
const ACCORDIONS = 'agendina.accordions'

describe('notes on the phone', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.createNote({ key: KITCHEN, title: 'Kitchen', parentKey: HOME })
    await api.saveNote('note', HOME, `on [Monday](/day/2026-10-26), [Apps](/note/${APPS})`, 1)
    await api.saveNote('note', APPS, `to [Home](/note/${HOME})`, 1)
    await api.saveNote('day', '2026-10-26', `see [Home](/note/${HOME})`, 0)
    await api.saveNote('week', '2026-10-26', `one of [Apps](/note/${APPS})`, 0)
  })

  afterEach(async () => {
    cleanup()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'startViewTransition')
    localStorage.clear()
    forgetOpenNotes()
    forgetUnsavedOpenChildren()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  // The path of a note over a page has a "Notes" too.
  const bar = (name: string) => {
    const found = screen
      .getAllByRole('button', { name })
      .find((each) => each.matches('.accordion-bar'))
    if (found === undefined) throw new Error(`no bar ${name}`)
    return found
  }
  const bars = () =>
    [...document.querySelectorAll('.accordion-bar')].map((each) => each.getAttribute('aria-label'))
  const strip = () => within(screen.getByRole('navigation', { name: 'Week' }))
  /** The page on screen: there is only one, with the parts before and after it closed. */
  const expectOpen = async (name: string, closed: string[]) => {
    expect(await text(name)).toBeVisible()
    expect(document.querySelectorAll('[data-panel]')).toHaveLength(1)
    expect(bars()).toEqual(closed)
  }
  const expectNoCursor = async () => {
    await act(rest)
    expect(document.activeElement?.closest('[data-editor], textarea') ?? null).toBeNull()
  }
  /** Today is Monday 26 October 2026 (ISO week 44). */
  const start = (path: string | InitialEntry[] = '/day/2026-10-26') =>
    renderApp(server, path, { screen: 'phone' })
  const open = async () => {
    const view = start()
    await text(DAY)
    return view
  }
  type View = ReturnType<typeof start>
  const back = ({ router }: View) => act(() => router.navigate(-1))
  const forward = ({ router }: View) => act(() => router.navigate(1))
  const follow = async (name: string) => {
    const link = await screen.findByRole('link', { name })
    fireEvent.pointerDown(link, { pointerType: 'touch', pointerId: 1 })
    fireEvent.mouseDown(link, { detail: 1 })
    fireEvent.click(link, { detail: 1 })
  }
  const card = async (name: RegExp) =>
    within(await screen.findByRole('region', { name: /^Notes inside/ })).findByRole('button', {
      name,
    })
  const openApps = async () => {
    tap(bar('Notes'))
    tap(await card(/^Apps/))
    await text('Apps')
  }

  describe('in the accordion', () => {
    it('are the part above the day, which is open at first, and the week', async () => {
      await open()

      await expectOpen(DAY, ['Notes', WEEK])
      const [notes, week] = [bar('Notes'), bar(WEEK)]
      const day = await text(DAY)
      // As they are read, too.
      expect(notes.compareDocumentPosition(day)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(day.compareDocumentPosition(week)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(notes).toHaveAttribute('aria-expanded', 'false')
      expect(notes).toHaveTextContent(/^Notes$/)
    })

    it('have an arrow on each bar to where its page opens', async () => {
      await open()
      const arrow = (name: string) => bar(name).querySelector('path')?.getAttribute('d')
      const [down, up] = [arrow('Notes'), arrow(WEEK)]
      expect(down).not.toBe(up)

      tap(bar('Notes'))
      await expectOpen('Notes', [DAY, WEEK])
      expect([arrow(DAY), arrow(WEEK)]).toEqual([up, up])

      tap(bar(WEEK))
      await expectOpen(WEEK, ['Notes', DAY])
      expect([arrow('Notes'), arrow(DAY)]).toEqual([down, down])
    })

    it.each([
      ['the week', 'week', WEEK, ['Notes', DAY]],
      ['the day', 'day', DAY, ['Notes', WEEK]],
      ['a part there is not', '0', DAY, ['Notes', WEEK]],
    ])('leave open what was before there were notes here: %s', async (_, stored, name, closed) => {
      localStorage.setItem(
        ACCORDIONS,
        JSON.stringify({ 'phone-journal': { 'phone-pages': stored } }),
      )
      start()

      await expectOpen(name, closed)
    })

    it('open from their bar with the status and the text size, and no cursor', async () => {
      await open()

      tap(bar('Notes'))

      await expectOpen('Notes', [DAY, WEEK])
      expect(screen.getByRole('button', { name: /^Aa/ })).toBeVisible()
      await expectNoCursor()
    })

    it('save what was typed in a part that closes', async () => {
      await open()
      await openApps()
      const apps = await text('Apps')
      tap(apps)
      placeCursor(apps, 0)
      fireEvent.keyDown(apps, { key: 'm' })
      typeInto(apps, ' and more')

      tap(bar(DAY))

      await text(DAY)
      await expectNoCursor()
      await waitFor(async () => {
        expect((await api.getNote('note', APPS))?.content).toMatch(/ and more$/)
      })
    })
  })

  describe('each part', () => {
    it('keeps the note open in it or over it while another part is open', async () => {
      await open()
      await openApps()
      // The bar stands for the part, not for the note open in it.
      tap(bar(DAY))
      await expectOpen(DAY, ['Notes', WEEK])
      await follow('Home')
      await expectOpen('Home', ['Notes', WEEK])

      tap(bar('Notes'))
      await expectOpen('Apps', [DAY, WEEK])
      tap(bar(WEEK))
      await expectOpen(WEEK, ['Notes', DAY])
      tap(bar(DAY))
      await expectOpen('Home', ['Notes', WEEK])

      tap(screen.getByRole('button', { name: DAY_EDGE }))
      await expectOpen(DAY, ['Notes', WEEK])
    })

    it('has it again after a reload', async () => {
      const { router, unmount } = await open()
      await openApps()
      tap(bar(DAY))
      await text(DAY)
      await follow('Home')
      await text('Home')
      const { pathname } = router.state.location
      const state = router.state.location.state as unknown
      unmount()
      forgetOpenNotes()

      start([{ pathname, state }])

      await expectOpen('Home', ['Notes', WEEK])
      expect(screen.getByRole('button', { name: DAY_EDGE })).toBeVisible()
      tap(bar('Notes'))
      await expectOpen('Apps', [DAY, WEEK])
    })
  })

  describe('a link', () => {
    it('opens a note over the page it is in, without the cursor', async () => {
      await open()

      await follow('Home')

      await expectOpen('Home', ['Notes', WEEK])
      expect(screen.getByRole('button', { name: DAY_EDGE })).toBeVisible()
      await expectNoCursor()
      // So do the notes inside it.
      tap(await card(/^Kitchen/))
      await expectOpen('Kitchen', ['Notes', WEEK])
      expect(screen.getByRole('button', { name: DAY_EDGE })).toBeVisible()
    })

    it('opens a note in Notes from there', async () => {
      await open()
      await openApps()

      await follow('Home')

      await expectOpen('Home', [DAY, WEEK])
      expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull()
    })

    it('to a note that is open in a closed part goes there', async () => {
      await open()
      await openApps()
      tap(bar(WEEK))
      await text(WEEK)

      await follow('Apps')

      await expectOpen('Apps', [DAY, WEEK])
      await expectNoCursor()
    })

    it('to a day opens the day', async () => {
      await open()
      tap(bar('Notes'))
      tap(await card(/^Home/))
      await text('Home')

      await follow('Monday')

      await expectOpen(DAY, ['Notes', WEEK])
      await expectNoCursor()
    })
  })

  describe('while Notes is open', () => {
    // In use or not: a tap in its text leaves the cursor there.
    describe.each([
      ['untouched', false],
      ['written in', true],
    ])('%s', (_, isWrittenIn) => {
      const note = isWrittenIn ? 'Apps' : 'Notes'
      const openNotes = async () => {
        await open()
        if (!isWrittenIn) {
          tap(bar('Notes'))
          await text('Notes')
          return
        }
        await openApps()
        const editor = await text('Apps')
        tap(editor)
        placeCursor(editor, 0)
      }

      it('a day in the strip opens the day', async () => {
        await openNotes()

        tap(strip().getByRole('link', { name: /^Tue 27/ }))

        await expectOpen('Tuesday, October 27, 2026', ['Notes', WEEK])
      })

      it('the day that is selected already opens too', async () => {
        await openNotes()

        tap(strip().getByRole('link', { name: /^Mon 26/ }))

        await expectOpen(DAY, ['Notes', WEEK])
      })

      it('Today opens the day', async () => {
        await openNotes()

        tap(screen.getByRole('button', { name: 'Today' }))

        await expectOpen(DAY, ['Notes', WEEK])
      })

      it.each([
        ['Next week', 'Monday, November 2, 2026', 'Week 45', /^Mon 2,?/],
        ['Previous week', 'Monday, October 19, 2026', 'Week 43', /^Mon 19/],
      ])('%s leaves it open, and changes the bars', async (arrow, day, week, selected) => {
        await openNotes()

        tap(strip().getByRole('button', { name: arrow }))

        await waitFor(() => {
          expect(bars()).toEqual([day, week])
        })
        await expectOpen(note, [day, week])
        expect(strip().getByRole('link', { name: selected })).toHaveAttribute(
          'aria-current',
          'date',
        )
      })
    })
  })

  describe('"Open Notes"', () => {
    it('opens the part by touch without the cursor', async () => {
      await open()
      tap(screen.getByRole('button', { name: 'Commands' }))

      tap(screen.getByRole('option', { name: 'Open Notes' }))

      await expectOpen('Notes', [DAY, WEEK])
      await expectNoCursor()
    })

    it('opens the part, not a note over the day, also when that showed another note', async () => {
      await open()
      await openApps()
      tap(bar(DAY))
      await text(DAY)
      tap(screen.getByRole('button', { name: 'Commands' }))

      tap(screen.getByRole('option', { name: 'Open Notes' }))

      await expectOpen('Notes', [DAY, WEEK])
    })

    it('opens the part with the cursor by keyboard', async () => {
      const { user } = await open()

      await user.keyboard('{Meta>}k{/Meta}Open Notes{Enter}')

      await expectOpen('Notes', [DAY, WEEK])
      await waitFor(async () => {
        expect(await text('Notes')).toHaveFocus()
      })
    })
  })

  describe('Back and Forward', () => {
    it('open the part in which they open or close a note', async () => {
      const view = await open()
      await openApps()
      tap(bar(DAY))
      await text(DAY)
      await follow('Home')
      await text('Home')
      tap(bar(WEEK))
      await text(WEEK)

      await back(view)
      await expectOpen(DAY, ['Notes', WEEK])
      await back(view)
      await expectOpen('Notes', [DAY, WEEK])
      await forward(view)
      await expectOpen('Apps', [DAY, WEEK])
      await forward(view)
      await expectOpen('Home', ['Notes', WEEK])
      await expectNoCursor()
    })

    it('leave the open part as it is when they go to another day', async () => {
      const view = await open()
      tap(strip().getByRole('button', { name: 'Next week' }))
      await text('Monday, November 2, 2026')
      tap(bar('Notes'))
      await text('Notes')

      await back(view)

      await waitFor(() => {
        expect(bars()).toEqual([DAY, WEEK])
      })
      await expectOpen('Notes', [DAY, WEEK])
    })
  })

  it('opens the address of a note in Notes, without an entry of its own', async () => {
    const { router } = start(`/note/${KITCHEN}`)

    await expectOpen('Kitchen', [DAY, WEEK])
    expect(router.state.location.pathname).toBe('/day/2026-10-26')
    expect(router.state.historyAction).toBe('REPLACE')
  })

  describe('a page sliding in', () => {
    const motion = () =>
      document.querySelector<HTMLElement>('.accordion-child')?.style.viewTransitionClass

    it('comes from the side its bar was on', async () => {
      await open()
      const opens = async (name: string) => {
        tap(bar(name))
        await text(name)
        return motion()
      }

      expect(await opens('Notes')).toBe('phone-page from-above')
      expect(await opens(DAY)).toBe('phone-page')
      expect(await opens(WEEK)).toBe('phone-page')
      expect(await opens(DAY)).toBe('phone-page from-above')
      expect(await opens(WEEK)).toBe('phone-page')
      expect(await opens('Notes')).toBe('phone-page from-above')
    })

    it('does not where the system asks for less motion', async () => {
      const slides = vi.fn((update?: ViewTransitionUpdateCallback | object) => {
        if (typeof update === 'function') void update()
        return { finished: Promise.resolve() } as unknown as ViewTransition
      })
      document.startViewTransition = slides
      await open()
      tap(bar('Notes'))
      await text('Notes')
      expect(slides).toHaveBeenCalledOnce()

      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }))
      tap(bar(DAY))

      await expectOpen(DAY, ['Notes', WEEK])
      expect(slides).toHaveBeenCalledOnce()
    })
  })
})
