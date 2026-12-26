import { activeLayout, type Layout, type LayoutNode, type Layouts } from '@agendina/core'
import { expect, test, type Page } from '@playwright/test'
import { enterAs } from './helpers.ts'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})
const calendar: LayoutNode = { type: 'panel', id: 'cal', panel: { type: 'calendar' } }
const split = (
  id: string,
  direction: 'row' | 'column',
  sizes: number[],
  ...nodes: LayoutNode[]
): LayoutNode => ({
  type: 'split',
  id,
  direction,
  children: nodes.map((node, i) => ({ size: sizes[i] ?? 0, node })),
})

/** One day beside an accordion of two, and a drawer with the calendar over the week. */
const DRAWER: Layout = {
  weekStrip: true,
  main: split('pages', 'row', [0.56, 0.44], note('day', 'day', 0), {
    type: 'accordion',
    id: 'others',
    direction: 'column',
    children: [
      { size: 0.5, node: note('next', 'day', 1) },
      { size: 0.5, node: note('before', 'day', -1) },
    ],
  }),
  drawers: {
    left: {
      node: split('left', 'column', [0.4, 0.6], calendar, note('week', 'week', 0)),
      size: 0.26,
      closeOnBlur: false,
    },
  },
}

/** The same, with the page of the longer name closed. */
const CLOSED_WEDNESDAY: Layout = {
  ...DRAWER,
  main: split('pages', 'row', [0.56, 0.44], note('day', 'day', 0), {
    type: 'accordion',
    id: 'others',
    direction: 'column',
    children: [
      { size: 0.5, node: note('before', 'day', -1) },
      { size: 0.5, node: note('next', 'day', 1) },
    ],
  }),
}

/** Two columns of two pages: none of them is large. */
const FOUR: Layout = {
  weekStrip: true,
  main: split(
    'pages',
    'row',
    [0.5, 0.5],
    split('a', 'column', [0.5, 0.5], note('week', 'week', 0), note('next', 'day', 1)),
    split('b', 'column', [0.5, 0.5], note('day', 'day', 0), note('before', 'day', -1)),
  ),
  drawers: {},
}

/** Its own account, with `layout` in use, on the layout editor. */
async function edit(page: Page, layout: Layout, account: string) {
  await enterAs(page, `${account}@example.com`)
  const saved = (await (await page.request.get('/api/settings')).json()) as {
    settings: { layouts: Layouts }
  }
  const { layouts } = saved.settings
  if (activeLayout(layouts, 'desktop').id !== 'mine') {
    const res = await page.request.put('/api/settings', {
      headers: { origin: new URL(page.url()).origin },
      data: {
        ...saved.settings,
        layouts: {
          ...layouts,
          custom: [{ id: 'mine', name: 'Mine', layout }],
          active: { ...layouts.active, desktop: 'mine' },
        },
      },
    })
    expect(res.ok()).toBe(true)
  }
  await page.goto('/day/2027-04-06/settings/layout')
  await page.getByRole('button', { name: 'Edit Mine', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Layout', exact: true })).toBeVisible()
}

/**
 * Selects each page and says which of its controls a click in their middle does not reach, once
 * the pages and the pop-up have come to rest.
 */
async function covered(page: Page): Promise<string[]> {
  const found: string[] = []
  const frames = await page.locator('[data-focus="frame"]').count()
  for (let i = 0; i < frames; i++) {
    const frame = page.locator('[data-focus="frame"]').nth(i)
    await frame.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-arrange')).toBeVisible()
    let missed: string[] = []
    await expect(async () => {
      missed = await page.evaluate<string[]>(`(() => {
        const selected = document.querySelector('.editor-page[data-selected]')
        const name = selected.getAttribute('aria-label')
        return [...selected.querySelectorAll('.editor-toolbar > *, .editor-add, .editor-arrange button')]
          .filter((control) => {
            const box = control.getBoundingClientRect()
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            return !control.contains(hit)
          })
          .map((control) => name + ': ' + (control.getAttribute('aria-label') ?? control.textContent))
      })()`)
      expect(missed).toEqual([])
    })
      .toPass({ timeout: 1500 })
      .catch(() => {
        found.push(...missed)
      })
    // The pop-up first, then the selection.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
  }
  return found
}

for (const [where, viewport, hasTouch, layout] of [
  ['a 1024x768 window', { width: 1024, height: 768 }, false, DRAWER],
  ['a touch tablet', { width: 1180, height: 820 }, true, DRAWER],
  ['a small window of small pages', { width: 700, height: 600 }, false, FOUR],
] as const) {
  test.describe(`in ${where}`, () => {
    test.use({ viewport, hasTouch })

    test('the arrangement pop-up leaves the page’s controls within reach', async ({
      page,
    }, testInfo) => {
      await edit(
        page,
        layout,
        `controls-${String(viewport.width)}-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`,
      )

      expect(await covered(page)).toEqual([])
    })
  })
}

test.describe('in a narrow window', () => {
  test.use({ viewport: { width: 700, height: 900 } })

  test('a closed bar’s label keeps off its title', async ({ page }, testInfo) => {
    await edit(
      page,
      CLOSED_WEDNESDAY,
      `bar-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`,
    )

    const overlap = await page.evaluate<number>(`(() => {
      const bar = document.querySelector('.editor-bar')
      // The words themselves, which may stick out of their boxes.
      const words = (selector) => {
        const element = bar.querySelector(selector)
        if (element === null || element.getClientRects().length === 0) return undefined
        const range = document.createRange()
        range.selectNodeContents(element)
        const box = range.getBoundingClientRect()
        const clip = element.getBoundingClientRect()
        const clipped = getComputedStyle(element).overflow === 'hidden'
        return clipped ? { left: clip.left, right: Math.min(clip.right, box.right) } : box
      }
      const title = words('.accordion-bar-title')
      const label = words('.editor-bar-label')
      return label === undefined ? 0 : Math.max(0, title.right - label.left)
    })()`)
    expect(overlap).toBe(0)
  })
})

test('opened by keyboard, the editor’s focus ring is inside the window', async ({
  page,
  browserName,
}, testInfo) => {
  await edit(page, DRAWER, `ring-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Edit Mine', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Layout', exact: true })).toBeFocused()

  const ring = await page.evaluate<{ style: string; outside: number }>(`(() => {
    const editor = document.querySelector('.layout-editor')
    const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(editor)
    const reach = parseFloat(outlineWidth) + parseFloat(outlineOffset)
    const box = editor.getBoundingClientRect()
    return {
      style: outlineStyle,
      outside: Math.max(reach - box.left, reach - box.top, box.right + reach - innerWidth),
    }
  })()`)
  // Firefox draws no ring for focus the app puts somewhere itself, here as on its headings.
  expect(ring.style).toBe(browserName === 'firefox' ? 'none' : 'solid')
  if (ring.style === 'solid') expect(ring.outside).toBeLessThanOrEqual(0)
})

// A service worker's requests go past `page.route`.
test.use({ serviceWorkers: 'block' })

test('the focus stays on Save while saving, and after the save failed', async ({
  page,
}, testInfo) => {
  await edit(page, DRAWER, `focus-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`)
  let fail: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    fail = resolve
  })
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    await held
    await route.abort()
  })
  await page.getByRole('switch', { name: 'Week strip' }).click()
  const save = page.getByRole('button', { name: 'Save layout' })

  await save.focus()
  await page.keyboard.press('Enter')
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(save).toBeFocused()
  fail()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(save).toBeFocused()
})
