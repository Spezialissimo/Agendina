import { addDays } from '@agendina/core'
import { expect, test } from '@playwright/test'
import { dayPage, enter, savedOnServer } from './helpers.ts'

// The lost connection is simulated with page.route, which WebKit does not apply to requests that
// pass through the service worker; the worker has its own spec (pwa.spec.ts).
test.use({ serviceWorkers: 'block' })

test('a save without a connection shows the offline status', async ({ page }, testInfo) => {
  // Far from the other journeys' pages, one week later per retry.
  const key = addDays('2026-12-08', 7 * testInfo.retry)
  await enter(page)
  await page.goto(`/day/${key}`)
  const day = dayPage(page, key)
  const status = page.locator('.page', { has: day }).locator('.save-status')
  await day.click()
  await page.keyboard.type('Morning pages')
  await savedOnServer(page, `day/${key}`, 'Morning pages')

  await page.route('**/api/notes/**', (route) =>
    route.request().method() === 'GET' ? route.continue() : route.abort(),
  )
  await page.keyboard.type(' later')

  await expect(status).toHaveAttribute('data-status', 'offline')
  await expect(status).toBeVisible()
})
