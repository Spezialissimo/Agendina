import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { SettingsResponse } from '@agendina/contract'
import { enter, enterAs, revealButtons } from './helpers.ts'

// One browser is enough to check the worker; the others share its build, except where engines
// differ. Chromium routes /api past the worker, so elsewhere the export depends on the navigation
// fallback's denylist, and a save sent as the page closes passes through the worker.
const OFFLINE_START = 'opens without a connection, saying it is offline'
const EXPORT = 'lets the export through to the server'
const SAVE_ON_CLOSE = 'saves a change made just as the page closes'
// Keyed by the title constants the tests use, so a renamed test keeps its engines.
const ENGINES: Record<string, string[]> = {
  // Not Firefox: Playwright's setOffline does not cut the worker's own network there.
  [OFFLINE_START]: ['chromium', 'webkit'],
  [EXPORT]: ['chromium', 'firefox'],
  [SAVE_ON_CLOSE]: ['chromium', 'firefox', 'webkit'],
}
test.beforeEach(({ browserName }, testInfo) => {
  const engines = ENGINES[testInfo.title] ?? ['chromium']
  test.skip(!engines.includes(browserName), `checked in ${engines.join(', ')}`)
})

/** Signs in, then reloads once the service worker is active, so it controls the page. */
async function enterControlled(page: Page, email?: string) {
  if (email === undefined) await enter(page)
  else await enterAs(page, email)
  // Strings, not functions: the e2e project has no DOM types.
  await page.evaluate('navigator.serviceWorker.ready.then(() => undefined)')
  await page.reload()
  await expect
    .poll(() => page.evaluate<boolean>('navigator.serviceWorker.controller !== null'))
    .toBe(true)
}

test('links a manifest an installer accepts', async ({ page }) => {
  await page.goto('/')
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).not.toBeNull()

  const res = await page.request.get(new URL(href ?? '', page.url()).toString())
  expect(res.ok()).toBe(true)
  const manifest = (await res.json()) as {
    name: string
    display: string
    icons: { sizes: string }[]
  }
  expect(manifest.name).toBe('Agendina')
  expect(manifest.display).toBe('standalone')
  const sizes = manifest.icons.map((icon) => icon.sizes)
  expect(sizes).toContain('192x192')
  expect(sizes).toContain('512x512')
})

test(OFFLINE_START, async ({ page, context }) => {
  await enterControlled(page)

  await context.setOffline(true)
  await page.reload()

  await expect(page.getByText("You're offline")).toBeVisible()
  expect(await page.evaluate<boolean>('navigator.serviceWorker.controller !== null')).toBe(true)
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0)

  // Back online, it loads by itself.
  await context.setOffline(false)
  await expect(page.locator('.planner [data-page-kind]').first()).toBeVisible()
})

test('keeps no API response in its caches', async ({ page }) => {
  await enterControlled(page)
  await page.goto('/week/2026-W43')
  await expect(page.locator('.planner [data-page-kind]').first()).toBeVisible()

  expect(
    await page.evaluate<boolean>("caches.match('/api/auth/state').then((r) => r !== undefined)"),
  ).toBe(false)
  const cached = await page.evaluate<string[]>(`(async () => {
    const urls = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) urls.push(request.url)
    }
    return urls
  })()`)
  // The app's own files are there, so the scan below looked at a real cache.
  expect(cached.some((url) => new URL(url).pathname === '/index.html')).toBe(true)
  expect(cached.filter((url) => new URL(url).pathname.startsWith('/api/'))).toEqual([])
})

test(EXPORT, async ({ page }) => {
  await enterControlled(page)

  const res = await page.evaluate<{ status: number; type: string }>(`fetch('/api/export').then(
    (r) => ({ status: r.status, type: r.headers.get('content-type') ?? '' }),
  )`)

  expect(res.status).toBe(200)
  expect(res.type).not.toContain('text/html')

  // A plain navigation to it (an installed app may ignore the link's `download`) is not answered
  // with the app's index.html.
  const downloading = page.waitForEvent('download')
  await page.goto('/api/export').catch(() => undefined) // a download aborts the navigation
  const file = await (await downloading).createReadStream()
  const head: Buffer = await new Promise((resolve, reject) => {
    file.once('data', (chunk) => {
      resolve(Buffer.from(chunk))
    })
    file.once('error', reject)
  })
  expect(head.subarray(0, 2).toString()).toBe('PK')
})

test(SAVE_ON_CLOSE, async ({ page }, testInfo) => {
  // Its own account: the week start is account-wide.
  const run = `${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`
  await enterControlled(page, `pwa-close-${run}@example.com`)

  await revealButtons(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('combobox', { name: 'Weeks start on' }).selectOption('Sunday')
  // Before the save is due: it goes out as the page closes, with keepalive.
  await page.reload()

  await expect
    .poll(async () => {
      const res = await page.request.get('/api/settings')
      return SettingsResponse.parse(await res.json()).settings.weekRule.firstDay
    })
    .toBe(7)
})

test('never reloads an open page on update', async () => {
  const script = await readFile('apps/web/dist/registerSW.js', 'utf8')

  expect(script).toContain('serviceWorker.register')
  expect(script).not.toContain('reload')
})
