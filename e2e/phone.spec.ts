import { expect, test, type Locator, type Page } from '@playwright/test'
import { addDays } from '@agendina/core'
import { checkbox, dayPage, enter, localToday, savedOnServer } from './helpers.ts'

async function expectFillsScreen(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible()
  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(Math.abs(box?.x ?? 1)).toBeLessThanOrEqual(1)
  expect(Math.abs(box?.y ?? 1)).toBeLessThanOrEqual(1)
  expect(Math.abs((box?.width ?? 0) - (viewport?.width ?? 0))).toBeLessThanOrEqual(1)
  expect(Math.abs((box?.height ?? 0) - (viewport?.height ?? 0))).toBeLessThanOrEqual(1)
}

// `overflow-x: hidden` on the page would hide an overflowing strip rather than fix it.
function offendersWiderThanScreen(page: Page) {
  return page.evaluate<string[]>(`(() => {
    const out = []
    for (const el of document.querySelectorAll('.planner *')) {
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.right > window.innerWidth + 1)
        out.push(el.tagName.toLowerCase() + '.' + String(el.className) + ' right=' + Math.round(box.right))
    }
    return out
  })()`)
}

test.beforeEach(async ({ page }) => {
  await enter(page)
})

test('is the phone view', async ({ page }) => {
  await expect(page.locator('.planner')).toHaveAttribute('data-screen', 'phone')
})

test('opens Settings over the whole screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expectFillsScreen(page, page.getByRole('dialog', { name: 'Settings' }))
})

test('opens the template editor over the whole screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Edit day template' }).click()
  await expectFillsScreen(page, page.getByRole('dialog', { name: 'Day template' }))
})

test('opens the command palette from its button', async ({ page }) => {
  await page.getByRole('button', { name: 'Commands' }).click()
  const palette = page.getByRole('dialog', { name: 'Commands' })
  await expectFillsScreen(page, palette)

  const close = palette.getByRole('button', { name: 'Close' })
  expect((await close.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await close.tap()
  await expect(palette).toBeHidden()
})

test('does not scroll sideways, and nothing is wider than the screen', async ({ page }) => {
  const scrollWidth = await page.evaluate<number>('document.scrollingElement.scrollWidth')
  const innerWidth = page.viewportSize()?.width ?? 0
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)

  expect(await offendersWiderThanScreen(page)).toEqual([])
})

test('does not put the open week strip past the screen edge, upright and sideways', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Open top drawer' }).click()
  await expect(page.getByRole('navigation', { name: 'Week' })).toBeVisible()
  expect(await offendersWiderThanScreen(page)).toEqual([])

  const size = page.viewportSize()
  expect(size).not.toBeNull()
  await page.setViewportSize({ width: size?.height ?? 0, height: size?.width ?? 0 })
  await expect(page.getByRole('navigation', { name: 'Week' })).toBeVisible()
  expect(await offendersWiderThanScreen(page)).toEqual([])
})

test('gives buttons room for a finger', async ({ page }) => {
  for (const name of ['Settings', 'Commands']) {
    const box = await page.getByRole('button', { name }).boundingBox()
    expect(box?.height, name).toBeGreaterThanOrEqual(44)
  }
})

test('writes in the day, ticks the week, and changes day from the strip', async ({ page }) => {
  const today = localToday()
  const tomorrow = addDays(today, 1)
  const editor = dayPage(page, today)
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('Phone note')
  await savedOnServer(page, `day/${today}`, /Phone note/)

  // While typing, focus mode hides the buttons and the first tap only brings them back (it is
  // swallowed); a tap on the page header does that without pressing anything.
  await page.locator('.page-header').first().tap()
  await page.getByRole('button', { name: /^Week \d/ }).tap()
  const weekPage = page.locator('[data-page-kind="week"]')
  const week = weekPage.getByRole('textbox')
  await expect(week).toBeVisible()
  const weekKey = await weekPage.getAttribute('data-page-key')
  await week.click()
  await page.keyboard.type('- [ ] Phone task')
  await savedOnServer(page, `week/${weekKey}`, /- \[ \] Phone task/)
  await checkbox(page, 'Phone task').tap()
  await savedOnServer(page, `week/${weekKey}`, /- \[x\] Phone task/)

  await page.getByRole('button', { name: 'Open top drawer' }).tap()
  const strip = page.getByRole('navigation', { name: 'Week' })
  await expect(strip).toBeVisible()
  // On the last day of the week, tomorrow is on the next page of the strip; the arrows keep it open.
  const day = strip.locator(`a[href="/day/${tomorrow}"]`)
  if ((await day.count()) === 0) {
    await page.getByRole('button', { name: 'Next week' }).tap()
    await expect(strip).toBeVisible()
  }
  await day.tap()

  await expect(strip).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/day/${tomorrow}$`))
  await expect(dayPage(page, tomorrow)).toBeVisible()
  // Not focused means the phone's keyboard stays down. Two frames let a focus that is on its way
  // land first, so the check cannot pass before it could fail.
  await page.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  )
  expect(
    await page.evaluate<boolean>("document.activeElement?.closest('.cm-editor') != null"),
  ).toBe(false)
})

test('shows the whole week strip in the open drawer, upright and sideways', async ({ page }) => {
  await page.getByRole('button', { name: 'Open top drawer' }).click()
  const strip = page.getByRole('navigation', { name: 'Week' })
  await expect(strip).toBeVisible()

  async function expectDaysInsideDrawer() {
    await expect(page.locator('.planner')).toHaveAttribute('data-screen', 'phone')
    const drawer = await page.locator('.drawer[data-drawer="top"]').boundingBox()
    expect(drawer).not.toBeNull()
    const days = strip.locator('.week-day')
    await expect(days).toHaveCount(7)
    for (const day of await days.all()) {
      const box = await day.boundingBox()
      expect(box).not.toBeNull()
      expect(box?.x ?? 0).toBeGreaterThanOrEqual((drawer?.x ?? 0) - 1)
      expect(box?.y ?? 0).toBeGreaterThanOrEqual((drawer?.y ?? 0) - 1)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        (drawer?.x ?? 0) + (drawer?.width ?? 0) + 1,
      )
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
        (drawer?.y ?? 0) + (drawer?.height ?? 0) + 1,
      )
    }
  }

  await expectDaysInsideDrawer()
  const size = page.viewportSize()
  expect(size).not.toBeNull()
  await page.setViewportSize({ width: size?.height ?? 0, height: size?.width ?? 0 })
  await expect(strip).toBeVisible()
  await expectDaysInsideDrawer()
})
