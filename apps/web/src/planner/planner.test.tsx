import { DEFAULT_SETTINGS, type UserSettings } from '@agendina/contract'
import { US_WEEK, activeLayout, type LayoutNode } from '@agendina/core'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'

/** The main area of the layout on show on the desktop. */
const mainOf = (settings: UserSettings) => activeLayout(settings.layouts, 'desktop').layout.main

describe('planner', () => {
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
  const page = (name: string) => screen.getByRole('region', { name })
  /** In Open planner, the splitter between the week and the day. */
  const pagesSeparator = async () => {
    const all = await screen.findAllByRole('separator', { name: 'Resize pages' })
    const found = all.find((s) => s.getAttribute('aria-orientation') === 'vertical')
    if (found === undefined) throw new Error('No splitter between the pages')
    return found
  }

  describe('the page being written in', () => {
    const DAY = 'Monday, October 26, 2026'
    const WEEK = 'Week 44'
    const textbox = (name: string) => screen.findByRole('textbox', { name })
    const aa = (name: string) => within(page(name)).queryByRole('button', { name: /^Aa, / })
    const status = (name: string) => within(page(name)).getByRole('status')
    const expectWritingIn = async (name: string, other: string) => {
      await waitFor(() => {
        expect(aa(name)).not.toBeNull()
      })
      expect(within(status(name)).getByText('Saved')).toBeVisible()
      expect(aa(other)).toBeNull()
      expect(within(status(other)).getByText('Saved')).not.toBeVisible()
    }
    const open = async () => {
      const view = renderApp(server, '/day/2026-10-26')
      await textbox(DAY)
      await textbox(WEEK)
      return view
    }

    it('shows Saved and Aa only on the page being written in', async () => {
      const { user } = await open()
      // Before anything has focus: the selected day.
      await expectWritingIn(DAY, WEEK)

      await user.click(await textbox(WEEK))
      await expectWritingIn(WEEK, DAY)

      placeCursor(await textbox(DAY), 0)
      await expectWritingIn(DAY, WEEK)
    })

    it('stays the page being written in when focus moves to the top bar or a pop-up', async () => {
      const { user } = await open()
      placeCursor(await textbox(WEEK), 0)

      await user.click(screen.getByRole('button', { name: 'Choose a day' }))
      await screen.findByRole('dialog', { name: 'October 2026' })

      await expectWritingIn(WEEK, DAY)
    })

    it('is the selected day again once the page written in is off screen', async () => {
      const { router } = await open()
      placeCursor(await textbox(WEEK), 0)

      await router.navigate('/day/2026-11-04')

      await textbox('Wednesday, November 4, 2026')
      await textbox('Week 45')
      await expectWritingIn('Wednesday, November 4, 2026', 'Week 45')
    })

    it('is the selected week in a layout without the selected day', async () => {
      await api.saveSettings(
        settingsWithLayout({
          type: 'panel',
          id: 'w',
          panel: { type: 'note', kind: 'week', offset: 0 },
        }),
      )
      renderApp(server, '/day/2026-10-26')
      await textbox(WEEK)

      await waitFor(() => {
        expect(aa(WEEK)).not.toBeNull()
      })
    })

    it('still says that a page not being written in is being saved', async () => {
      // A save of the week page that never gets an answer.
      const slow: TestServer = {
        ...server,
        fetch: (input, init) =>
          init?.method === 'PUT' && input.includes('/api/notes/week/')
            ? new Promise<Response>(() => undefined)
            : server.fetch(input, init),
      }
      renderApp(slow, '/day/2026-10-26')
      placeCursor(await textbox(DAY), 0)

      typeInto(await textbox(WEEK), 'Plan the trip')

      const saving = await within(status(WEEK)).findByText('Saving…', {}, { timeout: 3000 })
      expect(saving).toBeVisible()
      expect(aa(WEEK)).toBeNull()
    })

    it('marks the page being written in, for its edge, not every selected page', async () => {
      await open()
      await waitFor(() => {
        expect(page(DAY)).toHaveAttribute('data-writing')
      })
      expect(page(WEEK)).not.toHaveAttribute('data-writing')

      placeCursor(await textbox(WEEK), 0)

      expect(page(WEEK)).toHaveAttribute('data-writing')
      expect(page(DAY)).not.toHaveAttribute('data-writing')
      // Both stay the selected ones.
      expect(page(DAY)).toHaveAttribute('aria-current', 'true')
      expect(page(WEEK)).toHaveAttribute('aria-current', 'true')
    })

    it('still says when a page not being written in could not be saved', async () => {
      await open()
      placeCursor(await textbox(DAY), 0)

      server.setOffline(true)
      typeInto(await textbox(WEEK), 'Plan the trip')

      const offline = await within(status(WEEK)).findByText('Offline, will retry')
      expect(offline).toBeVisible()
      expect(aa(WEEK)).toBeNull()
    })

    it('still says when a page not being written in has a conflict', async () => {
      await api.saveNote('week', '2026-10-26', 'one', 0)
      await open()
      placeCursor(await textbox(DAY), 0)
      await api.saveNote('week', '2026-10-26', 'theirs', 1)

      typeInto(await textbox(WEEK), ' mine')

      const conflict = await within(status(WEEK)).findByText(
        'Conflict: this page changed elsewhere',
      )
      expect(conflict).toBeVisible()
    })
  })

  describe('pages', () => {
    it('tells the planner which screen it is on', async () => {
      const { unmount } = renderApp(server, '/day/2026-10-26', { screen: 'phone' })
      // Phone journal shows the day page, with the week closed under it.
      await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      expect(document.querySelector('.planner')).toHaveAttribute('data-screen', 'phone')
      unmount()

      renderApp(server, '/day/2026-10-26')
      await screen.findByRole('textbox', { name: 'Week 44' })
      expect(document.querySelector('.planner')).toHaveAttribute('data-screen', 'desktop')
    })

    it('shows the week page and the focused day page with what was written', async () => {
      // Monday 26 October 2026 starts ISO week 44 (26 Oct – 1 Nov).
      await api.saveNote('week', '2026-10-26', '| Squat | [x] |', 0)
      await api.saveNote('day', '2026-10-26', '- [ ] Finish report', 0)

      renderApp(server, '/day/2026-10-26')

      const week = await screen.findByRole('textbox', { name: 'Week 44' })
      const day = await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      expect(page('Week 44')).toContainElement(week)
      expect(editorText(week)).toBe('| Squat | [x] |')
      expect(editorText(day)).toBe('- [ ] Finish report')
    })

    it('shows empty pages for days nobody wrote yet', async () => {
      renderApp(server, '/day/2026-10-27')

      expect(
        await screen.findByRole('region', { name: 'Tuesday, October 27, 2026' }),
      ).toBeInTheDocument()
      expect(page('Week 44')).toBeInTheDocument()
    })

    it('opens the week page following the user’s week rule', async () => {
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
      await api.saveNote('week', '2026-10-25', 'US week', 0)

      renderApp(server, '/day/2026-10-26')

      expect(editorText(await screen.findByRole('textbox', { name: 'Week 44' }))).toBe('US week')
      const days = within(await screen.findByRole('navigation', { name: 'Week' })).getAllByRole(
        'link',
      )
      expect(days[0]).toHaveAccessibleName(/^Sun 25/)
    })

    describe('neighbour pages', () => {
      const yesterdayAndToday: LayoutNode = {
        type: 'split',
        id: 'pages',
        direction: 'row',
        children: [
          {
            size: 1,
            node: {
              type: 'panel',
              id: 'yesterday',
              panel: { type: 'note', kind: 'day', offset: -1 },
            },
          },
          {
            size: 2,
            node: { type: 'panel', id: 'today', panel: { type: 'note', kind: 'day', offset: 0 } },
          },
          {
            size: 1,
            node: {
              type: 'panel',
              id: 'next-week',
              panel: { type: 'note', kind: 'week', offset: 1 },
            },
          },
        ],
      }

      it('are written in where they are, without selecting their day', async () => {
        await api.saveNote('day', '2026-10-25', 'Sunday walk', 0)
        await api.saveSettings(settingsWithLayout(yesterdayAndToday))
        const { router } = renderApp(server, '/day/2026-10-26')

        const sunday = await screen.findByRole('textbox', { name: 'Sunday, October 25, 2026' })
        expect(editorText(sunday)).toBe('Sunday walk')
        typeInto(sunday, ', then lunch')
        typeInto(await screen.findByRole('textbox', { name: 'Week 45' }), 'Plan the trip')

        await waitFor(async () => {
          expect(await api.getNote('day', '2026-10-25')).toMatchObject({
            content: 'Sunday walk, then lunch',
          })
          expect(await api.getNote('week', '2026-11-02')).toMatchObject({
            content: 'Plan the trip',
          })
        })
        expect(router.state.location.pathname).toBe('/day/2026-10-26')
        expect(screen.queryByRole('button', { name: /^Open / })).toBeNull()
      })

      it('are told apart from the selected page', async () => {
        await api.saveSettings(settingsWithLayout(yesterdayAndToday))
        renderApp(server, '/day/2026-10-26')

        await screen.findByRole('textbox', { name: 'Sunday, October 25, 2026' })
        expect(page('Monday, October 26, 2026')).toHaveAttribute('aria-current', 'true')
        expect(page('Sunday, October 25, 2026')).not.toHaveAttribute('aria-current')
        expect(page('Week 45')).not.toHaveAttribute('aria-current')
      })
    })
  })

  describe('top bar', () => {
    it('shows its actions as icons with a name and a tooltip', async () => {
      renderApp(server, '/day/2026-10-26')

      for (const name of ['Settings', 'Previous week', 'Next week']) {
        const button = await screen.findByRole('button', { name })
        expect(button).toHaveAttribute('title', name)
        expect(button).not.toHaveTextContent(/\S/)
        expect(button.querySelector('svg')).not.toBeNull()
      }
    })

    it('acts on the first click right after writing, with the mouse still', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const day = await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      await user.click(day)
      await user.keyboard('Morning pages')

      await user.click(screen.getByRole('button', { name: 'Settings' }))

      expect(screen.getByRole('link', { name: 'Back to planner' })).toBeInTheDocument()
    })
  })

  describe('week strip', () => {
    it('lists the days of the focused week, marking the focused day, today and written days', async () => {
      await api.saveNote('day', '2026-10-21', 'written', 0)
      renderApp(server, '/day/2026-10-23', { now: new Date('2026-10-26T09:00:00') })

      const strip = await screen.findByRole('navigation', { name: 'Week' })

      expect(within(strip).getByText('Week 43')).toBeInTheDocument()
      const days = within(strip).getAllByRole('link')
      expect(days.map((d) => d.textContent)).toEqual([
        'Mon19',
        'Tue20',
        'Wed21',
        'Thu22',
        'Fri23',
        'Sat24',
        'Sun25',
      ])
      expect(within(strip).getByRole('link', { name: /^Fri 23/ })).toHaveAttribute(
        'aria-current',
        'date',
      )
      expect(
        await within(strip).findByRole('link', { name: 'Wed 21, written' }),
      ).toBeInTheDocument()
    })

    it('shows no dot under a written day, but still says it is written', async () => {
      await api.saveNote('day', '2026-10-21', 'written', 0)
      renderApp(server, '/day/2026-10-23', { now: new Date('2026-10-26T09:00:00') })

      const strip = await screen.findByRole('navigation', { name: 'Week' })
      const wednesday = await within(strip).findByRole('link', { name: 'Wed 21, written' })

      expect(Array.from(wednesday.children).map((c) => c.className)).toEqual([
        'week-day-name',
        'week-day-date',
      ])
    })

    it('opens a day of the week', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')

      await user.click(
        within(await screen.findByRole('navigation', { name: 'Week' })).getByRole('link', {
          name: /^Thu 29/,
        }),
      )

      expect(router.state.location.pathname).toBe('/day/2026-10-29')
      expect(
        await screen.findByRole('region', { name: 'Thursday, October 29, 2026' }),
      ).toBeInTheDocument()
    })

    it('moves a week back and forward, and back to today', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-28', {
        now: new Date('2026-10-26T09:00:00'),
      })
      await screen.findByRole('navigation', { name: 'Week' })

      await user.click(within(weekStrip()).getByRole('button', { name: 'Previous week' }))
      expect(router.state.location.pathname).toBe('/day/2026-10-21')
      await user.click(within(weekStrip()).getByRole('button', { name: 'Next week' }))
      await user.click(within(weekStrip()).getByRole('button', { name: 'Next week' }))
      expect(router.state.location.pathname).toBe('/day/2026-11-04')
      expect(await within(weekStrip()).findByText('Week 45')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Today' }))
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('picks any day from the month calendar', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')

      await user.click(await screen.findByRole('button', { name: 'Choose a day' }))
      const calendar = screen.getByRole('dialog', { name: 'October 2026' })
      await user.click(within(calendar).getByRole('button', { name: 'Next month' }))
      const november = screen.getByRole('dialog', { name: 'November 2026' })
      await user.click(within(november).getByRole('button', { name: 'November 3, 2026' }))

      expect(router.state.location.pathname).toBe('/day/2026-11-03')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  describe('month calendar', () => {
    it('closes with the button that opened it', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const button = await screen.findByRole('button', { name: 'Choose a day' })
      await user.click(button)
      expect(screen.getByRole('dialog', { name: 'October 2026' })).toBeInTheDocument()

      await user.click(button)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('takes the keyboard when opened from the palette', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })

      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(
        screen.getByRole('combobox', { name: 'Search commands' }),
        'choose a day{Enter}',
      )

      const calendar = await screen.findByRole('dialog', { name: 'October 2026' })
      expect(within(calendar).getByRole('button', { name: 'October 26, 2026' })).toHaveFocus()
    })

    it('gives the keyboard back on Escape', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const button = await screen.findByRole('button', { name: 'Choose a day' })
      await user.click(button)
      const calendar = screen.getByRole('dialog', { name: 'October 2026' })
      expect(within(calendar).getByRole('button', { name: 'October 26, 2026' })).toHaveFocus()

      await user.keyboard('{Escape}')

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(button).toHaveFocus()
    })

    const openFromPalette = async (user: ReturnType<typeof renderApp>['user']) => {
      await user.keyboard('{Meta>}k{/Meta}')
      await user.keyboard('choose a day{Enter}')
      await screen.findByRole('dialog', { name: 'October 2026' })
    }

    it('gives the keyboard back to the page being written in, opened from the palette', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const day = await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      act(() => {
        day.focus()
      })
      await openFromPalette(user)

      await user.keyboard('{Escape}')

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(day).toHaveFocus()
    })

    it('gives the keyboard to its button on Escape when nothing was being written', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
      await openFromPalette(user)

      await user.keyboard('{Escape}')

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Choose a day' })).toHaveFocus()
    })
  })

  describe('signing out', () => {
    it('says so when it could not sign out, and stays in the planner', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('navigation', { name: 'Week' })
      server.setOffline(true)

      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'sign out{Enter}')

      expect(await screen.findByText(/could not sign out/i)).toHaveAttribute('role', 'alert')
      expect(weekStrip()).toBeInTheDocument()
    })

    it('saves a setting changed just before', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const separator = await pagesSeparator()
      separator.focus()
      await user.keyboard('{ArrowRight}')

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.click(screen.getByRole('button', { name: 'Sign out' }))
      await screen.findByRole('button', { name: 'Sign in' })

      await api.login({ email: 'me@example.com', password: PASSWORD })
      expect(mainOf(await api.settings())).toMatchObject({
        children: [{ size: 0.5 }, { size: 0.5 }],
      })
    })
  })

  describe('resizing', () => {
    it('keeps a size that could not be saved, says so, and saves it once back online', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const separator = await pagesSeparator()
      server.setOffline(true)

      separator.focus()
      await user.keyboard('{ArrowRight}')

      expect(await screen.findByText(/settings could not be saved/i)).toBeInTheDocument()
      expect(separator).toHaveAttribute('aria-valuenow', '50')
      server.setOffline(false)
      window.dispatchEvent(new Event('online'))
      await waitFor(async () => {
        expect(mainOf(await api.settings())).toMatchObject({
          children: [{ size: 0.5 }, { size: 0.5 }],
        })
      })
      await waitFor(() => {
        expect(screen.queryByText(/settings could not be saved/i)).not.toBeInTheDocument()
      })
      expect(separator).toHaveAttribute('aria-valuenow', '50')
    })

    it('drops a drag the browser cancelled, e.g. to scroll on touch', async () => {
      renderApp(server, '/day/2026-10-26')
      const separator = await pagesSeparator()
      const container = separator.parentElement as HTMLElement
      container.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 1000, height: 600 }) as DOMRect

      fireEvent.pointerDown(separator, { clientX: 450, pointerId: 1 })
      fireEvent.pointerMove(separator, { clientX: 300, pointerId: 1 })
      fireEvent.pointerCancel(separator, { pointerId: 1 })
      expect(separator).toHaveAttribute('aria-valuenow', '45')

      // A pointer merely passing over the separator afterwards does not resize.
      fireEvent.pointerMove(separator, { clientX: 200, pointerId: 1 })
      expect(separator).toHaveAttribute('aria-valuenow', '45')
    })

    it('resizes the pages from the keyboard and remembers the sizes', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const separator = await pagesSeparator()
      expect(separator).toHaveAttribute('aria-valuenow', '45')

      separator.focus()
      await user.keyboard('{ArrowRight}{ArrowRight}')

      expect(separator).toHaveAttribute('aria-valuenow', '55')
      await waitFor(async () => {
        const saved = await api.settings()
        expect(mainOf(saved)).toMatchObject({ children: [{ size: 0.55 }, { size: 0.45 }] })
      })
    })

    it('resizes the pages by dragging', async () => {
      renderApp(server, '/day/2026-10-26')
      const separator = await pagesSeparator()
      const container = separator.parentElement as HTMLElement
      container.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 1000, height: 600 }) as DOMRect

      fireEvent.pointerDown(separator, { clientX: 450, pointerId: 1 })
      fireEvent.pointerMove(separator, { clientX: 300, pointerId: 1 })
      fireEvent.pointerUp(separator, { clientX: 300, pointerId: 1 })

      expect(separator).toHaveAttribute('aria-valuenow', '30')
      await waitFor(async () => {
        expect(mainOf(await api.settings())).toMatchObject({
          children: [{ size: 0.3 }, { size: 0.7 }],
        })
      })
    })
  })
})
