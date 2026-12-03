import { expect, test, type Locator, type Page } from '@playwright/test'
import { enter } from './helpers.ts'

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

  // `overflow-x: hidden` on the page would hide an overflowing strip rather than fix it.
  const offenders = await page.evaluate<string[]>(`(() => {
    const out = []
    for (const el of document.querySelectorAll('.planner *')) {
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.right > window.innerWidth + 1)
        out.push(el.tagName.toLowerCase() + '.' + String(el.className) + ' right=' + Math.round(box.right))
    }
    return out
  })()`)
  expect(offenders).toEqual([])
})

test('gives buttons room for a finger', async ({ page }) => {
  for (const name of ['Settings', 'Commands']) {
    const box = await page.getByRole('button', { name }).boundingBox()
    expect(box?.height, name).toBeGreaterThanOrEqual(44)
  }
})
