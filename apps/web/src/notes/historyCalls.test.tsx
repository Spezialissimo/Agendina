import { ROOT_NOTE, type LayoutNode } from '@agendina/core'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { routes } from '../app/routes.tsx'
import { rest } from '../test/pointer.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const day: LayoutNode = {
  type: 'panel',
  id: 'day',
  panel: { type: 'note', kind: 'day', offset: 0 },
}
const layouts: Record<string, LayoutNode> = {
  'with a notes browser': {
    type: 'split',
    id: 'all',
    direction: 'row',
    children: [
      { node: day, size: 1 },
      { node: { type: 'panel', id: 'month', panel: { type: 'calendar' } }, size: 1 },
      { node: { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }, size: 1 },
    ],
  },
  'without one': {
    type: 'split',
    id: 'all',
    direction: 'row',
    children: [
      { node: day, size: 1 },
      { node: { type: 'panel', id: 'month', panel: { type: 'calendar' } }, size: 1 },
    ],
  },
}

let server: TestServer
let router: ReturnType<typeof createBrowserRouter>

beforeEach(async () => {
  server = await startTestServer()
  await server.signup()
})

afterEach(async () => {
  vi.restoreAllMocks()
  router.dispose()
  localStorage.clear()
  forgetOpenNotes()
  window.history.replaceState(null, '', '/')
  await server.close()
})

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'

const open = async () => {
  router = createBrowserRouter(routes)
  render(
    <AppProviders
      api={new Api(server.fetch)}
      now={() => new Date('2026-10-26T10:00:00')}
      platform="mac"
      screen="desktop"
      currentPath={() => router.state.location.pathname}
      currentState={() => router.state.location.state as unknown}
      onNavigation={(listener) => router.subscribe(listener)}
    >
      <RouterProvider router={router} />
    </AppProviders>,
  )
  await screen.findByRole('textbox', { name: 'Monday, October 26, 2026' })
  await rest()
}

/** WebKit allows a page 100 of these calls in 10 seconds, and then reloads it. */
describe.each(Object.keys(layouts))('a change of day in a layout %s', (name) => {
  it.each([
    ['an arrow', () => userEvent.click(screen.getByRole('button', { name: 'Next week' })), '11-02'],
    ['a shortcut', () => userEvent.keyboard('{Meta>}{Shift>}[Period]{/Shift}{/Meta}'), '10-27'],
    [
      'the week strip',
      () => userEvent.click(screen.getByRole('link', { name: /^Tue 27/ })),
      '10-27',
    ],
    [
      'the calendar',
      () => userEvent.click(screen.getByRole('button', { name: /October 28/ })),
      '10-28',
    ],
  ])('by %s takes one call to the history', async (_, change, to) => {
    await new Api(server.fetch).saveSettings(settingsWithLayout(layouts[name] ?? day))
    window.history.replaceState(null, '', '/day/2026-10-26')
    await open()
    const pushed = vi.spyOn(window.history, 'pushState')
    const replaced = vi.spyOn(window.history, 'replaceState')

    await change()
    await rest()

    expect(window.location.pathname).not.toBe('/day/2026-10-26')
    expect(window.location.pathname).toContain(to)
    expect({ pushed: pushed.mock.calls.length, replaced: replaced.mock.calls.length }).toEqual({
      pushed: 1,
      replaced: 0,
    })
  })
})

describe('with a note open in the browser', () => {
  beforeEach(async () => {
    const api = new Api(server.fetch)
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    const settings = settingsWithLayout(layouts['with a notes browser'] ?? day)
    await api.saveSettings(settings)
    localStorage.setItem(
      'agendina.notes',
      JSON.stringify({ [settings.layouts.active.desktop]: PLAN }),
    )
    window.history.replaceState(null, '', '/day/2026-10-26')
  })

  it('the entry it opens on learns where the note is without another entry', async () => {
    const entries = window.history.length
    const pushed = vi.spyOn(window.history, 'pushState')
    const replaced = vi.spyOn(window.history, 'replaceState')

    await open()
    await screen.findByRole('textbox', { name: 'Plan' })
    await rest()

    expect(router.state.location.state).toMatchObject({
      openNotes: { browser: PLAN, above: [APPS, ROOT_NOTE] },
    })
    expect(window.history.length).toBe(entries)
    expect(pushed).not.toHaveBeenCalled()
    // The router's own first one, the notes that are open, and where they are.
    expect(replaced.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('a change of day still takes one call', async () => {
    await open()
    await screen.findByRole('textbox', { name: 'Plan' })
    await rest()
    const pushed = vi.spyOn(window.history, 'pushState')
    const replaced = vi.spyOn(window.history, 'replaceState')

    await userEvent.click(screen.getByRole('button', { name: 'Next week' }))
    await screen.findByRole('textbox', { name: 'Monday, November 2, 2026' })
    await rest()

    expect({ pushed: pushed.mock.calls.length, replaced: replaced.mock.calls.length }).toEqual({
      pushed: 1,
      replaced: 0,
    })
  })
})
