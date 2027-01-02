import { render } from '@testing-library/react'
import type { Platform, Screen } from '@agendina/core'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter, type InitialEntry } from 'react-router'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { UI_LOCALE } from '../locale.ts'
import { routes } from '../app/routes.tsx'
import type { TestServer } from './server.ts'

/**
 * Renders the whole app at `path`, talking to the in-process test server. Several paths are a
 * history that ends there, as after a reload.
 */
export function renderApp(
  server: TestServer,
  path: string | InitialEntry[],
  {
    now = new Date('2026-10-26T10:00:00'),
    locale = UI_LOCALE,
    platform = 'mac',
    screen = 'desktop',
  }: { now?: Date; locale?: string; platform?: Platform; screen?: Screen } = {},
) {
  const router = createMemoryRouter(routes, {
    initialEntries: typeof path === 'string' ? [path] : path,
  })
  const user = userEvent.setup()
  const view = render(
    <AppProviders
      // Looked up for each request: a test can hold requests back from here on.
      api={new Api((input, init) => server.fetch(input, init))}
      now={() => now}
      locale={locale}
      platform={platform}
      screen={screen}
      currentPath={() => router.state.location.pathname}
      currentState={() => router.state.location.state as unknown}
      onNavigation={(listener) => router.subscribe(listener)}
    >
      <RouterProvider router={router} />
    </AppProviders>,
  )
  return { ...view, user, router }
}
