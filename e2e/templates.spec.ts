import { addDays, ISO_WEEK, weekNumber } from '@agendina/core'
import { expect, test, type Page } from '@playwright/test'
import { checkbox, enterAs, savedOnServer } from './helpers.ts'

/** Two weeks from mid-December 2026, two weeks later per retry; each retry has its own account. */
function weeksFor(retry: number) {
  const first = addDays('2026-12-14', 14 * retry)
  const week = (key: string) => {
    const number = String(weekNumber(key, ISO_WEEK).week)
    return { key, name: `Week ${number}`, save: `Save and apply from week ${number}` }
  }
  return {
    email: `templates-${String(retry)}@example.com`,
    before: week(addDays(first, -7)),
    now: week(first),
    next: week(addDays(first, 7)),
  }
}

async function editTemplate(page: Page, kind: 'day' | 'week') {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('link', { name: 'Templates' }).click()
  await page.getByRole('button', { name: kind === 'day' ? 'Day' : 'Week', exact: true }).click()
  await expect(
    page.getByRole('textbox', { name: `${kind === 'day' ? 'Day' : 'Week'} template` }),
  ).toBeVisible()
}

async function backToPlanner(page: Page) {
  const back = page.getByRole('link', { name: 'Back to planner' })
  await back.click()
  // Until Settings is gone, its editor's checkboxes are there beside the page's.
  await expect(back).toHaveCount(0)
}

test('a week template, edited from Settings', async ({ page }, testInfo) => {
  const { email, before, now, next } = weeksFor(testInfo.retry)
  await enterAs(page, email)

  const saved = page.getByRole('status').filter({ hasText: /^Saved$/ })

  await test.step('the first template, in Settings; new weeks start from it', async () => {
    await page.goto(`/day/${now.key}`)
    await editTemplate(page, 'week')
    const settings = page.getByRole('link', { name: 'Back to planner' })
    await page.getByRole('textbox', { name: 'Week template' }).click()
    // Escape closes the slash menu first, then Settings (not tried here).
    await page.keyboard.type('/')
    await expect(page.getByRole('listbox')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toBeHidden()
    await expect(settings).toBeVisible()
    await page.keyboard.press('Backspace')
    await page.keyboard.type('| Exercise | Done |')
    await page.keyboard.press('Enter')
    await page.keyboard.type('|---|---|')
    await page.keyboard.press('Enter')
    await page.keyboard.type('| Squat | [ ] |')
    await page.getByRole('button', { name: now.save }).click()
    await expect(saved).toBeVisible()
    await backToPlanner(page)

    await checkbox(page, 'Squat, Done').click()
    await savedOnServer(page, `week/${now.key}`, '| Exercise | Done |\n|---|---|\n| Squat | [x] |')

    await page.goto(`/day/${next.key}`)
    await checkbox(page, 'Squat, Done').click()
    await savedOnServer(page, `week/${next.key}`, '| Exercise | Done |\n|---|---|\n| Squat | [x] |')

    // Applied from this week on: the empty week before stays empty.
    await page.goto(`/day/${before.key}`)
    await expect(page.getByRole('textbox', { name: before.name })).toBeVisible()
    await expect(checkbox(page, 'Squat, Done')).toHaveCount(0)
  })

  await test.step('a template change reaches this and later pages, keeping the ticks', async () => {
    await page.goto(`/day/${now.key}`)
    const weekPage = page.getByRole('region', { name: now.name })
    await editTemplate(page, 'week')
    const template = page.getByRole('textbox', { name: 'Week template' })
    // With the cursor in it, the table shows as text, not a grid.
    await template.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('| Bench | [ ] |')

    // The calendar of the save button floats over the editor, which keeps its size.
    const editor = page.getByRole('region', { name: 'Week template' })
    const choose = page.getByRole('button', { name: 'Choose the week to apply from' })
    /** The editor's box once it stopped changing: it lays its text out again on blur. */
    const settledBox = async () => {
      let last = await editor.boundingBox()
      await expect
        .poll(
          async () => {
            const box = await editor.boundingBox()
            const same = JSON.stringify(box) === JSON.stringify(last)
            last = box
            return same
          },
          { intervals: [200] },
        )
        .toBe(true)
      return last
    }
    // Measured once the editor has lost focus: its table then shows as a grid, a little taller.
    await choose.focus()
    await expect(checkbox(page, 'Bench, Done')).toBeVisible()
    const closed = await settledBox()
    await choose.click()
    await expect(page.getByRole('dialog', { name: 'Apply from' })).toBeVisible()
    expect(await settledBox()).toEqual(closed)
    await choose.click()
    await expect(page.getByRole('dialog', { name: 'Apply from' })).toBeHidden()

    // The browser's Back button asks before the change is lost.
    const question = page.getByRole('alertdialog', { name: 'Leave without saving?' })
    await page.goBack()
    await expect(question).toBeVisible()
    await page.goBack()
    await question.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page).toHaveURL(`/day/${now.key}/settings/templates/week`)

    // Saved without a mouse: Escape leads out of the table to the save button, Shift+Tab back
    // into it, where the cursor was.
    await template.click()
    await page.keyboard.press('ControlOrMeta+End')
    const save = page.getByRole('button', { name: now.save })
    await page.keyboard.press('Escape')
    await expect(save).toBeFocused()
    // With the ring, also after the text was clicked into.
    await expect(save).toHaveCSS('outline-style', 'solid')
    // Past "Discard", where the browser gives buttons a place in the Tab order.
    await expect(async () => {
      await page.keyboard.press('Shift+Tab')
      await expect(template).toBeFocused({ timeout: 100 })
    }).toPass()
    // The cursor is back in the table, which shows as text again: a moment after the focus.
    await expect(template).toContainText('| Bench |')
    await page.keyboard.type('y')
    await expect(template).toContainText(/\| Bench \|\s*\|y/)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Enter')
    await expect(saved).toBeVisible()
    await expect(save).toBeFocused()
    await backToPlanner(page)

    await expect(weekPage.getByText(/Template saved/)).toBeHidden()
    await expect(checkbox(page, 'Bench, Done')).toBeVisible()
    await expect(checkbox(page, 'Squat, Done')).toBeChecked()
    const updated = '| Exercise | Done |\n|---|---|\n| Squat | [x] |\n| Bench | [ ] |'
    await savedOnServer(page, `week/${now.key}`, updated)
    await savedOnServer(page, `week/${next.key}`, updated)
  })
})
