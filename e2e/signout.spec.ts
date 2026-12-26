import { addDays } from '@agendina/core'
import { expect, test } from '@playwright/test'
import { dayPage, enterAs } from './helpers.ts'

const PASSWORD = 'correct horse battery staple'

test('what was typed just before signing out stays with its account', async ({
  page,
  request,
}, testInfo) => {
  const key = addDays('2027-01-12', 7 * testInfo.retry)
  const account = (name: string) => `${name}-${String(testInfo.retry)}@example.com`
  await enterAs(page, account('signs-out'))
  const origin = new URL(page.url()).origin
  const next = { email: account('signs-in-next'), password: PASSWORD }
  const signup = await request.post('/api/auth/signup', { data: next, headers: { origin } })
  expect(signup.ok()).toBe(true)
  await page.goto(`/day/${key}`)
  await dayPage(page, key).click()

  await page.keyboard.type('Only mine')
  // At once, before the page is saved by itself.
  await page.keyboard.press('ControlOrMeta+KeyK')
  await page.keyboard.type('sign out')
  await page.keyboard.press('Enter')
  await page.getByLabel('Email').fill(next.email)
  await page.getByLabel('Password').fill(next.password)
  await page.getByRole('button', { name: 'Sign in' }).click()

  await expect(dayPage(page, key)).toBeVisible()
  // Longer than the first retries of a save.
  await page.waitForTimeout(5000)
  await expect(dayPage(page, key)).not.toContainText('Only mine')
  expect((await page.request.get(`/api/notes/day/${key}`)).status()).toBe(404)
  const mine = { email: account('signs-out'), password: PASSWORD }
  await request.post('/api/auth/login', { data: mine, headers: { origin } })
  const stored = await request.get(`/api/notes/day/${key}`)
  expect(await stored.json()).toMatchObject({ note: { content: 'Only mine' } })
})
