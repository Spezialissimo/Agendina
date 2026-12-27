import { ROOT_NOTE, layoutOf, type Layout, type LayoutNode, type Screen } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { COMMANDS } from '../commands/registry.ts'
import { forgetUnsavedOpenChildren } from '../planner/openChildren.ts'
import { forgetOpenDrawers } from '../planner/openDrawers.ts'
import { editorText, placeCursor, replaceText, typeInto } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const HOME = '3f2a0000-0000-4000-8000-000000000003'
const GONE = '3f2a0000-0000-4000-8000-000000000009'

const DAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const WEEK = 'Week 44'
// Intl puts thin spaces around the dash.
const WEEK_EDGE = /^Back to Week 44, Oct 26\s–\sNov 1, 2026$/
const DAY_EDGE = 'Back to Monday, Oct 26, 2026'

const PALETTE = '{Meta>}k{/Meta}'
const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'
const LEFT = '{Control>}{Shift>}[KeyH]{/Shift}{/Control}'
const RIGHT = '{Control>}{Shift>}[KeyL]{/Shift}{/Control}'

const page = (kind: 'day' | 'week', offset = 0): LayoutNode => ({
  type: 'panel',
  id: `${kind}${String(offset)}`,
  panel: { type: 'note', kind, offset },
})
const browser: LayoutNode = { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }
const group = (type: 'split' | 'accordion', ...children: LayoutNode[]): LayoutNode => ({
  type,
  id: `the-${type}`,
  direction: type === 'split' ? 'row' : 'column',
  children: children.map((node) => ({ node, size: 1 })),
})
const PAGES = layoutOf(group('split', page('week'), page('day'), page('day', 1)))

describe('a note opened over a page', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.saveNote(
      'note',
      APPS,
      `to [Plan](/note/${PLAN}) and [Apps](/note/${APPS})\n\nmine`,
      1,
    )
    await api.saveNote(
      'note',
      PLAN,
      `to [the week](/week/2026-10-26), [Home](/note/${HOME})\n\nmine`,
      1,
    )
    await api.saveNote(
      'week',
      '2026-10-26',
      `[Apps](/note/${APPS})\n\n[old](/note/${GONE})\n\nplain`,
      0,
    )
    await api.saveNote('day', '2026-10-26', `[Apps](/note/${APPS})\n\n[Home](/note/${HOME})`, 0)
  })

  afterEach(async () => {
    cleanup()
    vi.unstubAllGlobals()
    localStorage.clear()
    forgetOpenNotes()
    forgetUnsavedOpenChildren()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  const shows = (name: string) => screen.queryByRole('textbox', { name }) !== null
  const region = (name: string) => screen.getByRole('region', { name })
  // On a line without the cursor, where a click opens it.
  const link = async (where: string, name: string) =>
    within(await screen.findByRole('region', { name: where })).findByRole('link', { name })
  const edge = (name: string | RegExp) => screen.queryByRole('button', { name })
  const cursorIn = async (name: string) => {
    const found = await text(name)
    await waitFor(() => {
      expect(found).toHaveFocus()
    })
    return found
  }
  const panel = (id: string) => document.querySelector<HTMLElement>(`[data-panel="${id}"]`)
  const poll = () => {
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
  }
  const setLayout = async (layout: Layout) => {
    const settings = settingsWithLayout(layout)
    forgetOpenDrawers(settings.layouts.active.desktop)
    await api.saveSettings(settings)
    return settings
  }
  const open = async (
    layout: Layout = PAGES,
    path: string | InitialEntry[] = '/day/2026-10-26',
    on: Screen = 'desktop',
  ) => {
    await setLayout(layout)
    return renderApp(server, path, { screen: on })
  }
  type View = Awaited<ReturnType<typeof open>>
  type User = View['user']
  const back = ({ router }: View) => act(() => router.navigate(-1))
  const forward = ({ router }: View) => act(() => router.navigate(1))
  const listed = () =>
    within(screen.getByRole('dialog', { name: 'Commands' }))
      .queryAllByRole('option')
      .map((option) => option.textContent)
  const command = async (user: User, name: string) => {
    await user.keyboard(PALETTE)
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), name)
    await user.keyboard('{Enter}')
  }
  /** The week with "Apps" over it. */
  const withCover = async (layout?: Layout) => {
    const view = await open(layout)
    await text(WEEK)
    await view.user.click(await link(WEEK, 'Apps'))
    await cursorIn('Apps')
    return view
  }

  describe('from a link', () => {
    it('takes the place of the week, whose edge is the way back', async () => {
      const view = await withCover()

      expect(panel('week0')).toHaveAttribute('data-page-key', APPS)
      expect(shows(WEEK)).toBe(false)
      expect(shows(DAY)).toBe(true)

      await view.user.click(screen.getByRole('button', { name: WEEK_EDGE }))

      await cursorIn(WEEK)
      expect(shows('Apps')).toBe(false)
      expect(edge(WEEK_EDGE)).toBeNull()
      await back(view)
      expect(await text('Apps')).toBeVisible()
    })

    it('takes the place of the day, and leaves the week', async () => {
      const { user } = await open()
      await text(DAY)

      await user.click(await link(DAY, 'Home'))

      await cursorIn('Home')
      expect(edge(DAY_EDGE)).toBeVisible()
      expect(shows(WEEK)).toBe(true)
      expect(shows(DAY)).toBe(false)
    })

    it('goes back one by one with Back, and all at once with the edge', async () => {
      const view = await withCover()
      await view.user.click(await link('Apps', 'Plan'))
      await cursorIn('Plan')
      await view.user.click(await link('Plan', 'Home'))
      await cursorIn('Home')

      await back(view)
      expect(await text('Plan')).toBeVisible()
      await back(view)
      expect(await text('Apps')).toBeVisible()
      await back(view)
      expect(await text(WEEK)).toBeVisible()
      await forward(view)
      await forward(view)
      await forward(view)
      expect(await text('Home')).toBeVisible()

      await view.user.click(screen.getByRole('button', { name: WEEK_EDGE }))
      expect(await text(WEEK)).toBeVisible()
    })

    it('opens once when followed twice quickly', async () => {
      const view = await open()
      await text(WEEK)
      const apps = await link(WEEK, 'Apps')
      // Both before React shows anything.
      act(() => {
        for (let i = 0; i < 2; i++) {
          fireEvent.mouseDown(apps, { detail: 1 })
          fireEvent.click(apps, { detail: 1 })
        }
      })

      await text('Apps')
      await back(view)
      expect(await text(WEEK)).toBeVisible()
    })

    it('to the note it is in changes nothing', async () => {
      const { user, router } = await withCover()
      const { key } = router.state.location

      await user.click(await link('Apps', 'Apps'))
      await rest()

      expect(router.state.location.key).toBe(key)
      expect(shows('Apps')).toBe(true)
    })

    it('to a note that is over another page goes there', async () => {
      const { user, router } = await withCover()
      const { key } = router.state.location

      await user.click(await link(DAY, 'Apps'))

      await cursorIn('Apps')
      expect(router.state.location.key).toBe(key)
      expect(shows(DAY)).toBe(true)
    })

    it('to the page under it uncovers that, and Back returns to the note', async () => {
      const view = await withCover()
      await view.user.click(await link('Apps', 'Plan'))
      await text('Plan')

      await view.user.click(await link('Plan', 'the week'))

      await cursorIn(WEEK)
      expect(view.router.state.location.pathname).toBe('/day/2026-10-26')
      await back(view)
      expect(await text('Plan')).toBeVisible()
    })

    it('to a week keeps the selected day in it', async () => {
      const view = await withCover()
      await view.user.keyboard(NEXT_DAY)
      await waitFor(() => {
        expect(shows(TUESDAY)).toBe(true)
      })
      await view.user.click(await link('Apps', 'Plan'))
      await view.user.click(await link('Plan', 'the week'))

      await cursorIn(WEEK)
      expect(view.router.state.location.pathname).toBe('/day/2026-10-27')
    })

    it('by touch leaves the cursor out of it, and out of the page on the way back', async () => {
      await open()
      await text(WEEK)
      const apps = await link(WEEK, 'Apps')
      fireEvent.pointerDown(apps, { pointerType: 'touch', pointerId: 1 })
      fireEvent.mouseDown(apps, { detail: 1 })
      fireEvent.click(apps, { detail: 1 })
      await text('Apps')
      await act(rest)
      expect(document.activeElement?.closest('[data-editor]') ?? null).toBeNull()

      tap(screen.getByRole('button', { name: WEEK_EDGE }))
      await text(WEEK)
      await act(rest)
      expect(document.activeElement?.closest('[data-editor]') ?? null).toBeNull()
    })
  })

  describe('and the page under it', () => {
    it('is saved as when it is left, and comes back as it was', async () => {
      const { user } = await open()
      typeInto(await text(WEEK), ' and more')

      await user.click(await link(WEEK, 'Apps'))
      await text('Apps')

      await waitFor(async () => {
        expect((await api.getNote('week', '2026-10-26'))?.content).toMatch(/plain and more$/)
      })
      await user.click(screen.getByRole('button', { name: WEEK_EDGE }))
      expect(editorText(await text(WEEK))).toMatch(/plain and more$/)
    })

    it('keeps its conflict', async () => {
      const { user } = await open()
      const mine = `[Apps](/note/${APPS})\n\nmine`
      const week = await text(WEEK)
      const before = editorText(week)
      const held = holdRequests(server, /^PUT \/api\/notes\/week\//)
      replaceText(week, mine)
      await waitFor(() => {
        expect(held.count()).toBe(1)
      })
      const real = new Api((input, init) =>
        // Past what is held back.
        input.startsWith('/api/notes/week') && init?.method === 'PUT'
          ? otherDevice(input, init)
          : server.fetch(input, init),
      )
      await real.saveNote('week', '2026-10-26', before.replace('plain', 'theirs'), 1)
      await user.click(await link(WEEK, 'Apps'))
      await text('Apps')
      await held.release()

      await user.click(screen.getByRole('button', { name: WEEK_EDGE }))

      expect(await screen.findByText(/changed on another device/i)).toBeVisible()
      expect((await api.getNote('week', '2026-10-26'))?.content).toContain('theirs')
    })
  })

  describe('when another day opens', () => {
    it('goes with the day it lay over, and the cursor is in the new one', async () => {
      const view = await open()
      await view.user.click(await link(DAY, 'Home'))
      await cursorIn('Home')

      await view.user.keyboard(NEXT_DAY)

      await cursorIn(TUESDAY)
      expect(shows('Home')).toBe(false)
      // Not brought back by going there again, only by Back.
      await view.user.click(screen.getByRole('link', { name: /^Mon 26/ }))
      await cursorIn(DAY)
      await back(view)
      await back(view)
      expect(view.router.state.location.pathname).toBe('/day/2026-10-26')
      expect(await text('Home')).toBeVisible()
    })

    it('stays over the week, with the cursor, until another week shows', async () => {
      const view = await withCover()

      await view.user.keyboard(NEXT_DAY)
      await text(TUESDAY)
      await act(rest)
      expect(await text('Apps')).toHaveFocus()

      await view.user.click(screen.getByRole('button', { name: 'Next week' }))
      await cursorIn('Week 45')
      expect(shows('Apps')).toBe(false)
      await view.user.click(screen.getByRole('button', { name: 'Previous week' }))
      expect(await text(WEEK)).toBeVisible()
    })

    it('does not come back over the day after two quick steps', async () => {
      const { user } = await open()
      await user.click(await link(DAY, 'Home'))
      await cursorIn('Home')

      act(() => {
        for (const code of ['Period', 'Comma']) {
          fireEvent.keyDown(document.activeElement ?? document.body, {
            ...{ code, key: code, metaKey: true, shiftKey: true },
          })
        }
      })

      expect(await text(DAY)).toBeVisible()
      expect(shows('Home')).toBe(false)
    })

    it('is taken off by its day in the week strip, which Back undoes', async () => {
      const view = await open()
      await view.user.click(await link(DAY, 'Home'))
      await cursorIn('Home')

      await view.user.click(screen.getByRole('link', { name: /^Mon 26/ }))

      await cursorIn(DAY)
      await back(view)
      expect(await text('Home')).toBeVisible()
    })

    const TODAY_KEY = '{Meta>}{Alt>}[KeyT]{/Alt}{/Meta}'
    it.each<[string, (user: User) => Promise<void>]>([
      ['the button', (user) => user.click(screen.getByRole('button', { name: 'Today' }))],
      ['the shortcut', (user) => user.keyboard(TODAY_KEY)],
      ['the palette', (user) => command(user, 'Today')],
    ])('is taken off by Today, with %s, which Back undoes', async (_, today) => {
      const view = await open()
      await view.user.click(await link(DAY, 'Home'))
      await cursorIn('Home')

      await today(view.user)

      await cursorIn(DAY)
      expect(shows('Home')).toBe(false)
      await back(view)
      expect(await text('Home')).toBeVisible()
    })

    it('stays over the week when Today is chosen, which adds no entry when nothing changes', async () => {
      const view = await withCover()
      const entries = vi.fn()
      const stop = view.router.subscribe(({ historyAction }) => {
        entries(historyAction)
      })

      await view.user.click(screen.getByRole('button', { name: 'Today' }))
      await view.user.keyboard(TODAY_KEY)
      await act(rest)

      stop()
      expect(entries).not.toHaveBeenCalledWith('PUSH')
      expect(shows('Apps')).toBe(true)
      await back(view)
      expect(await text(WEEK)).toBeVisible()
    })
  })

  describe('through the history', () => {
    it('is there again after Settings, by Back, by Forward and by its own way back', async () => {
      const view = await withCover()
      const settings = async () => {
        await view.user.click(screen.getByRole('button', { name: 'Settings' }))
        await screen.findByRole('heading', { name: 'Settings' })
      }
      await settings()
      await back(view)
      expect(await text('Apps')).toBeVisible()
      await forward(view)
      await view.user.click(screen.getByRole('link', { name: 'Back to planner' }))
      expect(await text('Apps')).toBeVisible()
      expect(shows(WEEK)).toBe(false)
    })

    it('is not over the page of an entry from before it, also two steps back', async () => {
      const view = await open()
      await text(WEEK)
      await view.user.keyboard(NEXT_DAY)
      await cursorIn(TUESDAY)
      await view.user.click(await link(WEEK, 'Apps'))
      await cursorIn('Apps')

      await act(() => view.router.navigate(-2))

      expect(await text(WEEK)).toBeVisible()
      expect(view.router.state.location.pathname).toBe('/day/2026-10-26')
      expect(edge(WEEK_EDGE)).toBeNull()
    })

    it('is there again after a reload', async () => {
      const first = await withCover()
      const { pathname, state } = first.router.state.location as {
        pathname: string
        state: unknown
      }
      cleanup()
      forgetOpenNotes()

      renderApp(server, [{ pathname, state }])

      expect(await text('Apps')).toBeVisible()
      expect(edge(WEEK_EDGE)).toBeVisible()
    })

    it('keeps the focus in its panel when Back takes it away, and when it is back', async () => {
      const view = await withCover()

      await back(view)
      await text(WEEK)
      await waitFor(() => {
        expect(panel('week0')).toHaveFocus()
      })
      await forward(view)
      await text('Apps')
      await waitFor(() => {
        expect(panel('week0')).toHaveFocus()
      })
      expect(panel('week0')).toHaveAttribute('data-page-key', APPS)
    })

    it('is left out once its note is deleted elsewhere, also by Back', async () => {
      const view = await withCover()
      await view.user.click(await link('Apps', 'Plan'))
      await text('Plan')

      await api.deleteNotes(PLAN, 1)
      poll()

      expect(await text(WEEK)).toBeVisible()
      expect(edge(WEEK_EDGE)).toBeNull()
      await api.deleteNotes(APPS, 1)
      poll()
      await waitFor(async () => {
        expect(await link(WEEK, 'Apps')).toHaveClass('cm-link-gone')
      })
      await back(view)
      await act(rest)
      expect(shows(WEEK)).toBe(true)
    })
  })

  describe('in a part of the layout that closes', () => {
    it('is still there when an accordion part opens again', async () => {
      const { user } = await open(layoutOf(group('accordion', page('week'), page('day'))))
      await user.click(await link(WEEK, 'Apps'))
      await cursorIn('Apps')

      await user.click(screen.getByRole('button', { name: DAY }))
      await cursorIn(DAY)
      expect(shows('Apps')).toBe(false)
      await user.click(screen.getByRole('button', { name: WEEK }))

      await cursorIn('Apps')
      expect(edge(WEEK_EDGE)).toBeVisible()
    })

    it('is still there when a drawer opens again, also by a link to it', async () => {
      const { user } = await open(
        layoutOf(page('day'), { left: { node: page('week'), size: 0.3, closeOnBlur: false } }),
      )
      await text(DAY)
      await user.click(screen.getByRole('button', { name: /^Show left drawer/ }))
      await user.click(await link(WEEK, 'Apps'))
      await cursorIn('Apps')

      await user.click(screen.getByRole('button', { name: /^Hide left drawer/ }))
      expect(shows('Apps')).toBe(false)
      await user.click(screen.getByRole('button', { name: /^Show left drawer/ }))
      await cursorIn('Apps')

      await user.click(screen.getByRole('button', { name: /^Hide left drawer/ }))
      await user.click(await link(DAY, 'Apps'))
      await cursorIn('Apps')
      expect(edge(WEEK_EDGE)).toBeVisible()
      expect(shows(DAY)).toBe(true)
    })
  })

  describe('in a layout changed on another device', () => {
    it('is only read where the browser has it, and a click there goes to the browser', async () => {
      await withCover()
      const settings = await api.settings()
      const custom = settings.layouts.custom.map((each) => ({
        ...each,
        layout: layoutOf(group('split', page('week'), page('day'), browser)),
      }))
      localStorage.setItem(
        'agendina.notes',
        JSON.stringify({ [settings.layouts.active.desktop]: ROOT_NOTE }),
      )
      await api.saveSettings({ ...settings, layouts: { ...settings.layouts, custom } })
      cleanup()
      forgetOpenNotes()
      const view = renderApp(server, [
        {
          pathname: '/day/2026-10-26',
          state: {
            openNotes: {
              layout: settings.layouts.active.desktop,
              browser: APPS,
              covers: { week0: { note: APPS, over: 'week/2026-10-26' } },
            },
          },
        },
      ])
      await text('Apps')

      expect(screen.getAllByRole('textbox', { name: 'Apps' })).toHaveLength(1)
      expect(panel('notes')).toContainElement(await text('Apps'))
      const reader = panel('week0')
      expect(reader).toHaveAttribute('data-page-key', APPS)
      await waitFor(() => {
        expect(reader).toHaveTextContent('to Plan and Apps')
      })

      await view.user.click(within(reader as HTMLElement).getAllByText('mine')[0] as HTMLElement)
      await cursorIn('Apps')

      // Typed there, it is read here.
      typeInto(await text('Apps'), ' too')
      await waitFor(
        () => {
          expect(reader).toHaveTextContent('mine too')
        },
        { timeout: 3000 },
      )

      // The moves reach it, and go on from it.
      await view.user.keyboard(LEFT)
      await cursorIn(DAY)
      await view.user.keyboard(LEFT)
      await waitFor(() => {
        expect(reader).toHaveFocus()
      })
      await view.user.keyboard(RIGHT)
      await cursorIn(DAY)

      // The browser moves on: the note is written in over the week again.
      await view.user.click(
        within(panel('notes') as HTMLElement).getByRole('button', { name: 'Notes' }),
      )
      await waitFor(() => {
        expect(panel('week0')).toContainElement(screen.getByRole('textbox', { name: 'Apps' }))
      })
    })
  })

  describe('"Open Notes"', () => {
    it('is always listed, without a shortcut', async () => {
      const { user } = await open()
      await text(DAY)
      await user.keyboard(PALETTE)

      expect(listed()).toContain('Open Notes')
      expect(COMMANDS.find(({ id }) => id === 'notes.open')?.defaultBindings).toEqual([])
    })

    it('opens over the page being written in', async () => {
      const view = await open()
      placeCursor(await text(WEEK), 0)

      await command(view.user, 'Open Notes')

      await cursorIn('Notes')
      expect(edge(WEEK_EDGE)).toBeVisible()
      await back(view)
      expect(await text(WEEK)).toBeVisible()
    })

    it('opens over the selected day before anything was written in', async () => {
      const { user } = await open()
      await text(DAY)

      await command(user, 'Open Notes')

      await cursorIn('Notes')
      expect(edge(DAY_EDGE)).toBeVisible()
    })

    it('opens in place of the note that is written in', async () => {
      const view = await withCover()

      await command(view.user, 'Open Notes')

      await cursorIn('Notes')
      expect(edge(WEEK_EDGE)).toBeVisible()
      await back(view)
      expect(await text('Apps')).toBeVisible()
    })
  })

  describe('its own controls', () => {
    it('go to the notes above and inside it in the same place', async () => {
      const view = await withCover()

      await view.user.click(within(region('Apps')).getByRole('button', { name: /^Plan/ }))
      await cursorIn('Plan')
      expect(edge(WEEK_EDGE)).toBeVisible()
      await view.user.click(within(region('Plan')).getByRole('button', { name: 'Notes' }))
      await cursorIn('Notes')
      await back(view)
      expect(await text('Plan')).toBeVisible()
    })

    it('make a note, with the cursor in its title', async () => {
      const view = await withCover()

      await view.user.click(within(region('Apps')).getByRole('button', { name: 'New note here' }))

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus()
      })
      await view.user.keyboard('Fresh')
      await waitFor(async () => {
        expect((await api.noteTree()).map(({ title }) => title)).toContain('Fresh')
      })
      expect(edge(WEEK_EDGE)).toBeVisible()
      await back(view)
      expect(await text('Apps')).toBeVisible()
    })

    it('go back and say so when a note cannot be made', async () => {
      const view = await withCover()
      const held = holdRequests(server, /^POST \/api\/notes\/note/)
      await view.user.click(within(region('Apps')).getByRole('button', { name: 'New note here' }))
      await waitFor(() => {
        expect(held.count()).toBe(1)
      })

      await held.fail()

      expect(await screen.findByText('The note could not be created.')).toBeVisible()
      expect(await text('Apps')).toBeVisible()
      await back(view)
      expect(await text(WEEK)).toBeVisible()
    })

    describe('when a note cannot be made, and the step back takes its time', () => {
      const message = () => screen.queryByText('The note could not be created.')
      /** The note failed, but the browser is still going back from it; `arrive` ends that. */
      const failSlowly = async () => {
        const view = await withCover()
        const held = holdRequests(server, /^POST \/api\/notes\/note/)
        await view.user.click(within(region('Apps')).getByRole('button', { name: 'New note here' }))
        await waitFor(() => {
          expect(held.count()).toBe(1)
        })
        const { router } = view
        const real = router.navigate.bind(router) as (...args: unknown[]) => Promise<void>
        const steps: number[] = []
        const navigate = vi.spyOn(router, 'navigate')
        navigate.mockImplementation((...args: unknown[]) => {
          if (typeof args[0] !== 'number') return real(...args)
          steps.push(args[0])
          return Promise.resolve()
        })
        await held.fail()
        await rest()
        expect(steps).toEqual([-1])
        const arrive = async () => {
          navigate.mockRestore()
          await act(() => real(-1))
          await rest()
        }
        return { view, arrive }
      }

      it('says so on the note it was to be in, and history goes on as before', async () => {
        const { view, arrive } = await failSlowly()

        await arrive()

        expect(await text('Apps')).toBeVisible()
        expect(message()).toBeVisible()
        expect(panel('week0')).toHaveFocus()
        await forward(view)
        expect(await text(WEEK)).toBeVisible()
        await back(view)
        expect(await text('Apps')).toBeVisible()
        expect(message()).toBeNull()
        await back(view)
        expect(await text(WEEK)).toBeVisible()
        expect(edge(WEEK_EDGE)).toBeNull()
      })

      it.each([
        [
          'the page under it',
          ({ user }: View) => user.click(screen.getByRole('button', { name: WEEK_EDGE })),
        ],
        ['another day', ({ user }: View) => user.keyboard(NEXT_DAY)],
      ])('does not stay on that note when the step ends there, after %s', async (_, leave) => {
        const { view, arrive } = await failSlowly()
        await leave(view)
        await rest()

        await arrive()

        expect(await text(WEEK)).toBeVisible()
        expect(edge(WEEK_EDGE)).toBeNull()
        await back(view)
        expect(await text('Apps')).toBeVisible()
      })
    })

    it('delete it, with the focus on the page under it', async () => {
      const { user } = await withCover()

      await command(user, 'Delete note')
      await user.click(await screen.findByRole('button', { name: 'Delete 2 notes' }))

      expect(await text(WEEK)).toBeVisible()
      await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).toBeNull()
        expect(document.activeElement?.closest('[data-panel]')).toBe(panel('week0'))
      })
    })
  })

  it('is one of the pages that the keyboard moves between', async () => {
    const { user } = await withCover()

    await user.keyboard(RIGHT)
    await cursorIn(DAY)
    await user.keyboard(LEFT)
    await cursorIn('Apps')
    // From the edge of the page under it as well, wherever the cursor was before.
    await user.keyboard(RIGHT)
    await cursorIn(DAY)
    act(() => {
      screen.getByRole('button', { name: WEEK_EDGE }).focus()
    })
    await user.keyboard(RIGHT)
    await cursorIn(DAY)
  })

  describe('on the phone', () => {
    it('lies in the part it was opened in, with the other below', async () => {
      await open(PAGES, '/day/2026-10-26', 'phone')
      await text(DAY)
      tap(await link(DAY, 'Home'))
      fireEvent.mouseDown(await link(DAY, 'Home'), { detail: 1 })
      fireEvent.click(await link(DAY, 'Home'), { detail: 1 })

      expect(await text('Home')).toBeVisible()
      expect(edge('Back to Monday, Oct 26')).toBeVisible()
      expect(region('Home')).toHaveAttribute('data-writing')
      tap(screen.getByRole('button', { name: WEEK }))
      expect(await text(WEEK)).toBeVisible()
      tap(screen.getByRole('button', { name: DAY }))
      expect(await text('Home')).toBeVisible()
      tap(screen.getByRole('button', { name: 'Back to Monday, Oct 26' }))
      expect(await text(DAY)).toBeVisible()
    })
  })

  describe('from its address', () => {
    it('opens over today, without an entry of its own to go back to', async () => {
      const { router } = await open(PAGES, `/note/${APPS}`)

      await cursorIn('Apps')
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      expect(edge(DAY_EDGE)).toBeVisible()
      expect(router.state.location.state).not.toHaveProperty('asked', expect.anything())
    })

    it('opens in the browser of a layout that has one', async () => {
      await open(layoutOf(group('split', page('day'), browser)), `/note/${APPS}`)

      await cursorIn('Apps')
      expect(panel('notes')).toHaveAttribute('data-page-key', APPS)
      expect(shows(DAY)).toBe(true)
    })

    it('opens a week on the day it names, with the cursor in the week', async () => {
      const { router } = await open(PAGES, '/week/2026-11-18')

      await cursorIn('Week 47')
      expect(router.state.location.pathname).toBe('/day/2026-11-18')
    })

    it('opens the week also in a closed part of the layout', async () => {
      await open(layoutOf(group('accordion', page('day'), page('week'))), '/week/2026-11-18')

      await cursorIn('Week 47')
    })

    it('says that its note was deleted, over today', async () => {
      const { user, router } = await open(PAGES, `/note/${GONE}`)

      expect(await screen.findByText('This note was deleted.')).toBeVisible()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      expect(shows(DAY)).toBe(true)
      await user.keyboard('{Escape}')
      expect(screen.queryByText('This note was deleted.')).toBeNull()
    })

    it.each([
      '/note/nothing',
      `/note/${APPS.toUpperCase()}`,
      `/note/${APPS}/more`,
      '/note/%2F%2Fevil.example',
      '/note/',
      '/week/2026-02-31',
      '/week/javascript:alert(1)',
    ])('leads to today where it is not one: %s', async (path) => {
      const { router } = await open(PAGES, path)

      expect(await text(DAY)).toBeVisible()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      await act(rest)
      expect(document.querySelector('.covered')).toBeNull()
      expect(screen.queryByText('This note was deleted.')).toBeNull()
    })

    it('opens after signing in', async () => {
      await setLayout(PAGES)
      await server.fetch('/api/auth/logout', { method: 'POST' })
      const { user } = renderApp(server, `/note/${APPS}`)

      await user.type(await screen.findByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Sign in' }))

      await cursorIn('Apps')
    })
  })

  it('is forgotten when its account signs out', async () => {
    const { user, router } = await withCover()

    await command(user, 'Sign out')
    await user.type(await screen.findByLabelText('Email'), 'me@example.com')
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await text(WEEK)).toBeVisible()
    expect(edge(WEEK_EDGE)).toBeNull()
    // An entry that says nothing of notes, as the first of a new account.
    await act(() => router.navigate('/day/2026-10-26'))
    await act(rest)
    expect(shows('Apps')).toBe(false)
    expect(shows(WEEK)).toBe(true)
  })

  it('leaves nothing in the history entry on signing out, also from a layout with a browser', async () => {
    const { user, router } = await open(layoutOf(group('split', page('day'), browser)))
    await user.click(await link(DAY, 'Apps'))
    await cursorIn('Apps')
    expect(JSON.stringify(router.state.location.state)).toContain(APPS)

    await command(user, 'Sign out')
    await screen.findByLabelText('Email')
    await act(rest)

    expect(router.state.location.state ?? {}).toEqual({})
  })

  describe('a link to a deleted note', () => {
    const notice = () => screen.queryByText('This note was deleted.')

    it.each<[string, (user: User, router: View['router']) => Promise<void> | void]>([
      ['Escape', (user) => user.keyboard('{Escape}')],
      ['a press elsewhere', async (user) => user.click(await text(DAY))],
      ['typing', (user) => user.keyboard('a')],
      ['typing on the screen', () => void fireEvent(window, new Event('beforeinput'))],
      ['the page is scrolled', () => void fireEvent.scroll(region(WEEK))],
      ['the window changes', () => void fireEvent(window, new Event('resize'))],
      ['another day opens', (_, router) => act(() => router.navigate('/day/2026-10-27'))],
    ])('says so beside it, to a screen reader too, until %s', async (_, end) => {
      const { user, router } = await open()
      placeCursor(await text(WEEK), 0)
      await waitFor(async () => {
        expect(await link(WEEK, 'old')).toHaveClass('cm-link-gone')
      })
      const { key } = router.state.location

      await user.click(await link(WEEK, 'old'))

      expect(notice()).toBeVisible()
      expect(notice()?.closest('[role="status"]')).not.toBeNull()
      expect(router.state.location.key).toBe(key)
      expect(shows(WEEK)).toBe(true)
      await end(user, router)
      expect(notice()).toBeNull()
    })

    it.each<[string, string, Layout]>([
      ['over the page', WEEK, PAGES],
      ['in the browser', DAY, layoutOf(group('split', page('day'), browser))],
    ])('says so where the link is when that is only found out %s', async (_, where, layout) => {
      const { user } = await open(layout)
      const pressed = await link(where, 'Apps')
      await api.deleteNotes(APPS, 2)

      await user.click(pressed)

      await waitFor(() => {
        expect(notice()).toBeVisible()
      })
      expect(notice()).toHaveAttribute('data-beside')
      expect(shows('Apps')).toBe(false)
      expect(await text(where)).toBeVisible()
      await act(rest)
      expect(notice()).toBeVisible()
      await user.keyboard('{Escape}')
      expect(notice()).toBeNull()
    })

    it('says nothing of a link when the note that is gone was opened from a card', async () => {
      const { user } = await withCover()
      await user.click(within(region('Apps')).getByRole('button', { name: /^Plan/ }))
      await cursorIn('Plan')

      await api.deleteNotes(PLAN, 1)
      poll()

      expect(await text(WEEK)).toBeVisible()
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
      expect(notice()).toBeNull()
    })

    it('says so under the top bar when the link is not on screen any more', async () => {
      const { user } = await open()
      const pressed = await link(WEEK, 'Apps')
      await api.deleteNotes(APPS, 2)
      const below = vi
        .spyOn(HTMLAnchorElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 5000, 50, 20))

      await user.click(pressed)

      await waitFor(() => {
        expect(notice()).toBeVisible()
      })
      expect(notice()).not.toHaveAttribute('data-beside')
      below.mockRestore()
    })
  })

  describe('"Open link"', () => {
    it('opens the link at the cursor, and is listed only when there is one', async () => {
      const { user } = await open()
      const week = await text(WEEK)
      placeCursor(week, editorText(week).length)
      await user.keyboard(PALETTE)
      expect(listed()).not.toContain('Open link')
      expect(COMMANDS.find(({ id }) => id === 'editor.openLink')?.defaultBindings).toEqual([])
      await user.keyboard('{Escape}')

      placeCursor(week, 3)
      await command(user, 'Open link')

      await cursorIn('Apps')
      expect(edge(WEEK_EDGE)).toBeVisible()
      // Nothing of the week's is left to open.
      placeCursor(await text('Apps'), 0)
      await user.keyboard(PALETTE)
      expect(listed()).not.toContain('Open link')
    })

    it('says when its note was deleted', async () => {
      const { user } = await open()
      const week = await text(WEEK)
      await waitFor(async () => {
        expect(await link(WEEK, 'old')).toHaveClass('cm-link-gone')
      })
      placeCursor(week, editorText(week).indexOf('old'))

      await command(user, 'Open link')

      expect(await screen.findByText('This note was deleted.')).toBeVisible()
      expect(week).toHaveFocus()
    })

    it('opens the web in a new tab', async () => {
      const openTab = vi.fn<typeof window.open>(() => null)
      vi.stubGlobal('open', openTab)
      const { user } = await open()
      const week = await text(WEEK)
      replaceText(week, 'https://a.example/x')
      placeCursor(week, 5)

      await command(user, 'Open link')

      expect(openTab.mock.calls).toEqual([['https://a.example/x', '_blank', 'noopener,noreferrer']])
    })
  })

  /** Straight to the server, also while its requests are held back. */
  const otherDevice: TestServer['fetch'] = (input, init) => unheld(input, init)
  let unheld: TestServer['fetch']
  beforeEach(() => {
    unheld = server.fetch
  })
})
