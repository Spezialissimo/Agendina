import { DEFAULT_SETTINGS } from '@agendina/contract'
import { layoutOf, type LayoutNode } from '@agendina/core'
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'

// Monday 26 October 2026 starts ISO week 44.
const MONDAY = 'Monday, October 26, 2026'

const DAY: LayoutNode = { type: 'panel', id: 'd', panel: { type: 'note', kind: 'day', offset: 0 } }
const WITHOUT_STRIP = layoutOf(DAY, {}, false)

/** The bar above the pages (jsdom takes every page's `header` for a banner too). */
const topBarElement = () => screen.getByText('Agendina').closest('header') as HTMLElement

describe('the top bar', () => {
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

  const open = async (path = '/day/2026-10-26') => {
    const view = renderApp(server, path, { now: new Date('2026-10-26T09:00:00') })
    await screen.findAllByRole('textbox')
    return view
  }
  const bar = () => within(topBarElement())
  const weekStrip = () => screen.queryByRole('navigation', { name: 'Week' })
  const month = () => screen.queryByRole('dialog', { name: 'October 2026' })

  it('holds the days, Today, the calendar and Settings', async () => {
    await open()

    const nav = bar().getByRole('navigation', { name: 'Week' })
    expect(within(nav).getByText('Week 44')).toBeInTheDocument()
    expect(within(nav).getAllByRole('link')).toHaveLength(7)
    for (const name of ['Today', 'Choose a day', 'Settings']) {
      expect(bar().getByRole('button', { name })).toBeInTheDocument()
    }
    // Signing out is in Settings.
    expect(bar().queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('selects the day that is clicked', async () => {
    const { user, router } = await open()

    await user.click(bar().getByRole('link', { name: /^Wed 28/ }))

    expect(router.state.location.pathname).toBe('/day/2026-10-28')
    expect(bar().getByRole('link', { name: /^Wed 28/ })).toHaveAttribute('aria-current', 'date')
  })

  it('marks today apart from the selected day', async () => {
    await open('/day/2026-10-28')

    const today = bar().getByRole('link', { name: 'Mon 26, today' })
    expect(today).toHaveAttribute('data-today')
    expect(today).not.toHaveAttribute('aria-current')
    expect(bar().getByRole('link', { name: 'Wed 28' })).toHaveAttribute('aria-current', 'date')
  })

  it('marks today in the month when another day is selected', async () => {
    const { user } = await open('/day/2026-10-28')

    await user.click(bar().getByRole('button', { name: 'Choose a day' }))

    const days = within(screen.getByRole('dialog', { name: 'October 2026' }))
    const today = days.getByRole('button', { name: 'October 26, 2026, today' })
    expect(today).toHaveAttribute('data-today')
    expect(today).not.toHaveAttribute('aria-current')
    expect(days.getByRole('button', { name: 'October 28, 2026' })).toHaveAttribute(
      'aria-current',
      'date',
    )
  })

  it('hides Today and the calendar with the week strip, and keeps their commands', async () => {
    await api.saveSettings(settingsWithLayout(WITHOUT_STRIP))

    const { user, router } = await open('/day/2026-10-28')

    expect(weekStrip()).not.toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Choose a day' })).not.toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Today' })).not.toBeInTheDocument()
    expect(bar().getByRole('button', { name: 'Settings' })).toBeInTheDocument()
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Today{Enter}')
    expect(router.state.location.pathname).toBe('/day/2026-10-26')
    expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
  })

  it('opens the month from the command palette when the week strip is hidden', async () => {
    await api.saveSettings(settingsWithLayout(WITHOUT_STRIP))
    const { user } = await open()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Choose a day{Enter}')

    expect(await screen.findByRole('dialog', { name: 'October 2026' })).toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Choose a day' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(month()).not.toBeInTheDocument()
  })

  it('does not bring back its month after the layout editor', async () => {
    const { user } = await open()
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Choose a day{Enter}')
    expect(await screen.findByRole('dialog', { name: 'October 2026' })).toBeInTheDocument()

    // From the keyboard only: a click elsewhere would close the month anyway.
    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Edit layout{Enter}')
    await screen.findByRole('region', { name: 'Layout' })
    screen.getByRole('button', { name: 'Cancel' }).focus()
    await user.keyboard('{Enter}')
    // In Settings now, from where the planner is reached.
    ;(await screen.findByRole('link', { name: 'Back to planner' })).focus()
    await user.keyboard('{Enter}')
    await screen.findAllByRole('textbox')

    expect(weekStrip()).toBeInTheDocument()
    expect(month()).not.toBeInTheDocument()
  })

  it('gives its place to the editor’s own row while the layout is edited', async () => {
    const { user } = await open()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Edit layout{Enter}')
    await screen.findByRole('region', { name: 'Layout' })

    expect(screen.queryByText('Agendina')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose a day' })).not.toBeInTheDocument()
  })

  it('ignores a key stored for a drawer edge that no longer exists', async () => {
    await api.saveSettings({
      ...DEFAULT_SETTINGS,
      keymap: { 'drawer.toggleTop': ['Mod+KeyJ'], 'focus.nextDay': ['Mod+KeyU'] },
    })
    const { user, router } = await open()

    await user.keyboard('{Meta>}{j}{/Meta}')
    await user.keyboard('{Meta>}{u}{/Meta}')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-10-27')
    })
  })
})
