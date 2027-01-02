import { expect, test, type Locator, type Page } from '@playwright/test'
import { addDays } from '@agendina/core'
import { NoteResponse } from '@agendina/contract'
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

/** Settings, on the screen of the templates. */
async function openTemplateSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).tap()
  await page.getByRole('link', { name: 'Templates' }).tap()
}

const switchTemplate = (page: Page, kind: 'day' | 'week') =>
  page.getByRole('button', { name: kind === 'day' ? 'Day' : 'Week', exact: true }).tap()

test('shows Settings as a list of categories, each on a screen of its own', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).tap()
  const list = page.getByRole('navigation', { name: 'Settings' })
  await expect(list.getByRole('link', { name: 'General' })).toBeVisible()
  await expect(list.getByRole('link', { name: 'Layout' })).toHaveCount(0)

  const targets = [
    page.getByRole('link', { name: 'Planner' }),
    page.getByRole('link', { name: 'General' }),
    page.getByRole('button', { name: 'Sign out' }),
  ]
  for (const target of targets)
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  expect(await offendersWiderThanScreen(page)).toEqual([])

  await list.getByRole('link', { name: 'General' }).tap()
  await expect(list).toBeHidden()
  for (const name of ['Week starts on', 'Week 1 is']) {
    const box = await page.getByRole('combobox', { name }).boundingBox()
    expect(box?.height, name).toBeGreaterThanOrEqual(44)
  }
  expect(await offendersWiderThanScreen(page)).toEqual([])
  await page.getByRole('link', { name: 'Settings' }).tap()
  await page.getByRole('link', { name: 'Planner' }).tap()
  await expect(page.getByRole('navigation', { name: 'Week' })).toBeVisible()
})

/** The save button, its arrow and the switch: on the screen, and big enough for a finger. */
async function expectTemplateControls(page: Page) {
  const height = page.viewportSize()?.height ?? 0
  for (const target of [
    page.getByRole('button', { name: /^Save and apply from/ }),
    page.getByRole('button', { name: /to apply from$/ }),
    page.getByRole('button', { name: 'Day', exact: true }),
    page.getByRole('button', { name: 'Week', exact: true }),
  ]) {
    const box = await target.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    expect((box?.y ?? height) + (box?.height ?? 0)).toBeLessThanOrEqual(height)
  }
  expect(await offendersWiderThanScreen(page)).toEqual([])
}

test('keeps the save button of a template on the screen, also on a small one', async ({ page }) => {
  await openTemplateSettings(page)
  await expect(page.getByRole('textbox', { name: 'Day template' })).toBeVisible()
  await expectTemplateControls(page)

  // The narrowest phone, and one with its on-screen keyboard open.
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 393, height: 450 },
  ]) {
    await page.setViewportSize(viewport)
    await expectTemplateControls(page)
  }
})

for (const kind of ['day', 'week'] as const) {
  // An empty template gives the shortest editor, so the least room above the save button.
  test(`keeps the ${kind} template's apply-from calendar on the screen`, async ({ page }) => {
    await openTemplateSettings(page)
    await switchTemplate(page, kind)
    await page.getByRole('button', { name: `Choose the ${kind} to apply from` }).tap()

    const calendar = page.getByRole('dialog', { name: 'Apply from' })
    const previous = calendar.getByRole('button', { name: 'Previous month' })
    await expect(previous).toBeVisible()
    const box = await previous.boundingBox()
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0)
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0)
  })
}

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

test('does not put the week strip past the screen edge, upright and sideways', async ({ page }) => {
  await expect(page.getByRole('navigation', { name: 'Week' })).toBeVisible()
  expect(await offendersWiderThanScreen(page)).toEqual([])

  const size = page.viewportSize()
  expect(size).not.toBeNull()
  await page.setViewportSize({ width: size?.height ?? 0, height: size?.width ?? 0 })
  await expect(page.getByRole('navigation', { name: 'Week' })).toBeVisible()
  expect(await offendersWiderThanScreen(page)).toEqual([])
})

test('gives buttons room for a finger', async ({ page }) => {
  for (const name of ['Settings', 'Commands', 'Today', 'Choose a day']) {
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

  const strip = page.getByRole('navigation', { name: 'Week' })
  await expect(strip).toBeVisible()
  // On the last day of the week, tomorrow is in the next week of the strip.
  const day = strip.locator(`a[href="/day/${tomorrow}"]`)
  if ((await day.count()) === 0) {
    await page.getByRole('button', { name: 'Next week' }).tap()
  }
  await day.tap()

  await expect(strip).toBeVisible()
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

test('shows the whole week strip without a tap, upright and sideways', async ({ page }) => {
  const strip = page.getByRole('navigation', { name: 'Week' })

  async function expectDaysOnScreen() {
    await expect(page.locator('.planner')).toHaveAttribute('data-screen', 'phone')
    await expect(strip).toBeVisible()
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    const days = strip.locator('.week-day')
    await expect(days).toHaveCount(7)
    const tops = new Set<number>()
    for (const day of await days.all()) {
      const box = await day.boundingBox()
      expect(box).not.toBeNull()
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect(box?.y ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((viewport?.width ?? 0) + 1)
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0)
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
      tops.add(Math.round(box?.y ?? 0))
    }
    // One row.
    expect(tops.size).toBe(1)
  }

  await expectDaysOnScreen()
  const size = page.viewportSize()
  expect(size).not.toBeNull()
  await page.setViewportSize({ width: size?.height ?? 0, height: size?.width ?? 0 })
  await expectDaysOnScreen()
  // The narrowest phone in common use.
  await page.setViewportSize({ width: 360, height: 740 })
  await expectDaysOnScreen()
  expect(await offendersWiderThanScreen(page)).toEqual([])
})

test('opens the month from the commands, on the screen, to pick a day', async ({ page }) => {
  const today = localToday()
  const nextWeek = addDays(today, 7)
  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.getByRole('combobox', { name: 'Search commands' }).fill('Choose a day')
  await page.keyboard.press('Enter')

  const month = page.locator('.month-calendar[role="dialog"]')
  await expect(month).toBeVisible()
  const box = await month.boundingBox()
  const viewport = page.viewportSize()
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0)
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0)

  const label = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${nextWeek}T00:00:00Z`))
  const day = month.getByRole('button', { name: label, exact: true })
  // Next week may be past the weeks the month shows.
  if ((await day.count()) === 0) await month.getByRole('button', { name: 'Next month' }).tap()
  await day.tap()

  await expect(page).toHaveURL(new RegExp(`/day/${nextWeek}$`))
  await expect(month).toBeHidden()
})

test('keeps the week open when the arrows change the week', async ({ page }) => {
  const nextWeek = addDays(localToday(), 7)
  await page.getByRole('button', { name: /^Week \d/ }).tap()
  const week = page.locator('[data-page-kind="week"]').getByRole('textbox')
  await expect(week).toBeVisible()
  const weekKey = await page.locator('[data-page-kind="week"]').getAttribute('data-page-key')

  await page.getByRole('button', { name: 'Next week' }).tap()

  await expect(page).toHaveURL(new RegExp(`/day/${nextWeek}$`))
  await expect(page.locator('[data-page-kind="week"]')).not.toHaveAttribute(
    'data-page-key',
    weekKey ?? '',
  )
  await expect(week).toBeVisible()
  await expect(page.locator('[data-page-kind="day"]')).toHaveCount(0)
})

test('marks today with a green dot, and taps without a coloured flash', async ({ page }) => {
  const strip = page.getByRole('navigation', { name: 'Week' })
  const today = strip.locator('.week-day[data-today]')
  const dot = () =>
    page.evaluate<string>(
      `getComputedStyle(document.querySelector('.week-day[data-today]'), '::before').borderTopStyle`,
    )
  await expect(today).toHaveCount(1)
  expect(await dot()).toBe('solid')

  const other = strip.locator('.week-day:not([data-today])').first()
  // The real guard against the flash: a transient highlight cannot be observed after the tap.
  await expect(other).toHaveCSS('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)')
  for (const button of [
    page.getByRole('button', { name: /^Week \d/ }),
    page.getByRole('button', { name: 'Settings' }),
  ])
    await expect(button).toHaveCSS('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)')
  const selectedFill = await page.evaluate<string>(
    `getComputedStyle(document.querySelector('.week-day[aria-current="date"]')).backgroundColor`,
  )
  await other.tap()

  await expect(other).toHaveAttribute('aria-current', 'date')
  await expect(other).toHaveCSS('background-color', selectedFill)
  await expect(other).toHaveCSS('outline-style', 'none')
  // Today stays marked while another day is selected.
  expect(await dot()).toBe('solid')
})

test('leaves a tapped arrow unfilled: no hover stays behind on a touch screen', async ({
  page,
}) => {
  const next = page
    .getByRole('navigation', { name: 'Week' })
    .getByRole('button', { name: 'Next week' })
  await next.tap()

  await expect(page).toHaveURL(new RegExp(`/day/${addDays(localToday(), 7)}$`))
  await expect(next).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('edges the open page only while the keyboard is in use', async ({ page }) => {
  // A day no other test writes in: Tab may indent.
  await page.goto('/day/2027-04-08')
  const day = page.locator('[data-page-kind="day"]')
  await expect(day.locator('.cm-content')).toBeVisible()
  const plain = await page.evaluate<string>(
    `getComputedStyle(document.querySelector('[data-page-kind="day"]')).borderTopColor`,
  )

  await day.locator('.cm-content').tap()

  // Tapped, it is edged like any page, as drawn.
  await expect(page.locator('.page[data-writing]')).toHaveCSS('border-top-color', plain)

  await page.keyboard.press('Tab')

  await expect(page.locator('.page[data-writing]')).not.toHaveCSS('border-top-color', plain)
})

test('shows no coloured flash on the sign-in screen either', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).tap()
  await page.getByRole('button', { name: 'Sign out' }).tap()

  const signIn = page.getByRole('button', { name: 'Sign in' })
  await expect(signIn).toBeVisible()
  await expect(signIn).toHaveCSS('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)')
})

test('has the days on a row of their own, below Today and above the page', async ({ page }) => {
  await expect(page.locator('.week-day').first()).toBeVisible()
  const edges = await page.evaluate<{
    buttons: number
    top: number
    bottom: number
    below: number
  }>(`(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
    return {
      buttons: rect('.topbar-actions').bottom,
      top: rect('.week-day').top,
      bottom: rect('.week-day').bottom,
      below: rect('.planner [data-page-kind]').top,
    }
  })()`)
  expect(edges.top).toBeGreaterThanOrEqual(edges.buttons)
  expect(edges.below - edges.bottom).toBeGreaterThanOrEqual(6)
})

test('puts the cursor in a heading tapped near its top', async ({ page }) => {
  const url = '/api/notes/day/2027-04-06'
  // Written already when the test is run again on the same server.
  const found = await page.request.get(url)
  const revision = found.ok() ? NoteResponse.parse(await found.json()).note.revision : 0
  const put = await page.request.put(url, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      content: 'Some text\n\n## Journal\n\nBelow it.\nlast',
      baseRevision: revision,
    },
  })
  expect(put.ok()).toBe(true)
  await page.goto('/day/2027-04-06')
  const heading = page.locator('.cm-line', { hasText: 'Journal' })
  await expect(heading).toBeVisible()
  await page.evaluate('document.fonts.ready.then(() => true)')

  await heading.tap({ position: { x: 30, y: 4 } })

  // On the heading, the line shows its markdown.
  await expect(page.locator('.cm-line', { hasText: '## Journal' })).toBeVisible()
})

test('opens the tapped one of two links side by side', async ({ page }) => {
  const headers = { origin: new URL(page.url()).origin }
  const content = 'first\n\n[Friday](/day/2027-06-04)https://web.example/x'
  const saved = await page.request.put('/api/notes/day/2027-06-01', {
    headers,
    data: { content, baseRevision: 0 },
  })
  expect(saved.ok()).toBe(true)
  await page
    .context()
    .route('https://web.example/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Web</title>' }),
    )
  const tap = async (name: string, end: 'first' | 'last') => {
    const link = dayPage(page, '2027-06-01').getByRole('link', { name })
    const box = await link.boundingBox()
    if (box === null) throw new Error('no link')
    await link.tap({ position: { x: end === 'first' ? 2 : box.width - 2, y: box.height / 2 } })
  }

  for (const end of ['first', 'last'] as const) {
    await page.goto('/day/2027-06-01')
    const opening = page.context().waitForEvent('page')
    await tap('https://web.example/x', end)
    const tab = await opening
    await expect(tab).toHaveURL('https://web.example/x')
    await tab.close()
    await expect(page).toHaveURL(/2027-06-01$/)

    await tap('Friday', end)
    await expect(page).toHaveURL(/2027-06-04$/)
  }
})

test('goes where a tapped link leads, without the on-screen keyboard', async ({ page }) => {
  const headers = { origin: new URL(page.url()).origin }
  const saved = await page.request.put('/api/notes/day/2027-05-04', {
    headers,
    data: { content: 'first\n\nThen [Friday](/day/2027-05-07) comes', baseRevision: 0 },
  })
  expect(saved.ok()).toBe(true)
  await page.goto('/day/2027-05-04')

  await dayPage(page, '2027-05-04').getByRole('link', { name: 'Friday' }).tap()

  await expect(page).toHaveURL(/2027-05-07$/)
  await expect(dayPage(page, '2027-05-07')).toBeVisible()
  // Two frames let a focus that is on its way land first.
  await page.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  )
  expect(
    await page.evaluate<boolean>("document.activeElement?.closest('.cm-editor') != null"),
  ).toBe(false)
})

test('opens a note over the page it is linked from, whose edge leads back', async ({ page }) => {
  const headers = { origin: new URL(page.url()).origin }
  const key = crypto.randomUUID()
  const date = '2027-05-11'
  const made = await page.request.post('/api/notes/note', {
    headers,
    data: { key, title: 'Garden', parentKey: 'root' },
  })
  expect(made.ok()).toBe(true)
  await page.request.put(`/api/notes/day/${date}`, {
    headers,
    data: { baseRevision: 0, content: `See [the garden](/note/${key})\n\nThen` },
  })
  await page.goto(`/day/${date}`)

  await page.getByRole('link', { name: 'the garden' }).tap()

  const garden = page.getByRole('region', { name: 'Garden', exact: true })
  await expect(garden).toBeVisible()
  await expect(garden.getByRole('textbox', { name: 'Garden', exact: true })).not.toBeFocused()
  const edge = page.getByRole('button', { name: 'Back to Tuesday, May 11', exact: true })
  for (const target of [
    edge,
    garden.getByRole('button', { name: 'More for this note' }),
    garden.getByRole('button', { name: 'New note here' }),
  ])
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  expect(await offendersWiderThanScreen(page)).toEqual([])
  await edge.tap()
  await expect(dayPage(page, date)).toContainText('Then')
  await page.goBack()
  await expect(garden).toBeVisible()
})

test('has the list that "[[" opens above the keyboard, with room for a finger', async ({
  page,
}) => {
  const date = '2027-05-18'
  const lines = Array.from({ length: 12 }, (_, i) => `line ${String(i)}`).join('\n')
  await page.request.put(`/api/notes/day/${date}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { baseRevision: 0, content: lines },
  })
  await page.goto(`/day/${date}`)
  const day = dayPage(page, date)
  await day.getByText('line 11').tap()
  // What the on-screen keyboard leaves.
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  await page.setViewportSize({ width, height: height - 300 })
  await page.keyboard.press('End')
  await page.keyboard.type(' [[we')

  const list = page.getByRole('listbox', { name: 'Link to' })
  await expect(list).toBeVisible()
  const box = await list.boundingBox()
  expect(box?.y).toBeGreaterThanOrEqual(0)
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height - 300)
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
  const week = list.getByRole('option', { name: /^Week/ }).first()
  expect((await week.boundingBox())?.height).toBeGreaterThanOrEqual(44)

  await week.tap()

  await expect(list).toBeHidden()
  await expect(day).toBeFocused()
  await savedOnServer(page, `day/${date}`, /line 11 \[Week \d+\]\(\/week\/[\d-]+\)$/)
})

test('writes at the end of a long page that is linked to, above the keyboard', async ({ page }) => {
  const headers = { origin: new URL(page.url()).origin }
  const [date, from] = ['2027-05-25', '2027-05-26']
  const put = async (key: string, content: string, links: object[] = [], baseRevision = 0) => {
    const data = { baseRevision, content, links }
    expect((await page.request.put(`/api/notes/day/${key}`, { headers, data })).ok()).toBe(true)
  }
  await put(date, 'one\ntwo')
  await put(from, `after [Tuesday](/day/${date})`, [{ kind: 'day', key: date }])
  await page.goto(`/day/${date}`)
  const day = dayPage(page, date)
  const listed = page.getByRole('region', { name: 'Linked from' })
  await expect(listed).toBeVisible()

  // In the empty space below all of it.
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  const end = await listed.boundingBox()
  await page.touchscreen.tap(width / 2, (end?.y ?? 0) + (end?.height ?? 0) + 60)

  await expect(day).toBeFocused()
  await page.keyboard.type(' and')
  await savedOnServer(page, `day/${date}`, /^one\ntwo and$/)

  // At the end of a long text, with what the on-screen keyboard leaves.
  const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i + 1)}`).join('\n')
  await put(date, lines, [], 2)
  await expect(day).toContainText('line 1')
  await page.setViewportSize({ width, height: height - 300 })
  // The page scrolls to its cursor in a window this low. A tap in that same moment, which only a
  // test can make, would scroll it once more.
  await page.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  )
  await day.getByText('line 40', { exact: true }).tap()
  await page.keyboard.type(' too')
  const last = await day.getByText(/^line 40/).boundingBox()
  const heading = await page.getByRole('heading', { name: 'Tuesday' }).boundingBox()
  expect(heading?.y).toBeGreaterThanOrEqual(0)
  expect(last?.y).toBeGreaterThan((heading?.y ?? 0) + (heading?.height ?? 0))
  expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(height - 300)
})

/** A note of this run's own, "Garden …", with "Beans …" in it and a day that links to it. */
async function plantGarden(page: Page, date: string) {
  const headers = { origin: new URL(page.url()).origin }
  const [garden, beans] = [crypto.randomUUID(), crypto.randomUUID()]
  const run = garden.slice(0, 6)
  const [title, inside] = [`Garden ${run}`, `Beans ${run}`]
  const post = async (data: object) => {
    expect((await page.request.post('/api/notes/note', { headers, data })).ok()).toBe(true)
  }
  await post({ key: garden, title, parentKey: 'root' })
  await post({ key: beans, title: inside, parentKey: garden })
  const url = `/api/notes/day/${date}`
  // Written already when the test is run again on the same server.
  const found = await page.request.get(url)
  const baseRevision = found.ok() ? NoteResponse.parse(await found.json()).note.revision : 0
  const data = { baseRevision, content: `See [the garden](/note/${garden})\n\nThen` }
  expect((await page.request.put(url, { headers, data })).ok()).toBe(true)
  return { garden, beans, title, inside }
}

const partBar = (page: Page, name: string | RegExp) =>
  page.locator('.accordion-bar').filter({ hasText: name })

const isWriting = (page: Page) =>
  page.evaluate<boolean>("document.activeElement?.closest('.cm-editor, textarea') != null")

test('has the notes in a part of their own, and each part keeps what is open in it', async ({
  page,
}) => {
  const date = '2027-06-08'
  const { title, inside } = await plantGarden(page, date)
  await page.goto(`/day/${date}`)
  const shows = (name: string) =>
    expect(page.getByRole('region', { name, exact: true })).toBeVisible()
  const day = dayPage(page, date)
  await expect(day).toBeVisible()

  await partBar(page, /^Notes$/).tap()
  await page.getByRole('button', { name: title }).tap()
  await shows(title)
  expect(await isWriting(page)).toBe(false)
  for (const target of [
    partBar(page, 'Tuesday'),
    partBar(page, /^Week/),
    page.getByRole('button', { name: 'More for this note' }),
    page.getByRole('button', { name: 'New note here' }),
    page.getByRole('button', { name: /^Aa/ }),
    page.getByRole('navigation', { name: 'Where this note is' }).getByRole('button'),
  ]) {
    const box = await target.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
  }
  expect(await offendersWiderThanScreen(page)).toEqual([])

  await partBar(page, 'Tuesday').tap()
  await page.getByRole('link', { name: 'the garden' }).tap()
  // Open in the closed part above: there it is.
  await shows(title)
  await expect(partBar(page, 'Tuesday')).toBeVisible()
  await page.getByRole('button', { name: inside }).tap()
  await shows(inside)
  await partBar(page, 'Tuesday').tap()
  await page.getByRole('link', { name: 'the garden' }).tap()
  const edge = page.getByRole('button', { name: 'Back to Tuesday, Jun 8', exact: true })
  await expect(edge).toBeVisible()
  await shows(title)

  await page.reload()
  await expect(edge).toBeVisible()
  await shows(title)
  await partBar(page, /^Notes$/).tap()
  await shows(inside)

  // Back shows what it undoes: the note over the day, then the one inside the garden.
  await page.goBack()
  await expect(day).toBeVisible()
  await page.goBack()
  await shows(title)
  await expect(partBar(page, 'Tuesday')).toBeVisible()
  expect(await isWriting(page)).toBe(false)
})

test('goes on with a note when the phone is turned, with nothing lost', async ({ page }) => {
  const date = '2027-06-15'
  const { garden, title } = await plantGarden(page, date)
  await page.goto(`/note/${garden}`)
  const note = page.getByRole('region', { name: title, exact: true })
  await expect(note).toBeVisible()
  await expect(partBar(page, /^Week/)).toBeVisible()
  const editor = note.getByRole('textbox', { name: title, exact: true })
  await editor.tap()
  await page.keyboard.type('Plant them')

  const size = page.viewportSize() ?? { width: 0, height: 0 }
  await page.setViewportSize({ width: 667, height: 375 })
  await expect(editor).toHaveText('Plant them')
  await expect(editor).toBeFocused()
  await page.keyboard.type(' in May')
  await savedOnServer(page, `note/${garden}`, 'Plant them in May')
  expect(await offendersWiderThanScreen(page)).toEqual([])

  // Enough of the page to read, and the bars are there to scroll to.
  const box = await note.boundingBox()
  expect(Math.min(375, (box?.y ?? 375) + (box?.height ?? 0)) - (box?.y ?? 0)).toBeGreaterThan(200)
  await partBar(page, /^Week/).tap()
  const week = page.locator('[data-page-kind="week"]')
  await expect(week).toBeVisible()
  expect((await week.boundingBox())?.y).toBeLessThan(130)
  await partBar(page, /^Notes$/).tap()
  await expect(editor).toHaveText('Plant them in May')

  // Still the phone's view, however wide: which one it is was settled when the app loaded.
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect(editor).toHaveText('Plant them in May')
  await page.setViewportSize(size)
  await expect(editor).toHaveText('Plant them in May')
  await expect(partBar(page, /^Week/)).toBeInViewport({ ratio: 1 })
})

test('shows the open part on its side, whether turned or loaded so', async ({ page }) => {
  const size = page.viewportSize() ?? { width: 0, height: 0 }
  const side = { width: 667, height: 375 }
  const parts = page.locator('.accordion-column')
  const week = page.locator('[data-page-kind="week"]')
  /** How far the open part starts below the top of where the parts scroll. */
  const below = async (part: Locator) =>
    Math.round(((await part.boundingBox())?.y ?? 0) - ((await parts.boundingBox())?.y ?? 0))
  await page.goto('/day/2027-07-06')
  await partBar(page, /^Week/).tap()
  await expect(week).toBeVisible()
  const key = String(await week.getAttribute('data-page-key'))
  const path = `/api/notes/week/${key}`
  const content = Array.from({ length: 40 }, (_, i) => `line ${String(i + 1)}`).join('\n')
  const headers = { origin: new URL(page.url()).origin }
  // Written already when the test is run again on the same server.
  const found = await page.request.get(path)
  const baseRevision = found.ok() ? NoteResponse.parse(await found.json()).note.revision : 0
  const data = { content, baseRevision }
  expect((await page.request.put(path, { headers, data })).ok()).toBe(true)

  await page.setViewportSize(side)
  await expect.poll(() => below(week)).toBe(0)

  // Only then: where one scrolls from there is one's own.
  await page.evaluate("document.querySelector('.accordion-column').scrollTop = 0")
  expect(await below(week)).toBeGreaterThan(0)
  await page.setViewportSize({ width: 667, height: 350 })
  await page.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  )
  expect(await below(week)).toBeGreaterThan(0)

  await page.reload()
  await expect(week).toBeVisible()
  await expect.poll(() => below(week)).toBe(0)

  // With the cursor in it, the line being written shows.
  await page.setViewportSize(size)
  await week.getByText('line 9', { exact: true }).tap()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  const written = week.getByText('line 9!', { exact: true })
  await savedOnServer(page, `week/${key}`, /line 9!/)
  await page.setViewportSize(side)
  await expect(written).toBeInViewport({ ratio: 1 })
  // The text scrolls for it, not the page's header out of view.
  expect(await below(week)).toBe(0)
  expect(await isWriting(page)).toBe(true)
})

test('gives the levels above a note room for a finger, also with a short title', async ({
  page,
}) => {
  const headers = { origin: new URL(page.url()).origin }
  const { garden } = await plantGarden(page, '2027-06-29')
  const [short, leaf] = [crypto.randomUUID(), crypto.randomUUID()]
  for (const data of [
    { key: short, title: 'It', parentKey: garden },
    { key: leaf, title: 'Leaf', parentKey: short },
  ])
    expect((await page.request.post('/api/notes/note', { headers, data })).ok()).toBe(true)
  await page.goto(`/note/${leaf}`)
  const level = page
    .getByRole('navigation', { name: 'Where this note is' })
    .getByRole('button', { name: 'It', exact: true })
  const box = await level.boundingBox()
  if (box === null) throw new Error('no level')
  expect(box.width).toBeLessThan(44)
  expect(box.height).toBeGreaterThanOrEqual(44)

  // Beside the title, as far as a target of 44px reaches. A tap finds a button that is near it too.
  await page.mouse.click(box.x + box.width / 2 + 20, box.y + box.height / 2)

  await expect(page.getByRole('region', { name: 'It', exact: true })).toBeVisible()
})

test('makes, moves and deletes a note', async ({ page }) => {
  const { garden, title, inside } = await plantGarden(page, '2027-06-22')
  await page.goto(`/note/${garden}`)
  const field = page.getByRole('textbox', { name: 'Title', exact: true })
  await expect(field).toHaveValue(title)
  const more = page.getByRole('button', { name: 'More for this note' })

  await page.getByRole('button', { name: 'New note here' }).tap()
  // The one tap that is for writing.
  await expect(field).toBeFocused()
  await page.keyboard.type('Peas')
  await expect(page.getByRole('region', { name: 'Peas', exact: true })).toBeVisible()

  await more.tap()
  const move = page.getByRole('menuitem', { name: 'Move to…' })
  expect((await move.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await move.tap()
  const dialog = page.getByRole('dialog')
  await expectAtBottom(page, dialog)
  await dialog.getByRole('treeitem', { name: inside }).tap()
  await dialog.getByRole('button', { name: `Move to ${inside}` }).tap()
  await expect(dialog).toBeHidden()
  expect(await isWriting(page)).toBe(false)
  await expect(
    page.getByRole('navigation', { name: 'Where this note is' }).getByRole('button').last(),
  ).toHaveText(inside)

  await more.tap()
  await page.getByRole('menuitem', { name: 'Delete…' }).tap()
  const question = page.getByRole('alertdialog')
  await expectAtBottom(page, question)
  await question.getByRole('button', { name: /^Delete/ }).tap()
  await expect(page.getByRole('region', { name: inside, exact: true })).toBeVisible()
  expect(await isWriting(page)).toBe(false)
})

/** A dialog rests 12px above the lower edge of the screen, with its buttons in it. */
async function expectAtBottom(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible()
  const height = page.viewportSize()?.height ?? 0
  const box = await dialog.boundingBox()
  expect(box?.y).toBeGreaterThanOrEqual(0)
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(height - 12)
  for (const button of await dialog.locator('.button').all()) {
    const { y = 0, height: high = 0 } = (await button.boundingBox()) ?? {}
    expect(high).toBeGreaterThanOrEqual(44)
    expect(y).toBeGreaterThanOrEqual(box?.y ?? 0)
    expect(y + high).toBeLessThanOrEqual(height - 12)
  }
}

test('asks where a new note goes at the bottom, and goes on in the text afterwards', async ({
  page,
}) => {
  const date = '2027-06-29'
  const { garden, title, inside } = await plantGarden(page, date)
  await page.goto(`/day/${date}`)
  await page.getByRole('link', { name: 'the garden' }).tap()
  const text = page.getByRole('textbox', { name: title, exact: true })
  await text.tap()
  await expect(text).toBeFocused()
  await page.keyboard.type('With [[seed box')
  const ask = page.getByRole('option', { name: /^Create “seed box”…/ })
  const dialog = page.getByRole('dialog', { name: 'Where should “seed box” go?' })

  // Beside it a tap does nothing: what was chosen stays.
  await ask.tap()
  await expectAtBottom(page, dialog)
  const arrow = dialog.getByRole('button', { name: `Open ${title}` })
  const { width: wide, height: high } = (await arrow.boundingBox()) ?? {}
  expect([wide, high]).toEqual([44, 44])
  await arrow.tap()
  await dialog.getByRole('treeitem', { name: inside }).tap()
  await page.touchscreen.tap(60, 20)
  await expect(dialog.getByRole('button', { name: `Create in ${inside}` })).toBeVisible()
  expect(await isWriting(page)).toBe(false)

  // Turned, and as low as with a keyboard.
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  for (const size of [
    { width: 667, height: 375 },
    { width, height: height - 300 },
    { width, height },
  ]) {
    await page.setViewportSize(size)
    await expectAtBottom(page, dialog)
  }
  // The window that grows again counts as the keyboard closing, which takes the cursor out of the
  // text (softKeyboard.ts). That comes first, not just after the focus is back.
  await page.evaluate(
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
  )

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(text).toBeFocused()
  await expect(text).toContainText('With [[seed box')

  // Typing goes on where it was.
  for (let i = 0; i < '[[seed box'.length; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type('[[seed box')
  await ask.tap()
  await dialog.getByRole('button', { name: `Open ${title}` }).tap()
  await dialog.getByRole('treeitem', { name: inside }).tap()
  await dialog.getByRole('button', { name: `Create in ${inside}` }).tap()
  await expect(dialog).toBeHidden()
  await expect(text).toBeFocused()
  await page.keyboard.type(' too')
  await savedOnServer(page, `note/${garden}`, /^With \[seed box\]\(\/note\/[\w-]+\) too$/)
})

test('closes the question where a note goes with Back, with what was typed kept', async ({
  page,
}) => {
  const date = '2027-07-06'
  const { garden, title } = await plantGarden(page, date)
  await page.goto(`/day/${date}`)
  await page.getByRole('link', { name: 'the garden' }).tap()
  const text = page.getByRole('textbox', { name: title, exact: true })
  await text.tap()
  await page.keyboard.type('A [[shed')
  await page.getByRole('option', { name: /^Create “shed”…/ }).tap()
  await expect(page.getByRole('dialog')).toBeVisible()

  await page.goBack()

  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(dayPage(page, date)).toBeVisible()
  expect(await isWriting(page)).toBe(false)
  await savedOnServer(page, `note/${garden}`, 'A [[shed')
})

test('keeps a dialog above the home indicator', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can pretend to have one.')
  const { garden } = await plantGarden(page, '2027-07-13')
  await page.goto(`/note/${garden}`)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { bottom: 34, bottomMax: 34 },
  })
  await page.getByRole('button', { name: 'More for this note' }).tap()
  await page.getByRole('menuitem', { name: 'Move to…' }).tap()

  const box = await page.getByRole('dialog').boundingBox()
  const height = page.viewportSize()?.height ?? 0
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(height - 34)
})

test('has the list that "[[" opens in sight at the end of a note over a day', async ({ page }) => {
  const date = '2027-07-20'
  const { garden, title } = await plantGarden(page, date)
  const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i + 1)}`).join('\n')
  const headers = { origin: new URL(page.url()).origin }
  const data = { baseRevision: 1, content: lines, links: [] }
  expect((await page.request.put(`/api/notes/note/${garden}`, { headers, data })).ok()).toBe(true)
  await page.goto(`/day/${date}`)
  await page.getByRole('link', { name: 'the garden' }).tap()
  const text = page.getByRole('textbox', { name: title, exact: true })
  await text.getByText('line 40', { exact: true }).tap()
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }

  for (const size of [
    { width, height },
    { width, height: height - 300 },
    { width: 667, height: 375 },
  ]) {
    await page.setViewportSize(size)
    await page.keyboard.type(' [[we')
    const list = page.getByRole('listbox', { name: 'Link to' })
    await expect(list).toBeVisible()
    const box = await list.boundingBox()
    const line = await text.getByText(/^line 40/).boundingBox()
    const [top, bottom] = [box?.y ?? 0, (box?.y ?? 0) + (box?.height ?? 0)]
    const [over, under] = [line?.y ?? 0, (line?.y ?? 0) + (line?.height ?? 0)]
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(size.height)
    // Beside the line, which shows too.
    expect(over).toBeGreaterThanOrEqual(0)
    expect(under).toBeLessThanOrEqual(size.height)
    expect(bottom <= over + 4 || top >= under - 4).toBe(true)
    expect(box?.height).toBeGreaterThanOrEqual(100)
    await page.keyboard.press('Escape')
    for (let i = 0; i < ' [[we'.length; i++) await page.keyboard.press('Backspace')
  }

  // On its side the parts scroll: it goes with the line, and shows without it nowhere.
  await page.keyboard.type(' [[we')
  const list = page.getByRole('listbox', { name: 'Link to' })
  await expect(list).toBeVisible()
  // Up, out of where they show but not out of the window or of its page.
  await page.evaluate(`{
    const top = (element) => element.getBoundingClientRect().top
    const parts = document.querySelector('.accordion-column')
    const body = document.querySelector('.note-page .page-body')
    parts.scrollTo(0, parts.scrollHeight)
    const line = [...body.querySelectorAll('.cm-line')].at(-1)
    body.scrollTop += top(line) - top(body) - 8
  }`)
  await expect(text.getByText(/^line 40/)).not.toBeInViewport()
  await expect(list).toBeHidden()
})
