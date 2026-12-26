import { activeLayout, type Layouts } from '@agendina/core'
import { expect, test } from '@playwright/test'
import { enterAs, savedOnServer } from './helpers.ts'

test('layout: edited on the pages, kept after a reload', async ({ page }, testInfo) => {
  // Its own account per run (retries, --repeat-each): the layout is an account-wide setting.
  await enterAs(
    page,
    `layout-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  // Tuesday 6 April 2027.
  await page.goto('/day/2027-04-06')
  const day = page.getByRole('textbox', { name: 'Tuesday, April 6, 2027' })
  const week = page.getByRole('textbox', { name: /^Week \d+$/ })
  const dayAfter = page.getByRole('region', { name: 'Wednesday, April 7, 2027' })
  const editor = page.getByRole('region', { name: 'Layout' })
  const panel = (name: string) => page.getByRole('group', { name: `${name} panel` })
  /** Open planner is duplicated to be edited; from then on its copy is on show. */
  const editLayout = async (button = 'Edit Custom layout 1') => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: button }).click()
    await expect(editor).toBeVisible()
  }

  await test.step('something written before', async () => {
    await day.click()
    await page.keyboard.type('Call the plumber')
    await savedOnServer(page, 'day/2027-04-06', 'Call the plumber')
  })

  await test.step('while editing, the pages are placeholders and there is nowhere else to go', async () => {
    await editLayout('Duplicate and edit Open planner')

    await expect(day).toBeHidden()
    await expect(page.getByRole('navigation', { name: 'Week' })).toBeHidden()
    await expect(page.getByRole('button', { name: 'Settings' })).toBeHidden()
    await expect(panel('Selected week')).toBeVisible()
    await expect(panel('Selected day')).toBeVisible()
  })

  await test.step('cancelling changes nothing', async () => {
    await panel('Selected week').getByRole('button', { name: 'Delete page' }).click()
    await expect(panel('Selected week')).toBeHidden()
    await page.getByRole('button', { name: 'Cancel' }).click()

    await expect(week).toBeVisible()
    await expect(day).toContainText('Call the plumber')
  })

  await test.step('the week goes away, the next day comes below the day', async () => {
    await editLayout('Duplicate and edit Open planner')
    await panel('Selected day').getByRole('button', { name: 'Add page below' }).click()
    await expect(panel('Day after')).toBeVisible()
    await panel('Selected week').getByRole('button', { name: 'Delete page' }).click()
    await page.getByRole('button', { name: 'Save layout' }).click()

    await expect(editor).toBeHidden()
    await expect(week).toBeHidden()
    await expect(day).toContainText('Call the plumber')
    await expect(dayAfter).toBeVisible()
    const above = await day.boundingBox()
    const below = await dayAfter.boundingBox()
    expect(above?.y).toBeLessThan(below?.y ?? 0)
  })

  await test.step('the next day is dragged above the day', async () => {
    await editLayout()
    const target = await panel('Selected day').boundingBox()
    if (target === null) throw new Error('No day panel')
    // Picked up by an empty corner: the whole page is the handle, not only its name.
    await panel('Day after').hover({ position: { x: 8, y: 8 } })
    await page.mouse.down()
    // In steps, like a hand, to near the top of the day (nearer its top than its sides).
    await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.2, {
      steps: 5,
    })
    // The day after is in the air: its empty place is above the day already.
    await expect(panel('Day after').getByRole('combobox')).toHaveCount(0)
    await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.15, {
      steps: 3,
    })
    await page.mouse.up()
    await expect(panel('Day after').getByRole('combobox')).toHaveCount(1)
    await page.getByRole('button', { name: 'Save layout' }).click()

    await expect(dayAfter).toBeVisible()
    const above = await dayAfter.boundingBox()
    const below = await day.boundingBox()
    expect(above?.y).toBeLessThan(below?.y ?? 0)
  })

  await test.step('it is still so after a reload', async () => {
    await expect
      .poll(async () => {
        const settings = (await (await page.request.get('/api/settings')).json()) as {
          settings: { layouts: Layouts }
        }
        const { main } = activeLayout(settings.settings.layouts, 'desktop').layout
        return main.type === 'panel' ? undefined : main.direction
      })
      .toBe('column')
    await page.reload()

    await expect(day).toContainText('Call the plumber')
    await expect(dayAfter).toBeVisible()
    await expect(week).toBeHidden()
    const above = await dayAfter.boundingBox()
    const below = await day.boundingBox()
    expect(above?.y).toBeLessThan(below?.y ?? 0)
  })

  await test.step('the next day is written in where it is, the selected day stays', async () => {
    await page.getByRole('textbox', { name: 'Wednesday, April 7, 2027' }).click()
    await page.keyboard.type('Pick up the keys')

    await savedOnServer(page, 'day/2027-04-07', 'Pick up the keys')
    await expect(page).toHaveURL(/\/day\/2027-04-06$/)
    await expect(page.getByRole('region', { name: 'Tuesday, April 6, 2027' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  await test.step('the next day makes room for a calendar, to pick a day from', async () => {
    await editLayout()
    await panel('Day after').getByRole('combobox', { name: 'Shows' }).selectOption('Calendar')
    await expect(panel('Calendar')).toBeVisible()
    await page.getByRole('button', { name: 'Save layout' }).click()

    const calendar = page.getByRole('region', { name: 'Calendar' })
    await expect(calendar.getByText('April 2027')).toBeVisible()
    await expect(dayAfter).toBeHidden()
    await calendar.getByRole('button', { name: 'April 9, 2027' }).click()

    await expect(page.getByRole('textbox', { name: 'Friday, April 9, 2027' })).toBeVisible()
    await expect(calendar.getByRole('button', { name: 'April 9, 2027' })).toHaveAttribute(
      'aria-current',
      'date',
    )
  })

  await test.step('the edited Open planner is a layout of its own; both stay', async () => {
    const calendar = page.getByRole('region', { name: 'Calendar' })
    const settings = page.getByRole('dialog', { name: 'Settings' })
    const choose = async (name: string) => {
      await page.getByRole('button', { name: 'Settings' }).click()
      // A corner of the layout's miniature, away from its Edit and Delete buttons.
      await settings
        .locator('label', { has: page.getByRole('radio', { name }) })
        .click({ position: { x: 8, y: 8 } })
      await expect(settings.getByRole('radio', { name })).toBeChecked()
      await settings.getByRole('button', { name: 'Close' }).click()
    }

    await choose('Open planner')
    await expect(page.getByRole('textbox', { name: /^Week \d+$/ })).toBeVisible()
    await expect(calendar).toBeHidden()

    await choose('Custom layout 1')
    await expect(calendar).toBeVisible()
    await expect
      .poll(async () => {
        const saved = (await (await page.request.get('/api/settings')).json()) as {
          settings: { layouts: { active: { desktop: string } } }
        }
        return saved.settings.layouts.active.desktop
      })
      .not.toBe('open-planner')
    await page.reload()
    await expect(calendar).toBeVisible()
  })
})

test('layout: pages in an accordion, the open one kept after a reload', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `accordion-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  // Tuesday 6 April 2027.
  await page.goto('/day/2027-04-06')
  const day = page.getByRole('textbox', { name: 'Tuesday, April 6, 2027' })
  const week = page.getByRole('textbox', { name: /^Week \d+$/ })
  const dayBar = page.getByRole('button', { name: 'Tuesday, April 6, 2027', expanded: false })
  const weekBar = page.getByRole('button', { name: /^Week \d+$/, expanded: false })

  await test.step('the pages become an accordion: one is open, the other is a bar', async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Duplicate and edit Open planner' }).click()
    await expect(page.getByRole('region', { name: 'Layout' })).toBeVisible()
    await page
      .getByRole('combobox', { name: 'Arrange pages' })
      .last()
      .selectOption('One at a time, stacked')
    await page.getByRole('button', { name: 'Save layout' }).click()

    // The first page is open until another bar is clicked.
    await expect(week).toBeVisible()
    await expect(day).toBeHidden()
    await expect(dayBar).toBeVisible()
  })

  await test.step('the day is written in, then the week is opened from its bar', async () => {
    await dayBar.click()
    await expect(day).toBeFocused()
    await page.keyboard.type('Call the plumber')
    await savedOnServer(page, 'day/2027-04-06', 'Call the plumber')

    await weekBar.click()
    await expect(week).toBeVisible()
    await expect(day).toBeHidden()
    // The cursor is in the page that opened.
    await expect(week).toBeFocused()
    await page.keyboard.type('Plan the move')
    await savedOnServer(page, 'week/2027-04-05', /Plan the move/)
  })

  await test.step('after a reload the week is still the open page', async () => {
    await page.reload()

    await expect(week).toBeVisible()
    await expect(week).toContainText('Plan the move')
    await expect(day).toBeHidden()
    await expect(
      page.getByRole('button', { name: 'Tuesday, April 6, 2027', expanded: false }),
    ).toBeVisible()
  })
})

test('layout: the bar of a page in a side-by-side accordion is as tall as the pages', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `accordion-row-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await page.goto('/day/2027-04-06')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Duplicate and edit Open planner' }).click()
  await page
    .getByRole('combobox', { name: 'Arrange pages' })
    .last()
    .selectOption('One at a time, side by side')
  await page.getByRole('button', { name: 'Save layout' }).click()

  const week = page.getByRole('textbox', { name: /^Week \d+$/ })
  const dayBar = page.getByRole('button', { name: 'Tuesday, April 6, 2027', expanded: false })
  await expect(week).toBeVisible()
  const bar = await dayBar.boundingBox()
  const accordion = await page.locator('.accordion').boundingBox()
  expect(bar?.height).toBeCloseTo(accordion?.height ?? 0, 0)
})

test('layout: a drawer slides in, stays open as left, toggles with ⌘\\ and is kept on reload', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `drawer-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  // Tuesday 6 April 2027.
  await page.goto('/day/2027-04-06')
  const day = page.getByRole('textbox', { name: 'Tuesday, April 6, 2027' })
  const dayAfter = page.getByRole('textbox', { name: 'Wednesday, April 7, 2027' })
  const openDrawer = page.getByRole('button', { name: /^Show left drawer: / })
  const closeDrawer = page.getByRole('button', { name: 'Hide left drawer' })

  await test.step('a left drawer is added in the editor, showing the day after', async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Duplicate and edit Open planner' }).click()
    await expect(page.getByRole('region', { name: 'Layout' })).toBeVisible()
    await page.getByRole('button', { name: 'Add a drawer on the left' }).click()
    await expect(page.getByRole('group', { name: 'Left drawer' })).toBeVisible()
    await page.getByRole('button', { name: 'Save layout' }).click()
  })

  await test.step('the drawer starts closed: its page is hidden behind a button', async () => {
    await expect(day).toBeVisible()
    await expect(openDrawer).toHaveAttribute('aria-expanded', 'false')
    await expect(dayAfter).toBeHidden()
  })

  await test.step('opened, the drawer is written in and saved', async () => {
    await openDrawer.click()
    await expect(closeDrawer).toHaveAttribute('aria-expanded', 'true')
    await dayAfter.click()
    await page.keyboard.type('Pick up the parcel')
    await savedOnServer(page, 'day/2027-04-07', 'Pick up the parcel')
  })

  await test.step('clicking into the day page leaves the drawer open', async () => {
    await day.click()
    await expect(closeDrawer).toHaveAttribute('aria-expanded', 'true')
    await expect(dayAfter).toBeVisible()
  })

  await test.step('⌘\\ closes it, and it is still closed after a reload', async () => {
    await page.keyboard.press('ControlOrMeta+Backslash')
    await expect(openDrawer).toHaveAttribute('aria-expanded', 'false')
    await expect(dayAfter).toBeHidden()
    await page.reload()
    await expect(day).toBeVisible()
    await expect(openDrawer).toHaveAttribute('aria-expanded', 'false')
  })

  await test.step('⌘\\ opens it again, with what was written, still open after a reload', async () => {
    await day.click()
    await page.keyboard.press('ControlOrMeta+Backslash')
    await expect(dayAfter).toContainText('Pick up the parcel')
    await page.reload()
    await expect(dayAfter).toContainText('Pick up the parcel')
    await expect(closeDrawer).toHaveAttribute('aria-expanded', 'true')
  })
})

test('the text size button is reached by keyboard from the page being written in', async ({
  page,
  browserName,
}, testInfo) => {
  await enterAs(
    page,
    `aa-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await page.goto('/day/2027-04-06')
  await page.getByRole('textbox', { name: 'Tuesday, April 6, 2027' }).click()

  // Esc lets Tab leave the editor, which otherwise keeps it.
  await page.keyboard.press('Escape')
  // Safari leaves buttons out of the Tab order unless Option is held.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab')

  await expect(page.getByRole('button', { name: /^Aa, text size: / })).toBeFocused()
})
