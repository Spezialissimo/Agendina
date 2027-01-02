import { addDays } from '@agendina/core'
import { expect, test } from '@playwright/test'
import { dayPage, enter, savedOnServer } from './helpers.ts'

test('focus follows navigation', async ({ page }, testInfo) => {
  // ISO week 2 of 2027 (11–17 January), away from the other journeys; one week later per retry.
  const monday = addDays('2027-01-11', 7 * testInfo.retry)
  const thursday = addDays(monday, 3)
  const friday = addDays(monday, 4)
  const weekName = `Week ${String(2 + testInfo.retry)}`
  const nextWeekName = `Week ${String(3 + testInfo.retry)}`
  await enter(page)
  await page.goto(`/day/${thursday}`)

  await test.step('a day shortcut carries on typing in the next day', async () => {
    await dayPage(page, thursday).click()
    await page.keyboard.type('Call')
    await page.keyboard.press('ControlOrMeta+Shift+Period')
    await expect(dayPage(page, friday)).toBeFocused()
    await page.keyboard.type('Friday')
    await savedOnServer(page, `day/${friday}`, 'Friday')
  })

  await test.step('and back, the text continues where you left off', async () => {
    await page.keyboard.press('ControlOrMeta+Shift+Comma')
    await expect(dayPage(page, thursday)).toBeFocused()
    await page.keyboard.type(' mum')
    await savedOnServer(page, `day/${thursday}`, 'Call mum')
  })

  await test.step('a week shortcut keeps you in the week page', async () => {
    const week = page.getByRole('textbox', { name: weekName })
    await week.click()
    await page.keyboard.type('Plan')
    await page.keyboard.press('ControlOrMeta+Alt+Shift+Period')
    await expect(page.getByRole('textbox', { name: nextWeekName })).toBeFocused()
    await page.keyboard.press('ControlOrMeta+Alt+Shift+Comma')
    await expect(week).toBeFocused()
    await page.keyboard.type(' ahead')
    await savedOnServer(page, `week/${monday}`, 'Plan ahead')
  })

  await test.step('⌃⇧L and ⌃⇧H move the cursor between the pages side by side', async () => {
    await page.keyboard.press('Control+Shift+KeyL')
    await expect(dayPage(page, thursday)).toBeFocused()
    await page.keyboard.type('!')
    await savedOnServer(page, `day/${thursday}`, 'Call mum!')
    await page.keyboard.press('Control+Shift+KeyH')
    await expect(page.getByRole('textbox', { name: weekName })).toBeFocused()
    await page.keyboard.type('.')
    await savedOnServer(page, `week/${monday}`, 'Plan ahead.')
  })

  await test.step('right after typing, a day clicked in the week strip continues where you left off', async () => {
    const strip = page.getByRole('navigation', { name: 'Week' })
    await strip
      .getByRole('link', { name: new RegExp(`^Fri ${String(Number(friday.slice(8)))}`) })
      .click()
    await expect(dayPage(page, friday)).toBeFocused()
    await page.keyboard.type('!')
    await savedOnServer(page, `day/${friday}`, 'Friday!')
  })
})

test('the palette scrolls to the command the arrows reach', async ({ page }) => {
  // Too low for the whole list.
  await page.setViewportSize({ width: 1000, height: 500 })
  await enter(page)
  await page.keyboard.press('ControlOrMeta+KeyK')
  const options = page.getByRole('dialog', { name: 'Commands' }).getByRole('option')
  await expect(options.first()).toBeInViewport()
  const count = await options.count()
  const marked = page.locator('[role="option"][aria-selected="true"]')
  // Each command's id ends with its place in the list.
  const selected = async () => Number((await marked.getAttribute('id'))?.split('-').pop())
  // The pointer is left resting on the list: moved, it selects what it is on.
  await page.mouse.move(500, 250)
  await page.mouse.move(500, 252)
  await expect.poll(selected).toBeGreaterThan(0)
  const start = await selected()

  // Down through every command and round again: each in turn, whatever scrolls under the pointer.
  for (let step = 1; step <= count; step++) {
    await page.keyboard.press('ArrowDown')
    const reached = options.nth((start + step) % count)
    await expect(reached).toBeInViewport({ ratio: 0.99 })
    // Time for the engine to say the list moved under the pointer.
    await page.waitForTimeout(50)
    expect(await reached.getAttribute('aria-selected')).toBe('true')
  }
})

test('the cursor is back in the text after the palette, also when it is closed by a press', async ({
  page,
}) => {
  await enter(page)
  await page.goto('/day/2027-05-11')
  const day = dayPage(page, '2027-05-11')
  await day.click()
  const palette = page.getByRole('dialog', { name: 'Commands' })

  await page.keyboard.press('ControlOrMeta+k')
  await expect(palette).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette).toBeHidden()
  await expect(day).toBeFocused()

  await page.keyboard.press('ControlOrMeta+k')
  await expect(palette).toBeVisible()
  // On the desk, between the bar and the pages.
  await page.mouse.click(3, 200)
  await expect(palette).toBeHidden()
  await expect(day).toBeFocused()
})
