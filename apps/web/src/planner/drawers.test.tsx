import type { UserSettings } from '@agendina/contract'
import { activeLayout, type Layout, type LayoutNode } from '@agendina/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { placeCursor, typeInto } from '../test/editor.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetUnsavedOpenChildren } from './openChildren.ts'

const MONDAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const WEEK = 'Week 44'

// Keys by physical code, as in pageMoves.test.tsx.
const LEFT = '{Control>}{Shift>}[KeyH]{/Shift}{/Control}'
const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

/** The week page and the selected day side by side; the day after in a drawer on the left. */
const withLeftDrawer = (drawer: LayoutNode = note('tomorrow', 'day', 1), closeOnBlur = true) =>
  ({
    weekStrip: true,
    main: {
      type: 'split',
      id: 'pages',
      direction: 'row',
      children: [
        { size: 0.5, node: note('week', 'week', 0) },
        { size: 0.5, node: note('today', 'day', 0) },
      ],
    },
    drawers: { left: { node: drawer, size: 0.3, closeOnBlur } },
  }) satisfies Layout

/** The bar above the pages (jsdom takes every page's `header` for a banner too). */
const topBarElement = () => screen.getByText('Agendina').closest('header') as HTMLElement

describe('drawers', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    localStorage.clear()
    forgetUnsavedOpenChildren()
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.saveSettings(settingsWithLayout(withLeftDrawer()))
  })

  afterEach(async () => {
    await server.close()
  })

  /** Today is Monday 26 October 2026 (ISO week 44). */
  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26', { now: new Date('2026-10-26T09:00:00') })
    await screen.findAllByRole('textbox')
    return view
  }
  const openButton = () => screen.getByRole('button', { name: /^Show left drawer: / })
  const closeButton = () => screen.getByRole('button', { name: 'Hide left drawer' })
  const expectFocusIn = async (name: string) => {
    const found = await screen.findByRole('textbox', { name })
    await waitFor(() => {
      expect(found).toHaveFocus()
    })
  }

  it('names a closed drawer with the notes browser "Notes", and shows it when it opens', async () => {
    const browser: LayoutNode = { type: 'panel', id: 'b', panel: { type: 'notesBrowser' } }
    await api.saveSettings(settingsWithLayout(withLeftDrawer(browser)))
    const { user } = await open()

    await user.click(screen.getByRole('button', { name: 'Show left drawer: Notes' }))

    expect(await screen.findByRole('region', { name: 'Notes' })).toBeInTheDocument()
  })

  it('names the pages inside a closed drawer', async () => {
    await api.saveSettings(
      settingsWithLayout({
        weekStrip: true,
        main: note('today', 'day', 0),
        drawers: {
          left: {
            size: 0.3,
            closeOnBlur: false,
            node: {
              type: 'split',
              id: 'side',
              direction: 'column',
              children: [
                { size: 0.5, node: { type: 'panel', id: 'c', panel: { type: 'calendar' } } },
                { size: 0.5, node: note('week', 'week', 0) },
              ],
            },
          },
        },
      }),
    )
    const { user } = await open()

    const closed = screen.getByRole('button', { name: 'Show left drawer: Calendar, Week 44' })
    expect(closed).toHaveTextContent('Calendar, Week 44')

    await user.click(closed)

    expect(await screen.findByRole('button', { name: 'Hide left drawer' })).not.toHaveTextContent(
      'Calendar',
    )
  })

  it('shows a closed drawer as a button on its edge, and its pages once opened', async () => {
    const { user } = await open()

    expect(
      screen.getByRole('button', { name: /^Show left drawer: /, expanded: false }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: TUESDAY })).not.toBeInTheDocument()

    await user.click(openButton())

    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Hide left drawer', expanded: true }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Show left drawer: / })).not.toBeInTheDocument()
  })

  it('names the pages a drawer button controls only while they are shown', async () => {
    const { user } = await open()
    expect(openButton()).not.toHaveAttribute('aria-controls')

    await user.click(openButton())
    const pages = await screen.findByRole('textbox', { name: TUESDAY })

    const controlled = closeButton().getAttribute('aria-controls') ?? ''
    expect(document.getElementById(controlled)).toContainElement(pages)
  })

  it("puts the cursor in the opened drawer's page", async () => {
    const { user } = await open()

    await user.click(openButton())

    await expectFocusIn(TUESDAY)
  })

  it('keeps a drawer open when focus moves to the top bar', async () => {
    const { user } = await open()
    await user.click(openButton())
    await expectFocusIn(TUESDAY)

    act(() => {
      screen.getByRole('button', { name: 'Settings' }).focus()
    })
    await rest()

    expect(screen.getByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
  })

  it('stays open when focus or a pointer press moves to a page outside it', async () => {
    // The drawer is stored with `closeOnBlur: true`, as the previous release wrote it: ignored.
    const { user } = await open()
    await user.click(openButton())
    await expectFocusIn(TUESDAY)

    placeCursor(screen.getByRole('textbox', { name: MONDAY }), 0)
    await user.click(await screen.findByRole('textbox', { name: WEEK }))
    await rest()

    expect(screen.getByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')

    await user.click(closeButton())

    expect(screen.queryByRole('textbox', { name: TUESDAY })).not.toBeInTheDocument()
  })

  it('keeps a drawer open while the month pop-up is used', async () => {
    const { user } = await open()
    await user.click(openButton())
    await expectFocusIn(TUESDAY)

    await user.click(screen.getByRole('button', { name: 'Choose a day' }))
    const month = await screen.findByRole('dialog', { name: 'October 2026' })
    await user.click(within(month).getByRole('button', { name: 'Next month' }))

    expect(await screen.findByRole('dialog', { name: 'November 2026' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
  })

  describe('picking a day', () => {
    const calendar: LayoutNode = { type: 'panel', id: 'calendar', panel: { type: 'calendar' } }
    /** The day page, with `drawer` on the left. */
    const beside = (drawer: LayoutNode) =>
      settingsWithLayout({
        weekStrip: true,
        main: note('today', 'day', 0),
        drawers: { left: { node: drawer, size: 0.3, closeOnBlur: true } },
      })
    const openDrawer = async (user: ReturnType<typeof renderApp>['user']) => {
      await user.click(openButton())
      await waitFor(() => {
        expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
      })
    }
    const weekStrip = () => within(screen.getByRole('navigation', { name: 'Week' }))
    const topBar = () => within(topBarElement())
    const expectStillOpen = async () => {
      await rest()
      expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
    }

    it.each([
      [
        'a day of the week strip',
        () => {
          tap(weekStrip().getByRole('link', { name: /^Tue 27/ }))
          return Promise.resolve()
        },
        '/day/2026-10-27',
      ],
      [
        "the top bar's Today",
        async () => {
          tap(weekStrip().getByRole('button', { name: 'Previous week' }))
          await screen.findByRole('textbox', { name: 'Monday, October 19, 2026' })
          tap(topBar().getByRole('button', { name: 'Today' }))
        },
        '/day/2026-10-26',
      ],
      [
        "a day of the top bar's month",
        async () => {
          tap(topBar().getByRole('button', { name: 'Choose a day' }))
          const month = within(await screen.findByRole('dialog', { name: 'October 2026' }))
          tap(month.getByRole('button', { name: 'October 29, 2026' }))
        },
        '/day/2026-10-29',
      ],
    ])('keeps a drawer open when %s is picked', async (_, pick, path) => {
      const { user, router } = await open()
      await openDrawer(user)

      await pick()

      await waitFor(() => {
        expect(router.state.location.pathname).toBe(path)
      })
      await expectStillOpen()
    })

    it('keeps a drawer open when a day is picked in its calendar panel', async () => {
      await api.saveSettings(beside(calendar))
      const { user, router } = await open()
      await openDrawer(user)

      const month = within(screen.getByRole('region', { name: 'Calendar' }))
      tap(month.getByRole('button', { name: 'October 29, 2026' }))

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-29')
      })
      await expectStillOpen()
    })

    it('keeps a drawer open while the week arrows browse', async () => {
      const { user, router } = await open()
      await openDrawer(user)

      tap(weekStrip().getByRole('button', { name: 'Next week' }))

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-11-02')
      })
      await expectStillOpen()
    })

    it('keeps focus on Today, pressed with Enter, with a drawer open', async () => {
      const { user, router } = await open()
      await openDrawer(user)
      act(() => {
        weekStrip().getByRole('button', { name: 'Next week' }).focus()
      })
      await user.keyboard('{Enter}')
      await screen.findByRole('textbox', { name: 'Monday, November 2, 2026' })
      act(() => {
        topBar().getByRole('button', { name: 'Today' }).focus()
      })

      await user.keyboard('{Enter}')

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-26')
      })
      await expectStillOpen()
      expect(topBar().getByRole('button', { name: 'Today' })).toHaveFocus()
    })

    it('keeps a drawer open when it holds the selected page', async () => {
      await api.saveSettings(
        settingsWithLayout({
          weekStrip: true,
          main: note('week', 'week', 0),
          drawers: { left: { node: note('today', 'day', 0), size: 0.4, closeOnBlur: true } },
        }),
      )
      const { user, router } = await open()
      await openDrawer(user)

      tap(weekStrip().getByRole('link', { name: /^Tue 27/ }))

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-27')
      })
      expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
      await expectStillOpen()
    })
  })

  it('keeps the other drawers open when this device remembers an edge that is gone', async () => {
    const settings = settingsWithLayout(withLeftDrawer())
    const id = settings.layouts.active.desktop
    localStorage.setItem(
      'agendina.drawers',
      JSON.stringify({ [id]: { open: ['top', 'left', 'bottom'], last: ['top'] } }),
    )

    await open()

    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
  })

  it('saves what was typed in a drawer when it closes', async () => {
    const { user } = await open()
    await user.click(openButton())
    typeInto(await screen.findByRole('textbox', { name: TUESDAY }), 'Buy bread')

    await user.click(closeButton())

    // Guards that text typed just before the drawer's page goes away still reaches the server.
    await waitFor(async () => {
      expect((await api.getNote('day', '2026-10-27'))?.content).toBe('Buy bread')
    })
  })

  it('opens the drawer holding the page a navigation goes to', async () => {
    await api.saveSettings(
      settingsWithLayout({
        weekStrip: true,
        main: note('week', 'week', 0),
        drawers: { left: { node: note('today', 'day', 0), size: 0.3, closeOnBlur: true } },
      }),
    )
    const { user } = await open()
    expect(screen.queryByRole('textbox', { name: MONDAY })).not.toBeInTheDocument()

    await user.keyboard(NEXT_DAY)

    await expectFocusIn(TUESDAY)
    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
  })

  it('reaches a page in a closed drawer with ⌃⇧H', async () => {
    const { user } = await open()
    placeCursor(await screen.findByRole('textbox', { name: WEEK }), 0)

    await user.keyboard(LEFT)

    await expectFocusIn(TUESDAY)
    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
  })

  it('resizes an open drawer with the arrow keys and saves its size', async () => {
    const { user } = await open()
    await user.click(openButton())
    // The cursor goes into the drawer's page once it is shown; the separator is focused after.
    await expectFocusIn(TUESDAY)
    const separator = screen.getByRole('separator', { name: 'Resize left drawer' })
    act(() => {
      separator.focus()
    })

    await user.keyboard('{ArrowRight}')

    expect(separator).toHaveAttribute('aria-valuenow', '35')
    await waitFor(async () => {
      const { layout } = activeLayout((await api.settings()).layouts, 'desktop')
      expect(layout.drawers.left?.size).toBe(0.35)
    })
  })

  it('starts with every drawer closed the first time', async () => {
    await open()

    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('reopens the drawers left open after a reload', async () => {
    const { user, unmount } = await open()
    await user.click(openButton())
    await screen.findByRole('textbox', { name: TUESDAY })
    unmount()

    await open()

    expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
  })

  it('keeps a drawer closed after a reload once it was closed', async () => {
    const { user, unmount } = await open()
    await user.click(openButton())
    await screen.findByRole('textbox', { name: TUESDAY })
    await user.click(closeButton())
    unmount()

    await open()

    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('remembers open drawers on this device only, not in the settings', async () => {
    const before = await api.settings()
    const { user, unmount } = await open()
    await user.click(openButton())
    await screen.findByRole('textbox', { name: TUESDAY })
    unmount()
    expect(await api.settings()).toEqual(before)

    // Another device: same account, nothing stored in this browser.
    localStorage.clear()
    await open()

    expect(openButton()).toHaveAttribute('aria-expanded', 'false')
  })

  describe('shortcuts', () => {
    const TOGGLE_DRAWERS = '{Meta>}[Backslash]{/Meta}'
    const leftButton = () => screen.getByRole('button', { name: /^(Show|Hide) left drawer/ })
    const rightButton = () => screen.getByRole('button', { name: /^(Show|Hide) right drawer/ })
    const withSideDrawers = (settings: Partial<UserSettings> = {}) =>
      settingsWithLayout(
        {
          ...withLeftDrawer(),
          drawers: {
            ...withLeftDrawer().drawers,
            right: { node: note('later', 'day', 2), size: 0.3, closeOnBlur: false },
          },
        },
        settings,
      )
    const expectOpen = async (button: () => HTMLElement, open: boolean) => {
      await waitFor(() => {
        expect(button()).toHaveAttribute('aria-expanded', String(open))
      })
    }

    it('opens every drawer with ⌘\\ the first time, and closes them all with it', async () => {
      await api.saveSettings(withSideDrawers())
      const { user } = await open()

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, true)
      await expectOpen(rightButton, true)

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, false)
      await expectOpen(rightButton, false)
    })

    it('closes them all with ⌘\\ when one is open, and reopens only that one', async () => {
      await api.saveSettings(withSideDrawers())
      const { user } = await open()
      await user.click(screen.getByRole('button', { name: /^Show left drawer: / }))
      await expectFocusIn(TUESDAY)

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, false)
      await expectOpen(rightButton, false)

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, true)
      await rest()
      expect(rightButton()).toHaveAttribute('aria-expanded', 'false')
    })

    it('leaves the cursor where it is when ⌘\\ opens the drawers', async () => {
      const { user } = await open()
      placeCursor(screen.getByRole('textbox', { name: MONDAY }), 0)

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, true)
      await rest()
      expect(screen.getByRole('textbox', { name: MONDAY })).toHaveFocus()
    })

    it('puts the cursor in the selected page when ⌘\\ closes the drawer it was in', async () => {
      const { user } = await open()
      await user.click(openButton())
      await expectFocusIn(TUESDAY)

      await user.keyboard(TOGGLE_DRAWERS)

      await expectOpen(leftButton, false)
      await expectFocusIn(MONDAY)
    })

    it('toggles one drawer with its own command, once the user binds a key to it', async () => {
      await api.saveSettings(
        withSideDrawers({ keymap: { 'drawer.toggleRight': ['Mod+Alt+KeyR'] } }),
      )
      const { user } = await open()

      await user.keyboard('{Meta>}{Alt>}{r}{/Alt}{/Meta}')

      await expectOpen(rightButton, true)
      await rest()
      expect(leftButton()).toHaveAttribute('aria-expanded', 'false')

      await user.keyboard('{Meta>}{Alt>}{r}{/Alt}{/Meta}')

      await expectOpen(rightButton, false)
    })

    const paletteOptions = async (user: ReturnType<typeof renderApp>['user']) => {
      await user.keyboard('{Meta>}{k}{/Meta}')
      await user.keyboard('drawer')
      return within(screen.getByRole('dialog', { name: 'Commands' }))
        .queryAllByRole('option')
        .map((o) => o.textContent)
    }

    it("offers the drawer commands in the palette for the layout's drawers", async () => {
      await api.saveSettings(withSideDrawers())
      const { user } = await open()

      expect(await paletteOptions(user)).toEqual([
        'Toggle drawers⌘\\',
        'Toggle left drawer',
        'Toggle right drawer',
      ])
    })

    it('offers no drawer commands for a layout without drawers', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer().main))
      const { user } = await open()

      expect(await paletteOptions(user)).toEqual([])
    })
  })

  describe('in another layout', () => {
    const settingsPage = () => within(screen.getByRole('main'))
    const openSettings = async (user: ReturnType<typeof renderApp>['user']) => {
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.click(screen.getByRole('link', { name: 'Layout' }))
      return settingsPage()
    }
    const closeSettings = async (user: ReturnType<typeof renderApp>['user']) => {
      await user.click(screen.getByRole('link', { name: 'Back to planner' }))
    }

    it('remembers the open drawers of each layout', async () => {
      const stayOpen = withLeftDrawer(note('tomorrow', 'day', 1), false)
      const settings = settingsWithLayout(stayOpen)
      await api.saveSettings({
        ...settings,
        layouts: {
          ...settings.layouts,
          custom: [
            { id: 'custom-1', name: 'Mornings', layout: stayOpen },
            { id: 'custom-2', name: 'Evenings', layout: withLeftDrawer(note('next', 'day', 2)) },
          ],
          active: { desktop: 'custom-1', phone: 'custom-1' },
        },
      })
      const { user } = await open()
      await user.click(openButton())
      await screen.findByRole('textbox', { name: TUESDAY })

      const page = await openSettings(user)
      await user.click(page.getByRole('button', { name: 'Apply Evenings' }))
      await closeSettings(user)

      expect(await screen.findByRole('button', { name: /^Show left drawer: / })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      expect(
        screen.queryByRole('textbox', { name: 'Wednesday, October 28, 2026' }),
      ).not.toBeInTheDocument()

      await openSettings(user)
      await user.click(settingsPage().getByRole('button', { name: 'Apply Mornings' }))
      await closeSettings(user)

      expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
      expect(closeButton()).toHaveAttribute('aria-expanded', 'true')
    })

    it('starts with a drawer removed and added again in the layout editor closed', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer(note('tomorrow', 'day', 1), false)))
      const { user } = await open()
      await user.click(openButton())
      await screen.findByRole('textbox', { name: TUESDAY })

      const page = await openSettings(user)
      await user.click(page.getByRole('button', { name: 'Edit Custom layout 1' }))
      await screen.findByRole('region', { name: 'Layout' })
      await user.click(screen.getByRole('button', { name: 'Day after' }))
      await user.click(screen.getByRole('button', { name: 'Remove drawer' }))
      await user.click(screen.getByRole('button', { name: 'Add left drawer' }))
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      // Back in Settings, once the server has the layout.
      await user.click(await screen.findByRole('link', { name: 'Back to planner' }))

      expect(await screen.findByRole('button', { name: /^Show left drawer: / })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })
  })
})
