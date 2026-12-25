import { DEFAULT_SETTINGS } from '@agendina/contract'
import { US_WEEK } from '@agendina/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText, selectionOf, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

describe('settings', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  const weekStrip = () => screen.getByRole('navigation', { name: 'Week' })

  type User = ReturnType<typeof renderApp>['user']

  /** The page's way back to the planner, there as long as Settings is on the desktop. */
  const backLink = () => screen.getByRole('link', { name: 'Back to planner' })
  const onShow = () => screen.queryByRole('link', { name: 'Back to planner' })
  const shown = () => screen.findByRole('link', { name: 'Back to planner' })
  const title = (name: string) => screen.findByRole('heading', { level: 2, name })
  const categories = () => screen.getByRole('navigation', { name: 'Settings' })
  const goTo = (user: User, category: string) =>
    user.click(within(categories()).getByRole('link', { name: category }))

  /** The week strip is out of reach while Settings is open: closes it to look, then reopens. */
  const behindSettings = async (user: User, look: () => void) => {
    await user.click(backLink())
    await screen.findByRole('navigation', { name: 'Week' })
    look()
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await shown()
  }

  const openSettings = async (path: string, category = 'General') => {
    const view = renderApp(server, path)
    await view.user.click(await screen.findByRole('button', { name: 'Settings' }))
    if (category !== 'General') await goTo(view.user, category)
    await title(category)
    return { ...view, page: screen.getByRole('main') }
  }

  describe('the page', () => {
    const path = (router: ReturnType<typeof renderApp>['router']) => router.state.location.pathname

    it('shows one category at a time', async () => {
      const { user, router } = await openSettings('/day/2026-10-27')
      const links = () => within(categories()).getAllByRole('link')
      const current = () =>
        links()
          .filter((link) => link.getAttribute('aria-current') === 'page')
          .map((link) => link.textContent)
      const titles = () =>
        screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)

      expect(backLink()).toHaveAttribute('href', '/day/2026-10-27')
      expect(links().map((link) => link.textContent)).toEqual([
        'General',
        'Layout',
        'Templates',
        'Your pages',
        'This server',
      ])
      expect(current()).toEqual(['General'])
      expect(titles()).toEqual(['General'])

      await goTo(user, 'Templates')

      expect(path(router)).toBe('/day/2026-10-27/settings/templates')
      expect(current()).toEqual(['Templates'])
      expect(titles()).toEqual(['Templates'])
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    })

    it('is left by the browser’s Back button from any category', async () => {
      const { user, router } = await openSettings('/day/2026-10-27', 'Templates')
      await goTo(user, 'Your pages')

      await act(() => router.navigate(-1))

      expect(path(router)).toBe('/day/2026-10-27')
    })

    it('takes the focus at its heading, where no key changes anything', async () => {
      await openSettings('/day/2026-10-27')

      expect(await title('General')).toHaveFocus()
    })

    it('leaves the focus on the link of the category chosen', async () => {
      const { user } = await openSettings('/day/2026-10-27')

      await goTo(user, 'Templates')

      expect(within(categories()).getByRole('link', { name: 'Templates' })).toHaveFocus()
    })

    it('moves the focus to the new heading when it would be lost', async () => {
      const { router } = renderApp(server, '/day/2026-10-27/settings/general')
      const first = await screen.findByRole('combobox', { name: 'Week starts on' })
      first.focus()

      await act(() => router.navigate('/day/2026-10-27/settings/templates'))

      expect(await title('Templates')).toHaveFocus()
    })

    it('closes on Escape, also when nothing has the focus', async () => {
      const { user, router } = await openSettings('/day/2026-10-27')
      act(() => {
        ;(document.activeElement as HTMLElement).blur()
      })

      await user.keyboard('{Escape}')

      expect(path(router)).toBe('/day/2026-10-27')
    })

    it.each(['desktop', 'phone'] as const)(
      'signs out from Settings, on the %s',
      async (screenOf) => {
        const { user } = renderApp(server, '/day/2026-10-27', { screen: screenOf })
        await user.click(await screen.findByRole('button', { name: 'Settings' }))

        await user.click(screen.getByRole('button', { name: 'Sign out' }))

        expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
      },
    )

    it('says when it could not sign out, on every category', async () => {
      const { user } = await openSettings('/day/2026-10-27')
      server.setOffline(true)

      await user.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out.')
      await goTo(user, 'Templates')

      expect(screen.getByRole('alert')).toHaveTextContent('Could not sign out.')
    })
  })

  describe('with the command palette open', () => {
    const palette = () => screen.queryByRole('dialog', { name: 'Commands' })

    it('closes the palette when Forward brings Settings', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27')
      await user.click(await screen.findByRole('button', { name: 'Settings' }))
      await shown()
      await act(() => router.navigate(-1))
      const day = await screen.findByRole('textbox', { name: 'Tuesday, October 27, 2026' })
      placeCursor(day, 0)
      await user.keyboard('{Meta>}k{/Meta}')

      await act(() => router.navigate(1))

      expect(palette()).not.toBeInTheDocument()
      expect(await title('General')).toHaveFocus()
      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(day).toHaveFocus()
      })
    })

    it('closes the palette opened while the settings were loading', async () => {
      let load = () => {}
      const loaded = new Promise<void>((resolve) => {
        load = resolve
      })
      const slow: TestServer = {
        ...server,
        fetch: async (input, init) => {
          if (input === '/api/settings') await loaded
          return server.fetch(input, init)
        },
      }
      const { user } = renderApp(slow, '/day/2026-10-27/settings')
      await screen.findByRole('button', { name: 'Settings' })
      await user.keyboard('{Meta>}k{/Meta}')
      expect(palette()).toBeInTheDocument()

      load()

      expect(await title('General')).toHaveFocus()
      expect(palette()).not.toBeInTheDocument()
    })
  })

  it('offers no focus mode', async () => {
    const { page } = await openSettings('/day/2026-10-27')

    expect(within(page).queryByRole('group', { name: 'Focus' })).not.toBeInTheDocument()
    expect(within(page).queryByRole('checkbox', { name: 'Focus mode' })).not.toBeInTheDocument()
    expect(within(page).getByRole('combobox', { name: 'Week starts on' })).toBeInTheDocument()
  })

  describe('week start', () => {
    it('starts weeks on the chosen day, and remembers it', async () => {
      const { user, page } = await openSettings('/day/2026-10-27')

      await user.selectOptions(
        within(page).getByRole('combobox', { name: 'Week starts on' }),
        'Sunday',
      )

      await behindSettings(user, () => {
        expect(within(weekStrip()).getAllByRole('link')[0]).toHaveAccessibleName(/^Sun 25/)
      })
      await waitFor(async () => {
        expect((await api.settings()).weekRule.firstDay).toBe(7)
      })
    })

    it('numbers weeks from the week with 1 January, or the first with four days of the year', async () => {
      // Friday 1 January 2027: ISO puts it in week 53 of 2026, the US rule in week 1.
      const { user } = renderApp(server, '/day/2027-01-01')
      await screen.findByRole('navigation', { name: 'Week' })
      const shows = (week: string) => () => {
        expect(within(weekStrip()).getByText(week)).toBeInTheDocument()
      }
      shows('Week 53')()
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      const numbering = () => screen.findByRole('combobox', { name: 'Week 1 is' })

      await user.selectOptions(await numbering(), 'Week with January 1')
      await behindSettings(user, shows('Week 1'))

      await user.selectOptions(await numbering(), 'First week with 4 days (ISO)')
      await behindSettings(user, shows('Week 53'))
      await waitFor(async () => {
        expect((await api.settings()).weekRule.minimalDays).toBe(4)
      })
    })

    it('is saved even when the app closes right after the change', async () => {
      const { user, page, unmount } = await openSettings('/day/2026-10-27')

      await user.selectOptions(
        within(page).getByRole('combobox', { name: 'Week starts on' }),
        'Sunday',
      )
      unmount()

      await waitFor(async () => {
        expect((await api.settings()).weekRule.firstDay).toBe(7)
      })
    })

    it('is saved when the page is being closed', async () => {
      const { user, page } = await openSettings('/day/2026-10-27')

      await user.selectOptions(
        within(page).getByRole('combobox', { name: 'Week starts on' }),
        'Sunday',
      )
      window.dispatchEvent(new Event('pagehide'))
      server.setOffline(true)

      await new Promise((resolve) => setTimeout(resolve, 600))
      server.setOffline(false)
      expect((await api.settings()).weekRule.firstDay).toBe(7)
    })

    it('offers the first full week as week 1', async () => {
      // Friday 1 January 2027: the first full week of 2027 starts on the 4th.
      const { user } = renderApp(server, '/day/2027-01-01/settings')

      await user.selectOptions(
        await screen.findByRole('combobox', { name: 'Week 1 is' }),
        'First full week',
      )

      await waitFor(async () => {
        expect((await api.settings()).weekRule.minimalDays).toBe(7)
      })
    })

    it('still shows a stored rule that is not among the choices', async () => {
      await api.saveSettings({
        ...DEFAULT_SETTINGS,
        weekRule: { firstDay: 1, minimalDays: 3 },
      })

      await openSettings('/day/2026-10-27')

      expect(screen.getByRole('combobox', { name: 'Week 1 is' })).toHaveDisplayValue(
        'First week with 3 days',
      )
    })

    it('shows the current rule when opened', async () => {
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })

      const { page } = await openSettings('/day/2026-10-27')

      expect(within(page).getByRole('combobox', { name: 'Week starts on' })).toHaveValue('7')
      expect(within(page).getByRole('combobox', { name: 'Week 1 is' })).toHaveValue('1')
    })

    it('closes with "Back to planner" or Escape', async () => {
      const { user } = await openSettings('/day/2026-10-27')
      await user.click(backLink())
      expect(onShow()).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.keyboard('{Escape}')
      expect(onShow()).not.toBeInTheDocument()
    })

    it('opens from the command palette', async () => {
      const { user } = renderApp(server, '/day/2026-10-27')
      await screen.findByRole('navigation', { name: 'Week' })

      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'settings{Enter}')

      expect(await title('General')).toBeInTheDocument()
    })
  })

  describe('its address', () => {
    const TODAY = 'Monday, October 26, 2026'
    const dayEditor = () => screen.findByRole('textbox', { name: TODAY })

    /** Renders `path` with today's page ready. */
    const openPlanner = async (path = '/day/2026-10-26') => {
      const view = renderApp(server, path)
      const textbox = await dayEditor()
      const back = () => act(() => view.router.navigate(-1))
      return { ...view, textbox, back, path: () => view.router.state.location.pathname }
    }

    it('is below the day’s, and closing leads back to the day’s page', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27')
      await screen.findByRole('navigation', { name: 'Week' })
      const path = () => router.state.location.pathname

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await waitFor(() => {
        expect(path()).toBe('/day/2026-10-27/settings')
      })
      // The planner is out of sight and out of reach, not gone.
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()

      await user.click(backLink())
      await waitFor(() => {
        expect(path()).toBe('/day/2026-10-27')
      })
      expect(onShow()).not.toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    })

    it('keeps what was typed offline while Settings is open', async () => {
      const { user, textbox, back } = await openPlanner()
      server.setOffline(true)
      typeInto(textbox, 'Written on the train')

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      expect(await shown()).toBeInTheDocument()
      await back()

      expect(await dayEditor()).toBe(textbox)
      expect(editorText(textbox)).toBe('Written on the train')
      server.setOffline(false)
      window.dispatchEvent(new Event('online'))
      await waitFor(async () => {
        expect((await api.getNote('day', '2026-10-26'))?.content).toBe('Written on the train')
      })
    })

    it('keeps a conflict while Settings is open', async () => {
      await api.saveNote('day', '2026-10-26', 'Run 5km', 0)
      const { user, textbox } = await openPlanner()
      await waitFor(() => {
        expect(editorText(textbox)).toBe('Run 5km')
      })
      await api.saveNote('day', '2026-10-26', 'Run 10km', 1)
      replaceText(textbox, 'Run 8km')
      const keepMine = await screen.findByRole('radio', { name: /Keep mine/ }, { timeout: 3000 })
      await user.click(keepMine)

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.click(await shown())

      await waitFor(() => {
        expect(onShow()).not.toBeInTheDocument()
      })
      expect(screen.getByRole('radio', { name: /Keep mine/ })).toBeChecked()
    })

    it('goes back to the planner with the browser’s Back button', async () => {
      const { user, back, path } = await openPlanner()
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      expect(await shown()).toBeInTheDocument()

      await back()

      expect(path()).toBe('/day/2026-10-26')
      expect(onShow()).not.toBeInTheDocument()
      expect(await dayEditor()).toBeInTheDocument()
    })

    it('opens a category from its address', async () => {
      const { router } = renderApp(server, '/day/2026-10-26/settings/templates')

      expect(await shown()).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates')
    })

    it('leads to the day’s page from an address it does not know', async () => {
      const { router } = renderApp(server, '/day/2026-10-27/settings/nope')

      await screen.findByRole('navigation', { name: 'Week' })
      expect(router.state.location.pathname).toBe('/day/2026-10-27')
      expect(onShow()).not.toBeInTheDocument()
      // Replaced, so that Back does not come here again.
      expect(router.state.historyAction).toBe('REPLACE')
    })

    it('leads to today from a day that is none', async () => {
      const { router } = renderApp(server, '/day/nope/settings')

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-26')
      })
    })

    it('has no shortcuts while open', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26/settings')
      await shown()

      await user.keyboard('{Meta>}k{/Meta}')

      expect(screen.queryByRole('dialog', { name: 'Commands' })).not.toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings')
    })

    it.each(['day', 'week'])('edits the %s template on the day’s page', async (kind) => {
      const { user, router } = renderApp(server, '/day/2026-10-27/settings/templates')

      await user.click(await screen.findByRole('button', { name: `Edit ${kind} template` }))

      const name = kind === 'day' ? 'Day template' : 'Week template'
      expect(await screen.findByRole('dialog', { name })).toBeInTheDocument()
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-27')
      })
      expect(onShow()).not.toBeInTheDocument()
    })

    it('makes a new layout on the day’s page', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27/settings/layout')

      await user.click(await screen.findByRole('button', { name: 'New layout' }))

      expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument()
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/day/2026-10-27')
      })
      expect(onShow()).not.toBeInTheDocument()
    })

    it('gives the cursor back to the page it was in', async () => {
      await api.saveSettings({ ...DEFAULT_SETTINGS, keymap: { 'settings.open': ['Mod+Comma'] } })
      const { user, textbox } = await openPlanner()
      typeInto(textbox, 'Run 5km')
      placeCursor(textbox, 3)

      await user.keyboard('{Meta>}[Comma]{/Meta}')
      expect(await shown()).toBeInTheDocument()
      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(textbox).toHaveFocus()
      })
      expect(selectionOf(textbox)).toEqual({ anchor: 3, head: 3 })
    })

    it('gives the cursor back after opening from the command palette', async () => {
      const { user, textbox } = await openPlanner()
      placeCursor(textbox, 0)

      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'settings{Enter}')
      await user.click(await shown())

      await waitFor(() => {
        expect(textbox).toHaveFocus()
      })
    })

    it('gives the cursor back after Forward into Settings and Back', async () => {
      const { user, textbox, back, router } = await openPlanner()
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await shown()
      await back()
      typeInto(textbox, 'Run 5km')
      placeCursor(textbox, 3)

      await act(() => router.navigate(1))
      await shown()
      await back()

      await waitFor(() => {
        expect(textbox).toHaveFocus()
      })
      expect(selectionOf(textbox)).toEqual({ anchor: 3, head: 3 })
    })

    it('leaves the cursor out of the page when Settings is closed by touch', async () => {
      const { user, textbox } = await openPlanner()
      placeCursor(textbox, 0)
      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'settings{Enter}')

      await user.pointer({ keys: '[TouchA]', target: await shown() })

      await waitFor(() => {
        expect(onShow()).not.toBeInTheDocument()
      })
      expect(textbox).not.toHaveFocus()
    })

    it('gives focus back to the Settings button', async () => {
      const { user } = await openPlanner()
      const button = screen.getByRole('button', { name: 'Settings' })

      await user.click(button)
      await shown()
      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(button).toHaveFocus()
      })
    })
  })

  describe('Back and Forward around an editor opened from Settings', () => {
    type User = ReturnType<typeof renderApp>['user']

    const runCommand = async (user: User, title: string) => {
      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), `${title}{Enter}`)
    }

    const EDITORS = [
      {
        editor: 'day template',
        category: 'Templates',
        button: 'Edit day template',
        command: 'Edit day template',
        /** Writes something not saved; returns a check that it is still there, with the focus. */
        write: async () => {
          const field = await screen.findByRole('textbox', { name: 'Day template' })
          typeInto(field, 'Stretch')
          return () => {
            expect(screen.getByRole('textbox', { name: 'Day template' })).toBe(field)
            expect(editorText(field)).toBe('Stretch')
            expect(field).toHaveFocus()
          }
        },
      },
      {
        editor: 'new layout',
        category: 'Layout',
        button: 'New layout',
        command: 'Edit layout',
        write: async (user: User) => {
          const field = await screen.findByRole('textbox', { name: 'Name' })
          await user.clear(field)
          await user.type(field, 'Mine')
          return () => {
            expect(screen.getByRole('textbox', { name: 'Name' })).toBe(field)
            expect(field).toHaveValue('Mine')
            expect(field).toHaveFocus()
          }
        },
      },
    ]

    const openPlanner = async () => {
      const view = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      const go = (delta: number) => act(() => view.router.navigate(delta))
      const openSettings = () => view.user.click(screen.getByRole('button', { name: 'Settings' }))
      /** Settings is not on show, and the address is the day's page. */
      const expectNoSettings = async () => {
        await waitFor(() => {
          expect(view.router.state.location.pathname).toBe('/day/2026-10-26')
        })
        expect(onShow()).not.toBeInTheDocument()
      }
      return { ...view, go, openSettings, expectNoSettings }
    }

    it.each(EDITORS)(
      'keeps the $editor on Back and Forward',
      async ({ category, button, write }) => {
        const { user, router, go, openSettings, expectNoSettings } = await openPlanner()
        await openSettings()
        await goTo(user, category)
        await user.click(await screen.findByRole('button', { name: button }))
        const stillThere = await write(user)
        await expectNoSettings()

        await go(-1)
        // The entry gone back to is the day's own, not one of Settings sent on from there.
        expect(router.state.historyAction).toBe('POP')
        await expectNoSettings()
        stillThere()

        await go(1)
        await expectNoSettings()
        stillThere()
      },
    )

    it.each(EDITORS)(
      'keeps the $editor on Back to where Settings was',
      async ({ category, button, write }) => {
        const { user, go, openSettings, expectNoSettings } = await openPlanner()
        await openSettings()
        await user.click(await shown())
        await screen.findByRole('navigation', { name: 'Week' })
        await openSettings()
        await goTo(user, category)
        await user.click(await screen.findByRole('button', { name: button }))
        const stillThere = await write(user)
        await expectNoSettings()

        await go(-1)
        await go(-1)

        await expectNoSettings()
        stillThere()
      },
    )

    it.each(EDITORS)(
      'keeps the $editor on Forward to where Settings was',
      async ({ command, write }) => {
        const { user, go, openSettings, expectNoSettings } = await openPlanner()
        await openSettings()
        await shown()
        await go(-1)
        await runCommand(user, command)
        const stillThere = await write(user)

        await go(1)

        await expectNoSettings()
        stillThere()
      },
    )
  })

  describe('when the settings fail', () => {
    /** The server, answering 500 to the settings request made with `method`. */
    const failing = (method: 'GET' | 'PUT'): TestServer => ({
      ...server,
      fetch: (input, init) =>
        input === '/api/settings' && (init?.method ?? 'GET') === method
          ? Promise.resolve(Response.json({ error: 'internal' }, { status: 500 }))
          : server.fetch(input, init),
    })

    it.each(['/day/2026-10-26', '/day/2026-10-26/settings'])(
      'to load, says so and keeps the planner (%s)',
      async (path) => {
        const { user } = renderApp(failing('GET'), path)
        const message = await screen.findByRole('alert')
        expect(message).toHaveTextContent('Your settings could not be loaded.')

        await user.click(screen.getByRole('button', { name: 'Settings' }))

        expect(screen.getByRole('alert')).toHaveTextContent('Your settings could not be loaded.')
        expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument()
      },
    )

    it('to save, says so while Settings is open, on every category', async () => {
      const { user } = renderApp(failing('PUT'), '/day/2026-10-26/settings')

      await user.selectOptions(
        await screen.findByRole('combobox', { name: 'Week starts on' }),
        'Sunday',
      )

      const page = screen.getByRole('main')
      expect(await within(page).findByRole('alert')).toHaveTextContent(
        'Your settings could not be saved.',
      )
      await goTo(user, 'Your pages')
      expect(within(screen.getByRole('main')).getByRole('alert')).toHaveTextContent(
        'Your settings could not be saved.',
      )
    })
  })

  describe('week pages written before the week start changed', () => {
    it('are still shown, and edits keep going to them', async () => {
      // Written while weeks started on Monday 26 October.
      await api.saveNote('week', '2026-10-26', 'Plans', 0)
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })

      renderApp(server, '/day/2026-10-27')

      const week = await screen.findByRole('textbox', { name: 'Week 44' })
      expect(editorText(week)).toBe('Plans')
      expect(screen.getByRole('region', { name: 'Week 44' })).toHaveTextContent('Oct 25 – 31, 2026')

      typeInto(week, ' and more')
      await waitFor(async () => {
        expect((await api.getNote('week', '2026-10-26'))?.content).toBe('Plans and more')
      })
      expect(await api.getNote('week', '2026-10-25')).toBeNull()
    })

    it('give way to a page that starts on the week’s first day', async () => {
      await api.saveNote('week', '2026-10-26', 'Old Monday page', 0)
      await api.saveNote('week', '2026-10-25', 'Sunday page', 0)
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })

      renderApp(server, '/day/2026-10-27')

      expect(editorText(await screen.findByRole('textbox', { name: 'Week 44' }))).toBe(
        'Sunday page',
      )
    })

    it('do not leak into the next week', async () => {
      // Monday 19 October belongs to the Sunday 18 week, not to the Sunday 25 one.
      await api.saveNote('week', '2026-10-19', 'Last week', 0)
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })

      renderApp(server, '/day/2026-10-27')

      expect(editorText(await screen.findByRole('textbox', { name: 'Week 44' }))).toBe('')
    })
  })

  describe('export', () => {
    it('downloads every page as markdown files in a zip', async () => {
      const { page } = await openSettings('/day/2026-10-27', 'Your pages')

      const download = within(page).getByRole('link', { name: 'Download all pages' })

      expect(download).toHaveAttribute('href', '/api/export')
      expect(download).toHaveAttribute('download')
    })
  })

  describe('sign-ups', () => {
    const signupSwitch = () => screen.getByRole('switch', { name: 'Anyone can create an account' })

    it('the admin opens and closes them', async () => {
      const { user, page } = await openSettings('/day/2026-10-27', 'This server')
      expect(page).toHaveTextContent('When off, nobody new can join.')
      expect(signupSwitch()).not.toBeChecked()

      await user.click(signupSwitch())
      await waitFor(async () => {
        expect((await api.authState()).signupOpen).toBe(true)
      })
      expect(signupSwitch()).toBeChecked()

      await user.click(signupSwitch())
      await waitFor(async () => {
        expect((await api.authState()).signupOpen).toBe(false)
      })
    })

    it('shows This server to admins only', async () => {
      await api.setInstanceSettings({ signupOpen: true })
      const admin = renderApp(server, '/day/2026-10-27/settings/server')
      expect(await title('This server')).toBeInTheDocument()
      // Not sent away while it was still asking who this is.
      expect(admin.router.state.location.pathname).toBe('/day/2026-10-27/settings/server')
      admin.unmount()

      await server.signup('member@example.com')
      const { router } = renderApp(server, '/day/2026-10-27/settings/server')

      expect(await title('General')).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-27/settings')
      expect(router.state.historyAction).toBe('REPLACE')
      expect(
        within(categories()).queryByRole('link', { name: 'This server' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    })
  })
})
