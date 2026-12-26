import type { Layout, Layouts } from '@agendina/core'
import { expect, test, type Page } from '@playwright/test'
import { enterAs, savedOnServer } from './helpers.ts'

/** The day beside the notes browser. */
const WITH_NOTES: Layout = {
  weekStrip: true,
  main: {
    type: 'split',
    id: 'both',
    direction: 'row',
    children: [
      {
        node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
        size: 0.5,
      },
      { node: { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }, size: 0.5 },
    ],
  },
  drawers: {},
}

async function useLayout(page: Page, layout: Layout) {
  const { settings } = (await (await page.request.get('/api/settings')).json()) as {
    settings: { layouts: Layouts }
  }
  const { layouts } = settings
  const res = await page.request.put('/api/settings', {
    headers: { origin: new URL(page.url()).origin },
    data: {
      ...settings,
      layouts: {
        ...layouts,
        custom: [{ id: 'mine', name: 'Mine', layout }],
        active: { ...layouts.active, desktop: 'mine' },
      },
    },
  })
  expect(res.ok()).toBe(true)
}

test('notes: made and written in the browser, and gone through with Back, also after a reload', async ({
  page,
}, testInfo) => {
  // Its own account per run (retries, --repeat-each): the layout is an account-wide setting.
  await enterAs(
    page,
    `notes-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await useLayout(page, WITH_NOTES)
  await page.goto('/day/2027-04-06')
  const browser = page.locator('[data-page-kind="note"]')
  const title = browser.getByRole('textbox', { name: 'Title', exact: true })
  const standsOn = (name: string) =>
    expect(page.getByRole('region', { name, exact: true })).toHaveAttribute(
      'data-page-kind',
      'note',
    )
  const keyShown = async () => (await browser.getAttribute('data-page-key')) ?? ''

  await test.step('two notes, one in the other', async () => {
    await standsOn('Notes')
    await browser.getByRole('button', { name: 'New note here' }).click()
    await expect(title).toBeFocused()
    await page.keyboard.type('Garden')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Plant the beans')
    await savedOnServer(page, `note/${await keyShown()}`, 'Plant the beans')

    await browser.getByRole('button', { name: 'New note here' }).click()
    await expect(title).toHaveValue('')
    await page.keyboard.type('Beans')
    await page.keyboard.press('Enter')
    await page.keyboard.type('In May')
    await savedOnServer(page, `note/${await keyShown()}`, 'In May')
  })

  await test.step('another day leaves the browser alone', async () => {
    await page.goto('/day/2027-04-06')
    await standsOn('Beans')
    await page.getByRole('navigation', { name: 'Week' }).getByText('Wed').click()
    await expect(page).toHaveURL(/2027-04-07/)
    await standsOn('Beans')
    await browser.getByRole('button', { name: 'Garden' }).click()
    await standsOn('Garden')
    await expect(browser.getByRole('button', { name: /^Beans/ })).toBeVisible()
  })

  await test.step('Back and Forward, also after a reload', async () => {
    await page.reload()
    await standsOn('Garden')
    await page.goBack()
    await standsOn('Beans')
    await expect(page).toHaveURL(/2027-04-07/)
    await page.goBack()
    await expect(page).toHaveURL(/2027-04-06/)
    await standsOn('Beans')
    await page.goForward()
    await page.goForward()
    await standsOn('Garden')
    await page.evaluate(() => {
      history.go(-2)
    })
    await expect(page).toHaveURL(/2027-04-06/)
    await standsOn('Beans')
  })
})
