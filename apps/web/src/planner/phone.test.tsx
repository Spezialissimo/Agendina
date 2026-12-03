import { type Layout } from '@agendina/core'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetUnsavedOpenChildren } from './openChildren.ts'

const MONDAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const WEEK = 'Week 44'

/** A desktop layout with only the week page: nothing like Phone journal. */
const WEEK_ONLY: Layout = {
  main: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
  drawers: {
    left: {
      node: { type: 'panel', id: 'calendar', panel: { type: 'calendar' } },
      size: 0.3,
      closeOnBlur: false,
    },
  },
}

/** Gives a focus change that should not happen the time to happen anyway. */
const rest = () => new Promise((resolve) => setTimeout(resolve, 50))

/** A tap: the press is a touch, which never raises the on-screen keyboard. */
const tap = (element: Element) => {
  fireEvent.pointerDown(element, { pointerType: 'touch', pointerId: 1 })
  fireEvent.pointerUp(element, { pointerType: 'touch', pointerId: 1 })
  fireEvent.click(element, { detail: 1 })
}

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
  const drawerButton = () => screen.getByRole('button', { name: /top drawer$/ })
  const strip = () => within(screen.getByRole('navigation', { name: 'Week' }))

  it('shows the day page, the week as a bar, and the week strip behind a drawer', async () => {
    const { user } = await open()

    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('textbox', { name: WEEK })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()
    expect(drawerButton()).toHaveAttribute('aria-expanded', 'false')

    await user.click(drawerButton())

    expect(await screen.findByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    expect(strip().getAllByRole('link')).toHaveLength(7)
    // Phone journal is a preset: its drawer keeps the size it ships with.
    expect(screen.queryByRole('separator', { name: 'Resize top drawer' })).not.toBeInTheDocument()
  })

  it('opens the week from its bar', async () => {
    await open()

    tap(screen.getByRole('button', { name: WEEK }))

    expect(await screen.findByRole('textbox', { name: WEEK })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: MONDAY })).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the drawer when a day is picked, without focusing the editor', async () => {
    const { router } = await open()
    tap(drawerButton())
    await screen.findByRole('navigation', { name: 'Week' })

    tap(strip().getByRole('link', { name: /^Tue 27/ }))

    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-27')
    await waitFor(() => {
      expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()
    })
    expect(drawerButton()).toHaveAttribute('aria-expanded', 'false')
    await rest()
    expect(document.activeElement?.closest('.cm-content')).toBeNull()
  })

  it('keeps the drawer open while browsing weeks', async () => {
    const { router } = await open()
    tap(drawerButton())
    await screen.findByRole('navigation', { name: 'Week' })

    tap(strip().getByRole('button', { name: 'Next week' }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/day/2026-11-02')
    })
    await rest()
    expect(screen.getByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    expect(drawerButton()).toHaveAttribute('aria-expanded', 'true')
  })

  it('has no layouts in Settings and no Edit layout command', async () => {
    const { user } = await open()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = within(screen.getByRole('dialog', { name: 'Settings' }))
    expect(settings.queryByRole('group', { name: 'Layout' })).not.toBeInTheDocument()
    expect(settings.queryByRole('radiogroup', { name: 'Layouts' })).not.toBeInTheDocument()
    await user.click(settings.getByRole('button', { name: 'Close' }))

    await user.click(screen.getByRole('button', { name: 'Commands' }))
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'edit')
    expect(screen.getByRole('option', { name: /Edit day template/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Edit layout/ })).not.toBeInTheDocument()
  })

  it('shows Phone journal even when the desktop shows a custom layout', async () => {
    await api.saveSettings(settingsWithLayout(WEEK_ONLY))

    await open()

    expect(screen.getByRole('button', { name: WEEK })).toHaveAttribute('aria-expanded', 'false')
    expect(drawerButton()).toHaveAttribute('aria-label', 'Open top drawer')
    expect(screen.queryByRole('button', { name: 'Open left drawer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Calendar' })).not.toBeInTheDocument()
  })
})
