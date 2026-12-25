import { DEFAULT_SETTINGS } from '@agendina/contract'
import { DEFAULT_LAYOUTS, OPEN_PLANNER } from '@agendina/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import type { SettingsCategory } from './settingsPath.ts'
import '@fontsource-variable/inter'
import '../styles.css'

/**
 * The real Settings page and stylesheet, as the whole app needs a server that browser mode does
 * not have. What is checked is what can be seen, which jsdom cannot compute.
 */
const api = new Api(() =>
  Promise.resolve(
    Response.json({
      setupRequired: false,
      signupOpen: false,
      user: { id: '1', email: 'me@example.com', role: 'admin' },
    }),
  ),
)

const settings = {
  ...DEFAULT_SETTINGS,
  layouts: {
    ...DEFAULT_LAYOUTS,
    custom: [1, 2, 3].map((n) => ({
      id: `custom-${String(n)}`,
      name: `Layout ${String(n)}`,
      layout: OPEN_PLANNER,
    })),
  },
}

const nothing = () => undefined

async function show(category: SettingsCategory | undefined, screen: 'desktop' | 'phone') {
  await document.fonts.load('500 14px "Inter Variable"')
  await render(
    <AppProviders api={api} now={() => new Date('2026-10-26T12:00:00')} screen={screen}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          {/* As tall as the window, like the app's root. */}
          <div style={{ height: '100vh' }}>
            <div className="planner" data-screen={screen}>
              <SettingsPage
                day="2026-10-26"
                category={category}
                settings={settings}
                onChange={nothing}
                onEditTemplate={nothing}
                onEditLayout={nothing}
                onNewLayout={nothing}
                onSignOut={nothing}
                notices={<p role="alert">Could not sign out.</p>}
              />
            </div>
          </div>
        </MemoryRouter>
      </QueryClientProvider>
    </AppProviders>,
  )
}

/** Scrolls everything that can to its end; returns whether anything did. */
function scrollToTheEnd(): boolean {
  return [...document.querySelectorAll('.settings, .settings *')]
    .map((element) => {
      element.scrollTop = element.scrollHeight
      return element.scrollTop > 0
    })
    .includes(true)
}

describe('the Settings page in a real browser', () => {
  afterEach(async () => {
    await page.viewport(414, 896)
  })

  it.each([
    ['layout', 'desktop', 1280, 800],
    ['layout', 'desktop', 700, 800],
    [undefined, 'phone', 740, 300],
    ['general', 'phone', 740, 300],
  ] as const)(
    'keeps a message in view when %s is scrolled, on the %s at %ix%i',
    async (category, screen, width, height) => {
      await page.viewport(width, height)
      await show(category, screen)

      expect(scrollToTheEnd()).toBe(true)

      const alert = document.querySelector('[role="alert"]')
      const box = alert?.getBoundingClientRect() as DOMRect
      // Not merely within the window: nothing clips or covers it.
      expect(document.elementFromPoint(box.left + 2, box.top + box.height / 2)).toBe(alert)
      expect(box.bottom).toBeLessThanOrEqual(height)
      // And it pushes nothing out of the window.
      const settingsBox = document.querySelector('.settings')?.getBoundingClientRect()
      expect(settingsBox?.bottom).toBeLessThanOrEqual(height)
      expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(height)
    },
  )

  it('shows no ring around the heading it puts the focus on', async () => {
    await page.viewport(1280, 800)
    await show('general', 'desktop')

    const heading = document.querySelector('h2') as HTMLElement
    await expect.poll(() => document.activeElement).toBe(heading)

    expect(getComputedStyle(heading).outlineStyle).toBe('none')
  })
})
