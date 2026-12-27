import { addDays } from '@agendina/core'
import { expect, test, type Locator } from '@playwright/test'
import { dayPage, enterAs, savedOnServer } from './helpers.ts'

test('settings: week start, and downloading every page', async ({ page }, testInfo) => {
  // Its own account per run (retries, --repeat-each): the week start is an account-wide setting.
  const monday = '2027-03-01'
  await enterAs(
    page,
    `settings-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const weekPage = page.getByRole('textbox', { name: /^Week \d+$/ })

  await test.step('a week page written with Monday weeks', async () => {
    await page.goto(`/day/${addDays(monday, 1)}`)
    await weekPage.click()
    await page.keyboard.type('Plans for the week')
    await savedOnServer(page, `week/${monday}`, 'Plans for the week')
  })

  await test.step('weeks start on Sunday, and the page is still there', async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('combobox', { name: 'Week starts on' }).selectOption('Sunday')
    await page.keyboard.press('Escape')

    const days = page.getByRole('navigation', { name: 'Week' }).getByRole('link')
    await expect(days.first()).toHaveAccessibleName(/^Sun /)
    await expect(weekPage).toContainText('Plans for the week')

    await page.reload()
    await expect(days.first()).toHaveAccessibleName(/^Sun /)
    await expect(weekPage).toContainText('Plans for the week')
  })

  await test.step('all pages download as a zip of markdown files', async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Your pages' }).click()
    const downloading = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download all pages' }).click()
    const download = await downloading

    expect(download.suggestedFilename()).toMatch(/^agendina-export-\d{4}-\d{2}-\d{2}\.zip$/)
    const path = await download.path()
    const { readFile } = await import('node:fs/promises')
    // Zip archives list their file names uncompressed.
    expect((await readFile(path)).includes(`weeks/${monday}.md`)).toBe(true)
  })
})

test('settings: the pages are as they were left', async ({ page }, testInfo) => {
  const day = '2027-04-06'
  await enterAs(
    page,
    `settings-pages-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const lines = Array.from({ length: 80 }, (_, i) => `line ${String(i + 1)}`)
  const save = async (content: string, baseRevision: number) => {
    const headers = { origin: new URL(page.url()).origin }
    const data = { content, baseRevision }
    expect((await page.request.put(`/api/notes/day/${day}`, { data, headers })).ok()).toBe(true)
  }
  await save(lines.join('\n'), 0)
  const editor = dayPage(page, day)
  const line = (text: string) => editor.getByText(text, { exact: true })
  // A long page scrolls under its header. In a string: these files are not typed for the DOM.
  const scroller = `document.querySelector('[data-page-key="${day}"] .page-body')`
  const scrollTop = () => page.evaluate<number>(`${scroller}.scrollTop`)
  const settingsButton = page.getByRole('button', { name: 'Settings' })
  const settings = page.getByRole('navigation', { name: 'Settings' })
  const backToPlanner = page.getByRole('link', { name: 'Back to planner' })

  await test.step('scroll position, a smaller window and a change from elsewhere', async () => {
    await page.goto(`/day/${day}`)
    await expect(line('line 1')).toBeVisible()
    await page.evaluate(`${scroller}.scrollTop = 800`)
    await line('line 40').click()
    await page.keyboard.press('End')
    const before = await scrollTop()
    expect(before).toBeGreaterThan(0)

    await settingsButton.click()
    await expect(settings).toBeVisible()
    await expect(editor).toBeHidden()
    const size = page.viewportSize()
    if (size === null) throw new Error('No viewport')
    await page.setViewportSize({ width: size.width - 300, height: size.height - 100 })
    await save([...lines.slice(0, 79), 'line 80 from another tab'].join('\n'), 1)
    // Coming back to the window asks the server what changed, without waiting for the next poll.
    const reloaded = page.waitForResponse((res) => res.url().endsWith(`/api/notes/day/${day}`))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await reloaded
    await page.keyboard.press('Escape')

    await expect(settings).toBeHidden()
    await expect(settingsButton).toBeFocused()
    expect(await scrollTop()).toBe(before)
    await expect(editor).toContainText('line 40')
    await line('line 41').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' clicked')
    await savedOnServer(page, `day/${day}`, /line 41 clicked\n[^]*from another tab$/)
    await page.setViewportSize(size)
  })

  await test.step('the cursor goes back where it was', async () => {
    const before = await scrollTop()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search commands' }).fill('settings')
    await page.keyboard.press('Enter')
    await expect(settings).toBeVisible()
    await backToPlanner.click()

    await expect(editor).toBeFocused()
    expect(await scrollTop()).toBe(before)
    await page.keyboard.type(' again')
    await savedOnServer(page, `day/${day}`, /line 41 clicked again\n/)
  })

  await test.step('the browser’s Back button, from another category too', async () => {
    await editor.click()
    const before = await scrollTop()
    await settingsButton.click()
    await settings.getByRole('link', { name: 'Templates' }).click()
    await expect(page.getByRole('heading', { name: 'Templates' })).toBeVisible()
    await page.goBack()
    await expect(settings).toBeHidden()
    expect(await scrollTop()).toBe(before)
  })

  await test.step('opened by its address, the pages are drawn when it closes', async () => {
    await page.goto(`/day/${day}/settings`)
    await expect(settings).toBeVisible()
    await page.keyboard.press('Escape')

    await expect(line('line 1')).toBeVisible()
    await line('line 2').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' from the address')
    await savedOnServer(page, `day/${day}`, /\nline 2 from the address\n/)
  })
})

test('settings: by keyboard, a layout is applied, and a deletion kept', async ({
  page,
  browserName,
}, testInfo) => {
  await enterAs(
    page,
    `settings-keys-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await page.goto('/day/2027-04-06/settings/layout')
  await page.getByRole('button', { name: 'Duplicate and edit Open planner' }).click()
  await page.getByRole('button', { name: 'Save layout' }).click()
  await page.getByRole('link', { name: 'Back to planner' }).click()
  const settingsButton = page.getByRole('button', { name: 'Settings' })
  await settingsButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'General' })).toBeFocused()
  // Safari leaves links and buttons out of the Tab order unless Option is held.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  const tabTo = async (target: Locator) => {
    await expect(async () => {
      await page.keyboard.press(tab)
      await expect(target).toBeFocused({ timeout: 100 })
    }).toPass({ intervals: [0] })
  }

  await page.getByRole('link', { name: 'Layout' }).focus()
  await page.keyboard.press('Enter')
  await tabTo(page.getByRole('button', { name: 'Apply Open planner', exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.getByText('Applied', { exact: true })).toBeFocused()

  await tabTo(page.getByRole('button', { name: 'Delete Open planner copy' }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Keep' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Delete Open planner copy' })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/day\/2027-04-06$/)
  await expect(settingsButton).toBeFocused()
})
