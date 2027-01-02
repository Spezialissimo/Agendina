import { DEFAULT_SETTINGS } from '@agendina/contract'
import { US_WEEK, type Layout } from '@agendina/core'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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

/** A desktop layout with only the week page: nothing like Phone journal. */
const WEEK_ONLY: Layout = {
  weekStrip: false,
  main: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
  drawers: {
    left: {
      node: { type: 'panel', id: 'calendar', panel: { type: 'calendar' } },
      size: 0.3,
      closeOnBlur: false,
    },
  },
}

/** The bar above the pages (jsdom takes every page's `header` for a banner too). */
const topBarElement = () => screen.getByText('Agendina').closest('header') as HTMLElement

describe('the phone', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    localStorage.clear()
    forgetUnsavedOpenChildren()
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  /** Today is Monday 26 October 2026 (ISO week 44). */
  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26', {
      screen: 'phone',
      now: new Date('2026-10-26T09:00:00'),
    })
    await screen.findByRole('textbox', { name: MONDAY })
    return view
  }
  const strip = () => within(screen.getByRole('navigation', { name: 'Week' }))

  it('shows the week strip, the day page, and the week as a bar', async () => {
    await open()

    expect(strip().getAllByRole('link')).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /drawer$/ })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: MONDAY })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('textbox', { name: WEEK })).not.toBeInTheDocument()
    // Phone journal keeps its strip as it ships: nothing to drag on a phone.
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  it('has Today, the calendar, the commands and Settings above the days', async () => {
    await open()

    const banner = topBarElement()
    const days = within(banner).getByRole('navigation', { name: 'Week' })
    for (const name of ['Today', 'Choose a day', 'Commands', 'Settings']) {
      const button = within(banner).getByRole('button', { name })
      // Before the days, as they are above them.
      expect(button.compareDocumentPosition(days)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    }
  })

  it('keeps the strip to one compact row: the arrows and the days', async () => {
    await open()

    expect(
      strip()
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Previous week', 'Next week'])
    expect(strip().queryByText(WEEK)).not.toBeInTheDocument()
    expect(strip().queryByText(/Oct 26/)).not.toBeInTheDocument()
    expect(strip().queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
    expect(strip().queryByRole('button', { name: /Choose a day/ })).not.toBeInTheDocument()
  })

  it('marks today apart from the selected day', async () => {
    await open()

    tap(strip().getByRole('link', { name: /^Tue 27/ }))

    await screen.findByRole('textbox', { name: TUESDAY })
    const today = strip().getByRole('link', { name: /^Mon 26/ })
    const tuesday = strip().getByRole('link', { name: /^Tue 27/ })
    expect(today).toHaveAttribute('data-today')
    expect(today).not.toHaveAttribute('aria-current')
    expect(tuesday).toHaveAttribute('aria-current', 'date')
    expect(tuesday).not.toHaveAttribute('data-today')
  })

  it('opens a day picked in the strip without focusing the editor', async () => {
    const { router } = await open()

    tap(strip().getByRole('link', { name: /^Tue 27/ }))

    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-27')
    expect(screen.getByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    await rest()
    expect(document.activeElement?.closest('.cm-content')).toBeNull()
  })

  it('keeps the strip while browsing weeks', async () => {
    const { router } = await open()

    tap(strip().getByRole('button', { name: 'Next week' }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-11-02')
    })
    expect(strip().getByRole('link', { name: /^Mon 2/ })).toHaveAttribute('aria-current', 'date')
    expect(strip().getAllByRole('link')).toHaveLength(7)
  })

  it('opens the month from the calendar button', async () => {
    const { user, router } = await open()

    await user.click(screen.getByRole('button', { name: 'Choose a day' }))
    const month = within(await screen.findByRole('dialog', { name: 'October 2026' }))
    await user.click(month.getByRole('button', { name: /October 29/ }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-10-29')
    })
  })

  it('lists no shortcuts and no commands to move between pages', async () => {
    const { user } = await open()

    await user.click(screen.getByRole('button', { name: 'Commands' }))

    const commands = within(screen.getByRole('dialog', { name: 'Commands' }))
    expect(commands.getByRole('option', { name: 'Previous day' })).toBeInTheDocument()
    expect(commands.queryByRole('option', { name: /^Page / })).not.toBeInTheDocument()
    expect(commands.getAllByRole('option').map((o) => o.querySelector('kbd'))).toEqual(
      commands.getAllByRole('option').map(() => null),
    )
  })

  it('closes the month with a tap beside it, and goes nowhere', async () => {
    const { user, router } = await open()
    await user.click(screen.getByRole('button', { name: 'Choose a day' }))
    await screen.findByRole('dialog', { name: 'October 2026' })

    const scrim = document.querySelector('.month-scrim')
    expect(scrim).toBeInTheDocument()
    await user.click(scrim as HTMLElement)

    expect(screen.queryByRole('dialog', { name: 'October 2026' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-26')
  })

  it('keeps the keyboard in the month while it is open over the pages', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Choose a day' }))
    const month = await screen.findByRole('dialog', { name: 'October 2026' })
    expect(month).toHaveAttribute('aria-modal', 'true')

    // Past the last day, and back past the first button.
    for (let i = 0; i < 45; i++) {
      await user.tab()
      expect(month).toContainElement(document.activeElement as HTMLElement)
    }
    for (let i = 0; i < 45; i++) {
      await user.tab({ shift: true })
      expect(month).toContainElement(document.activeElement as HTMLElement)
    }

    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Choose a day' })).toHaveFocus()
  })

  it('reaches Today and Choose a day from the commands', async () => {
    const { user, router } = await open()
    const run = async (command: string) => {
      await user.click(screen.getByRole('button', { name: 'Commands' }))
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), command)
      await user.keyboard('{Enter}')
    }

    await run('Choose a day')
    const month = within(await screen.findByRole('dialog', { name: 'October 2026' }))
    await user.click(month.getByRole('button', { name: /October 29/ }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-10-29')
    })
    expect(screen.queryByRole('dialog', { name: 'October 2026' })).not.toBeInTheDocument()

    await run('Today')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })
  })

  it('changes day with one tap after writing', async () => {
    const { router } = await open()
    const day = screen.getByRole('textbox', { name: MONDAY })
    tap(day)
    placeCursor(day, 0)
    typeInto(day, 'Phone note')
    fireEvent.keyDown(day, { key: 'a' })

    tap(strip().getByRole('link', { name: /^Tue 27/ }))
    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-27')

    fireEvent.keyDown(screen.getByRole('textbox', { name: TUESDAY }), { key: 'a' })
    tap(strip().getByRole('button', { name: 'Next week' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-11-03')
    })
  })

  it('opens the week from its bar', async () => {
    await open()

    tap(screen.getByRole('button', { name: WEEK }))

    expect(await screen.findByRole('textbox', { name: WEEK })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: MONDAY })).toHaveAttribute('aria-expanded', 'false')
  })

  // Resizing a slot from a bar to a page runs on the main thread, which stutters on a phone; a
  // page and a bar that never share a name only fade and move, which the compositor runs alone.
  it('opens the week by fading its bar out and sliding its page in, not by resizing the bar', async () => {
    await open()
    const bar = screen.getByRole('button', { name: WEEK })
    const barName = bar.style.viewTransitionName
    expect(barName).not.toBe('')
    expect(bar.style.viewTransitionClass).toBe('phone-bar')

    tap(bar)

    const page = (await screen.findByRole('textbox', { name: WEEK })).closest<HTMLElement>(
      '.accordion-child',
    )
    expect(page?.style.viewTransitionName).not.toBe('')
    expect(page?.style.viewTransitionName).not.toBe(barName)
    expect(page?.style.viewTransitionClass).toMatch(/\bphone-page\b/)
    // The week, below the day, comes up from below; the day, above the week, comes down.
    expect(page?.style.viewTransitionClass).toBe('phone-page')

    tap(screen.getByRole('button', { name: MONDAY }))

    const day = (await screen.findByRole('textbox', { name: MONDAY })).closest<HTMLElement>(
      '.accordion-child',
    )
    expect(day?.style.viewTransitionClass).toBe('phone-page from-above')
  })

  it.each([
    ['Next week', '/day/2026-11-02', 'Week 45'],
    ['Previous week', '/day/2026-10-19', 'Week 43'],
  ])('keeps the week open when %s changes the week', async (arrow, path, week) => {
    const { router } = await open()
    tap(screen.getByRole('button', { name: WEEK }))
    await screen.findByRole('textbox', { name: WEEK })

    tap(strip().getByRole('button', { name: arrow }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(path)
    })
    expect(await screen.findByRole('textbox', { name: week })).toBeInTheDocument()
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /^Monday/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('keeps the day open when Next week changes the week', async () => {
    const { router } = await open()

    tap(strip().getByRole('button', { name: 'Next week' }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-11-02')
    })
    expect(
      await screen.findByRole('textbox', { name: 'Monday, November 2, 2026' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Week 45' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('opens the day when a day is picked in the strip with the week open', async () => {
    const { router } = await open()
    tap(screen.getByRole('button', { name: WEEK }))
    await screen.findByRole('textbox', { name: WEEK })

    tap(strip().getByRole('link', { name: /^Tue 27/ }))

    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-27')
    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens the day when Today is run after writing in the week', async () => {
    const { user, router } = await open()
    tap(strip().getByRole('link', { name: /^Tue 27/ }))
    await screen.findByRole('textbox', { name: TUESDAY })
    tap(screen.getByRole('button', { name: WEEK }))
    const week = await screen.findByRole('textbox', { name: WEEK })
    tap(week)
    placeCursor(week, 0)
    typeInto(week, 'Week note')

    await user.click(screen.getByRole('button', { name: 'Commands' }))
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'Today')
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-26')
    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows no written dot on the phone, but still says the day is written', async () => {
    await api.saveNote('day', '2026-10-27', 'written', 0)
    await open()

    const tuesday = await strip().findByRole('link', { name: 'Tue 27, written' })
    expect(Array.from(tuesday.children).map((c) => c.className)).toEqual([
      'week-day-name',
      'week-day-date',
    ])
  })

  it('has no focus mode in Settings', async () => {
    const { user } = await open()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('link', { name: 'General' }))

    const settings = within(screen.getByRole('main'))
    expect(settings.queryByRole('group', { name: 'Focus' })).not.toBeInTheDocument()
    expect(settings.queryByRole('checkbox', { name: 'Focus mode' })).not.toBeInTheDocument()
    expect(settings.getByRole('combobox', { name: 'Week starts on' })).toBeInTheDocument()
  })

  it('has no layouts in Settings and no Edit layout command', async () => {
    const { user } = await open()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const categories = within(screen.getByRole('navigation', { name: 'Settings' }))
    expect(categories.queryByRole('link', { name: 'Layout' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Planner' }))

    await user.click(screen.getByRole('button', { name: 'Commands' }))
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'edit')
    expect(screen.getByRole('option', { name: /Edit day template/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Edit layout/ })).not.toBeInTheDocument()
  })

  describe('Settings', () => {
    const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
    const links = () =>
      within(screen.getByRole('navigation', { name: 'Settings' })).getAllByRole('link')

    it('lists the categories, each with a way back', async () => {
      const { user, router } = await open()

      await user.click(screen.getByRole('button', { name: 'Settings' }))

      expect(await heading('Settings')).toHaveFocus()
      expect(
        links().map((link) => [link.textContent, link.getAttribute('href')?.split('/').pop()]),
      ).toEqual([
        ['GeneralWeeks start on Monday', 'general'],
        ['TemplatesWhat new pages start with', 'templates'],
        ['Your pagesDownload everything you wrote', 'pages'],
        ['This serverWho can create an account', 'server'],
      ])
      for (const name of ['General', 'Templates', 'Your pages', 'This server']) {
        await user.click(screen.getByRole('link', { name }))
        expect(await heading(name)).toHaveFocus()
        expect(screen.queryByRole('navigation', { name: 'Settings' })).not.toBeInTheDocument()
        await user.click(screen.getByRole('link', { name: 'Settings' }))
        await heading('Settings')
      }
      await user.click(screen.getByRole('link', { name: 'Planner' }))
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('says on which day weeks start', async () => {
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
      const { user } = await open()

      await user.click(screen.getByRole('button', { name: 'Settings' }))

      expect(screen.getByRole('link', { name: 'General' })).toHaveAccessibleDescription(
        'Weeks start on Sunday',
      )
    })

    it('leads from the address of Layout to the list', async () => {
      const view = renderApp(server, '/day/2026-10-26/settings/layout', { screen: 'phone' })

      await screen.findByRole('navigation', { name: 'Settings' })

      expect(view.router.state.location.pathname).toBe('/day/2026-10-26/settings')
      expect(view.router.state.historyAction).toBe('REPLACE')
    })

    it('says when the settings could not be saved, on the list too', async () => {
      const failing: TestServer = {
        ...server,
        fetch: (input, init) =>
          input === '/api/settings' && init?.method === 'PUT'
            ? Promise.resolve(Response.json({ error: 'internal' }, { status: 500 }))
            : server.fetch(input, init),
      }
      const view = renderApp(failing, '/day/2026-10-26/settings/general', { screen: 'phone' })
      await view.user.selectOptions(
        await screen.findByRole('combobox', { name: 'Week starts on' }),
        'Sunday',
      )
      await screen.findByRole('alert')

      await view.user.click(screen.getByRole('link', { name: 'Settings' }))

      expect(screen.getByRole('alert')).toHaveTextContent('Your settings could not be saved.')
    })
  })

  it('shows Phone journal even when the desktop shows a custom layout', async () => {
    await api.saveSettings(settingsWithLayout(WEEK_ONLY))

    await open()

    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /drawer$/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Calendar' })).not.toBeInTheDocument()
  })
})
