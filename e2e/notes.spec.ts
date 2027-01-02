import type { Layout, LayoutNode, Layouts } from '@agendina/core'
import { expect, test, type Page } from '@playwright/test'
import { dayPage, enterAs, savedOnServer } from './helpers.ts'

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
    await page.evaluate('history.go(-2)')
    await expect(page).toHaveURL(/2027-04-06/)
    await standsOn('Beans')
  })
})

test('notes: a browser added to the layout, reached and used by keyboard, found again by its cards', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `notes-keys-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await page.goto('/day/2027-04-06')
  const day = dayPage(page, '2027-04-06')
  const browser = page.locator('[data-page-kind="note"]')
  const title = browser.getByRole('textbox', { name: 'Title', exact: true })
  const text = (name: string) => browser.getByRole('textbox', { name, exact: true })
  const keyShown = async () => (await browser.getAttribute('data-page-key')) ?? ''
  const command = async (name: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search commands' }).fill(name)
    await expect(page.getByRole('option')).toHaveText([name])
    await page.keyboard.press('Enter')
  }

  await test.step('the browser takes the place of the week in the layout editor', async () => {
    await expect(day).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('option', { name: 'Open Notes' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Layout' }).click()
    await page.getByRole('button', { name: 'Duplicate and edit Open planner' }).click()
    const week = page.getByRole('group', { name: 'Selected week panel' })
    await week.getByRole('button', { name: 'Selected week', exact: true }).click()
    await week.getByRole('button', { name: /^Page shows/ }).click()
    await page.getByRole('option', { name: 'Notes browser', exact: true }).click()
    await page.getByRole('button', { name: 'Save layout' }).click()
    await page.getByRole('link', { name: 'Back to planner' }).click()
    await expect(text('Notes')).toBeVisible()
  })

  await test.step('⌃⇧H goes to the browser and ⌃⇧L back to the day', async () => {
    await day.click()
    await page.keyboard.press('Control+Shift+KeyH')
    await expect(text('Notes')).toBeFocused()
    await page.keyboard.press('Control+Shift+KeyL')
    await expect(day).toBeFocused()
    await command('Open Notes')
    await expect(text('Notes')).toBeFocused()
  })

  await test.step('a note in a note, by command', async () => {
    await command('New note here')
    await expect(title).toBeFocused()
    await page.keyboard.type('Garden')
    // From the title, by the same key as from a text.
    await page.keyboard.press('Control+Shift+KeyL')
    await expect(day).toBeFocused()
    await page.keyboard.press('Control+Shift+KeyH')
    await expect(text('Garden')).toBeFocused()

    // Nothing can be made in it before the server has it.
    await expect(browser.getByRole('button', { name: 'New note here' })).toBeEnabled()
    await command('New note here')
    await expect(title).toHaveValue('')
    await expect(title).toBeFocused()
    await page.keyboard.type('Beans')
    await page.keyboard.press('Enter')
    await page.keyboard.type('In May')
    await savedOnServer(page, `note/${await keyShown()}`, 'In May')
  })

  await test.step('another day, by its shortcut, leaves the cursor in the note', async () => {
    await page.keyboard.press('ControlOrMeta+Shift+Period')
    await expect(page).toHaveURL(/2027-04-07/)
    await expect(dayPage(page, '2027-04-07')).toBeVisible()
    await expect(text('Beans')).toBeFocused()
  })

  await test.step('found again by its cards after a reload, and Back', async () => {
    await page.reload()
    await expect(text('Beans')).toHaveText('In May')
    await command('Open Notes')
    await expect(text('Notes')).toBeFocused()
    await browser.getByRole('button', { name: /^Garden/ }).click()
    await expect(text('Garden')).toBeVisible()
    await browser.getByRole('button', { name: /^Beans/ }).click()
    await expect(text('Beans')).toHaveText('In May')
    await page.goBack()
    await expect(text('Garden')).toBeVisible()
    await page.goBack()
    await expect(text('Notes')).toBeVisible()
  })
})

test('notes: moved to another place in the tree, by mouse and by keyboard', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `notes-move-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await useLayout(page, WITH_NOTES)
  const make = async (title: string, parentKey: string) => {
    const key = crypto.randomUUID()
    const res = await page.request.post('/api/notes/note', {
      headers: { origin: new URL(page.url()).origin },
      data: { key, title, parentKey },
    })
    expect(res.ok()).toBe(true)
    return key
  }
  const garden = await make('Garden', 'root')
  await make('Beans', garden)
  await make('Home', 'root')
  await page.goto('/day/2027-04-06')
  const browser = page.locator('[data-page-kind="note"]')
  const text = (name: string) => browser.getByRole('textbox', { name, exact: true })
  const path = browser.getByRole('navigation', { name: 'Where this note is' }).getByRole('button')
  const dialog = page.getByRole('dialog', { name: 'Move “Beans”' })
  const more = browser.getByRole('button', { name: 'More for this note' })

  await browser.getByRole('button', { name: /^Garden/ }).click()
  await browser.getByRole('button', { name: /^Beans/ }).click()
  await expect(path).toHaveText(['Notes', 'Garden'])

  await test.step('from the "…" menu, with the mouse', async () => {
    await more.click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()
    // Where it is now: Playwright would wait for it to be enabled.
    await dialog.getByRole('treeitem', { name: 'Garden' }).click({ force: true })
    await expect(dialog.getByRole('button', { name: 'Move', exact: true })).toBeVisible()
    await dialog.getByRole('treeitem', { name: 'Home' }).click()
    await dialog.getByRole('button', { name: 'Move to Home' }).click()
    await expect(dialog).toBeHidden()
    await expect(path).toHaveText(['Notes', 'Home'])
    await expect(more).toBeFocused()
  })

  await test.step('from the palette, without leaving the text', async () => {
    await text('Beans').click()
    await page.keyboard.type('In May')
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('move to')
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('treeitem', { name: 'Beans' })).toBeFocused()
    await page.keyboard.press('Home')
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Move to Notes' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(path).toHaveText(['Notes'])
    await page.keyboard.type(', if warm')
    await expect(text('Beans')).toHaveText('In May, if warm')
  })

  await test.step('Escape leaves it where it is', async () => {
    await more.click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()
    await dialog.getByRole('treeitem', { name: 'Garden' }).click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(more).toBeFocused()
    await page.reload()
    await expect(text('Beans')).toHaveText('In May, if warm')
    await expect(path).toHaveText(['Notes'])
  })
})

test.describe('notes', () => {
  // Playwright does not see the requests of a page that a service worker controls.
  test.use({ serviceWorkers: 'block' })

  test('deleted with everything inside, right after typing, and not found again with Back', async ({
    page,
  }, testInfo) => {
    await enterAs(
      page,
      `notes-delete-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
    )
    await useLayout(page, WITH_NOTES)
    const make = async (title: string, parentKey: string) => {
      const key = crypto.randomUUID()
      const res = await page.request.post('/api/notes/note', {
        headers: { origin: new URL(page.url()).origin },
        data: { key, title, parentKey },
      })
      expect(res.ok()).toBe(true)
      return key
    }
    const garden = await make('Garden', 'root')
    const beans = await make('Beans', garden)
    const seeds = await make('Seeds', beans)
    await make('Shops', seeds)
    await page.goto('/day/2027-04-06')
    const browser = page.locator('[data-page-kind="note"]')
    const text = (name: string) => browser.getByRole('textbox', { name, exact: true })
    const dialog = page.getByRole('alertdialog')
    const titles = async () => {
      const { notes } = (await (await page.request.get('/api/notes/tree')).json()) as {
        notes: { title: string }[]
      }
      return notes.map(({ title }) => title)
    }

    await browser.getByRole('button', { name: /^Garden/ }).click()
    await browser.getByRole('button', { name: /^Beans/ }).click()
    await browser.getByRole('button', { name: /^Seeds/ }).click()
    await expect(text('Seeds')).toBeVisible()
    await page.goBack()
    await expect(text('Beans')).toBeVisible()

    await test.step('Keep has the focus, and gives it back', async () => {
      await browser.getByRole('button', { name: 'More for this note' }).click()
      await page.getByRole('menuitem', { name: 'Delete…' }).click()
      await expect(dialog).toHaveAccessibleName('Delete 3 notes?')
      await expect(dialog.getByRole('button', { name: 'Keep' })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(dialog).toBeHidden()
      await expect(browser.getByRole('button', { name: 'More for this note' })).toBeFocused()
    })

    await test.step('from the palette, right after typing', async () => {
      let answer: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        answer = resolve
      })
      await page.route(/\/api\/notes\/note\/.*count=/, async (route) => {
        await held
        await route.continue()
      })
      await text('Beans').click()
      await page.keyboard.type('In May')
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type('delete note')
      await page.keyboard.press('Enter')
      const go = dialog.getByRole('button', { name: 'Delete 3 notes' })
      await go.click()
      await expect(go).toHaveAttribute('aria-busy', 'true')
      // Safari gives a clicked button no focus by itself.
      await expect(go).toBeFocused()
      answer()

      await expect(dialog).toBeHidden()
      await expect(text('Garden')).toBeVisible()
      await expect(browser).toBeFocused()
      expect(await titles()).toEqual(['Garden'])
    })

    await test.step('Back and Forward pass it by, and nothing brings it back', async () => {
      await page.goForward()
      await expect(text('Garden')).toBeVisible()
      await page.goBack()
      await page.goBack()
      await expect(text('Garden')).toBeVisible()
      await page.goBack()
      await expect(text('Notes')).toBeVisible()
      await page.reload()
      await expect(browser.getByRole('button', { name: /^Garden/ })).toBeVisible()
      expect(await titles()).toEqual(['Garden'])
    })
  })
})

test('notes: gone to by links in the text, and the web in a tab of its own', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `links-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await useLayout(page, WITH_NOTES)
  const headers = { origin: new URL(page.url()).origin }
  const key = '3f2a0000-0000-4000-8000-000000000001'
  const text = [
    'first line',
    '',
    `Beans in [the garden](/note/${key}) today`,
    'Then [Friday](/day/2027-04-09)',
    'As [they say](https://web.example/beans) there',
  ].join('\n')
  const made = await page.request.post('/api/notes/note', {
    headers,
    data: { key, title: 'Garden', parentKey: 'root' },
  })
  expect(made.ok()).toBe(true)
  const saved = await page.request.put('/api/notes/day/2027-04-06', {
    headers,
    data: { content: text, baseRevision: 0 },
  })
  expect(saved.ok()).toBe(true)
  await page.goto('/day/2027-04-06')
  const day = dayPage(page, '2027-04-06')
  const link = (name: string) => day.getByRole('link', { name })

  await test.step('a click opens a note in the browser', async () => {
    await link('the garden').click()
    const garden = page.getByRole('region', { name: 'Garden', exact: true })
    await expect(garden.getByRole('textbox', { name: 'Garden', exact: true })).toBeFocused()
    await page.goBack()
    await expect(page.getByRole('region', { name: 'Notes', exact: true })).toBeVisible()
  })

  await test.step('the web opens in a tab that cannot reach this one', async () => {
    await page
      .context()
      .route('https://web.example/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<title>Beans</title>' }),
      )
    const opening = page.context().waitForEvent('page')
    await link('they say').click()
    const tab = await opening
    await expect(tab).toHaveURL('https://web.example/beans')
    expect(await tab.evaluate<unknown[]>('[window.opener, document.referrer]')).toEqual([null, ''])
    await tab.close()
    expect(page.context().pages()).toHaveLength(1)
  })

  await test.step('a drag over a link selects it', async () => {
    const box = await link('the garden').boundingBox()
    if (box === null) throw new Error('no link')
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 1, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, y, { steps: 5 })
    await page.mouse.move(box.x + box.width + 30, y, { steps: 5 })
    await page.mouse.up()
    await expect(page.getByRole('region', { name: 'Notes', exact: true })).toBeVisible()
    expect(await page.evaluate<string>('String(getSelection())')).toContain('garden')
  })

  await test.step('on the line being edited, the key and a click open', async () => {
    await day.getByText('Then').click()
    await expect(day).toContainText('[Friday](/day/2027-04-09)')
    await day.getByText('Friday').click()
    await expect(page).toHaveURL(/2027-04-06$/)
    await day.getByText('Friday').click({ modifiers: ['ControlOrMeta'] })
    await expect(page).toHaveURL(/2027-04-09$/)
    await expect(dayPage(page, '2027-04-09')).toBeFocused()
  })
})

test('notes: a link in a page opens its note over the page, and there are ways back', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `cover-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const headers = { origin: new URL(page.url()).origin }
  const [garden, beans, gone] = [1, 2, 9].map(
    (n) => `3f2a0000-0000-4000-8000-00000000000${String(n)}`,
  ) as [string, string, string]
  for (const [key, title, content] of [
    [garden, 'Garden', `Sow the [beans](/note/${beans})\n\nand wait`],
    [beans, 'Beans', `In [that week](/week/2027-04-05)\n\nor later`],
  ] as const) {
    await page.request.post('/api/notes/note', { headers, data: { key, title, parentKey: 'root' } })
    const data = { content, baseRevision: 1 }
    await page.request.put(`/api/notes/note/${key}`, { headers, data })
  }
  const saved = await page.request.put('/api/notes/week/2027-04-05', {
    headers,
    data: {
      baseRevision: 0,
      content: `See [the garden](/note/${garden})\n\nand [the shed](/note/${gone})\n\nThen`,
    },
  })
  expect(saved.ok()).toBe(true)
  await page.goto('/day/2027-04-06')
  const text = (name: string) => page.getByRole('textbox', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  const edge = page.getByRole('button', { name: /^Back to Week 14/ })
  const week = page.locator('[data-page-kind="week"]')

  await test.step('what was typed in the week is saved as its note opens', async () => {
    await week.getByText('Then').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' rest')
    await link('the garden').click()
    await expect(text('Garden')).toBeFocused()
    await expect(week).toBeHidden()
    await expect(dayPage(page, '2027-04-06')).toBeVisible()
  })

  await test.step('Back goes note by note, the edge all the way', async () => {
    await link('beans').click()
    await expect(text('Beans')).toBeFocused()
    await page.goBack()
    await expect(text('Garden')).toBeVisible()
    await page.goBack()
    await expect(week).toContainText('Then rest')
    await page.goForward()
    await page.goForward()
    await expect(text('Beans')).toBeVisible()
    await page.reload()
    await expect(text('Beans')).toBeVisible()
    await edge.click()
    await expect(week.getByRole('textbox')).toBeFocused()
    await expect(week).toContainText('Then rest')
  })

  await test.step('a link to a deleted note says so beside it', async () => {
    await link('the shed').click()
    const notice = page.getByText('This note was deleted.')
    await expect(notice).toBeVisible()
    const [said, at] = [await notice.boundingBox(), await link('the shed').boundingBox()]
    if (said === null || at === null) throw new Error('not on screen')
    expect(said.x).toBeGreaterThan(at.x + at.width)
    expect(Math.abs(said.y + said.height / 2 - (at.y + at.height / 2))).toBeLessThan(3)
    await page.keyboard.press('Escape')
    await expect(notice).toBeHidden()
  })

  await test.step('notes and weeks have addresses', async () => {
    await page.goto(`/note/${beans}`)
    await expect(text('Beans')).toBeFocused()
    await expect(page).toHaveURL(/\/day\/\d{4}-\d\d-\d\d$/)
    await link('that week').click()
    await expect(page).toHaveURL(/\/day\/2027-04-05$/)
    await page.goto('/week/2027-04-05')
    await expect(week.getByRole('textbox')).toBeFocused()
    await expect(week).toContainText('Then rest')
  })
})

test('notes: what links to a page is listed at its end, and gone to from there', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `from-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const headers = { origin: new URL(page.url()).origin }
  const garden = '3f2a0000-0000-4000-8000-000000000001'
  await page.request.post('/api/notes/note', {
    headers,
    data: { key: garden, title: 'Garden', parentKey: 'root' },
  })
  await page.goto('/day/2027-04-06')
  const text = (name: string) => page.getByRole('textbox', { name, exact: true })
  const listed = page.getByRole('region', { name: 'Linked from' })
  const week = page.locator('[data-page-kind="week"]')

  await test.step('a link typed in the day shows on its note, once it is saved', async () => {
    await dayPage(page, '2027-04-06').click()
    await page.keyboard.type('- [ ] Sow in the [[Garden')
    await expect(page.getByRole('option').first()).toContainText('Garden')
    await page.keyboard.press('Enter')
    await page.keyboard.type(' today')
    await page.goto(`/note/${garden}`)
    await expect(text('Garden')).toBeFocused()
    await expect(listed.getByRole('button')).toHaveText([
      // With the year, unless it is this one.
      /^Tuesday, Apr 6(, 2027)?Sow in the Garden today$/,
    ])
  })

  await test.step('its entry goes there', async () => {
    await listed.getByRole('button').click()
    await expect(dayPage(page, '2027-04-06')).toBeFocused()
    await expect(page).toHaveURL(/2027-04-06$/)
  })

  await test.step('a link typed in the day shows on the week beside it', async () => {
    await expect(week).toBeVisible()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('all of [week 14](/week/2027-04-08)')
    // The next poll brings it.
    await expect(week.getByRole('button', { name: /^Tuesday, Apr 6/ })).toContainText(
      'all of week 14',
      { timeout: 15_000 },
    )
  })

  await test.step('the switch in Settings takes it away', async () => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'General' }).click()
    const shown = page.getByRole('switch', { name: 'Show Linked from' })
    await expect(shown).toBeChecked()
    await shown.click()
    await page.getByRole('link', { name: 'Back to planner' }).click()
    await expect(week).toBeVisible()
    await expect(listed).toHaveCount(0)
  })
})

test('notes: linked to and created with "[[", then followed', async ({ page }, testInfo) => {
  await enterAs(
    page,
    `brackets-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const headers = { origin: new URL(page.url()).origin }
  await page.request.post('/api/notes/note', {
    headers,
    data: { key: '3f2a0000-0000-4000-8000-000000000001', title: 'Garden', parentKey: 'root' },
  })
  const date = '2027-04-07'
  await page.goto(`/day/${date}`)
  const day = dayPage(page, date)
  await day.click()

  await page.keyboard.type('See [[gar')
  const list = page.getByRole('listbox', { name: 'Link to' })
  await expect(list.getByRole('option', { name: /^Garden/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.keyboard.press('Enter')
  await expect(list).toBeHidden()
  await page.keyboard.type(' and [[tulips')
  await expect(list).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Where should “tulips” go?' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'Create in Garden' }).click()
  await page.keyboard.type(' and [[')
  await list.getByRole('option', { name: /^Tomorrow/ }).click()
  await page.keyboard.press('Enter')

  await savedOnServer(
    page,
    `day/${date}`,
    /^See \[Garden\]\(\/note\/3f2a[\da-f-]+\) and \[tulips\]\(\/note\/[\da-f-]+\) and \[\w+day\]\(\/day\/[\d-]+\)\n$/,
  )
  await page.getByRole('link', { name: 'tulips', exact: true }).click()
  const tulips = page.getByRole('region', { name: 'tulips', exact: true })
  await expect(tulips.getByRole('textbox', { name: 'tulips', exact: true })).toBeFocused()
  const { notes } = (await (await page.request.get('/api/notes/tree')).json()) as {
    notes: { title: string; parentKey: string }[]
  }
  expect(notes.find(({ title }) => title === 'tulips')?.parentKey).toMatch(/^3f2a/)
})

test('notes: made with "/new-note-here", on a day and then inside that note', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `notes-slash-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  await page.goto('/day/2027-04-06')
  const day = dayPage(page, '2027-04-06')
  const title = page.getByRole('textbox', { name: 'Title', exact: true })
  const entry = page.getByRole('option', { name: /^New note here/ })
  await day.click()
  await page.keyboard.type('before')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/new-note-here')
  await expect(entry).toHaveAttribute('aria-selected', 'true')
  await entry.click()

  await expect(title).toBeFocused()
  await page.keyboard.type('Trip')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/new')
  await entry.click()

  await expect(title).toHaveValue('')
  await expect(title).toBeFocused()
  await page.keyboard.type('Packing list')
  await expect(page.getByRole('region', { name: 'Packing list' })).toContainText('Trip')

  await page.goBack()
  await expect(title).toHaveValue('Trip')
  await expect(page.getByRole('button', { name: /^Packing list/ })).toBeVisible()
  await page.goBack()
  await expect(day).toBeVisible()
  await savedOnServer(page, 'day/2027-04-06', 'before\n')
})

test.describe('notes', () => {
  // The worker would send what is to fail here.
  test.use({ serviceWorkers: 'block' })

  test('one that cannot be made over a page leaves the note it was to be in', async ({
    page,
  }, testInfo) => {
    await enterAs(
      page,
      `unmade-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
    )
    await page.goto('/note/root')
    const notes = page.getByRole('textbox', { name: 'Notes', exact: true })
    await expect(notes).toBeFocused()
    await page.route('**/api/notes/note', (route) => route.abort())

    await page.getByRole('button', { name: 'New note here' }).click()

    await expect(page.getByText('The note could not be created.')).toBeVisible()
    await expect(notes).toBeVisible()
    await expect(page.getByRole('button', { name: /^Back to/ })).toBeVisible()
  })
  test('a link to one that cannot be made goes back to what was typed, also after a reload', async ({
    page,
  }, testInfo) => {
    await enterAs(
      page,
      `unlinked-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
    )
    await page.goto('/day/2027-04-08')
    await page.route('**/api/notes/note', (route) => route.abort())
    await dayPage(page, '2027-04-08').click()
    await page.keyboard.type('Buy the [[packing list')
    await expect(
      page.getByRole('option', { name: /^Create “packing list” ?in Notes/ }),
    ).toBeVisible()
    await page.keyboard.press('Enter')
    await page.keyboard.type(' soon')
    await expect(dayPage(page, '2027-04-08')).toContainText('[packing list](/note/')

    await expect(page.getByText('The note “packing list” could not be created.')).toBeVisible({
      timeout: 10_000,
    })
    await savedOnServer(page, 'day/2027-04-08', 'Buy the [[packing list soon')
    await page.reload()
    await expect(dayPage(page, '2027-04-08')).toHaveText('Buy the [[packing list soon')
  })

  test('a page left before its text is saved shows it on the way back, and goes on with it', async ({
    page,
  }, testInfo) => {
    await enterAs(
      page,
      `unsaved-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
    )
    const headers = { origin: new URL(page.url()).origin }
    const garden = '3f2a0000-0000-4000-8000-000000000001'
    await page.request.post('/api/notes/note', {
      headers,
      data: { key: garden, title: 'Garden', parentKey: 'root' },
    })
    const content = `[the garden](/note/${garden})\n\nThen`
    await page.request.put('/api/notes/week/2027-04-05', {
      headers,
      data: { baseRevision: 0, content },
    })
    await page.goto('/day/2027-04-06')
    const week = page.locator('[data-page-kind="week"]')
    const link = page.getByRole('link', { name: 'the garden', exact: true })
    const note = page.getByRole('textbox', { name: 'Garden', exact: true })
    // Without a connection for what is written, until told.
    let writes = 0
    await page.route('**/api/notes/week/**', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      writes += 1
      await route.abort()
    })

    await week.getByText('Then').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' rest')
    await link.click()
    await expect(note).toBeFocused()
    await page.getByRole('button', { name: /^Back to Week 14/ }).click()

    await expect(week.getByRole('textbox')).toBeFocused()
    await expect(week).toContainText('Then rest')
    await week.getByText('Then rest').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' and sleep')
    await expect.poll(() => writes).toBeGreaterThan(1)
    await page.unroute('**/api/notes/week/**')
    // The browser tells the page that the connection is back.
    await page.context().setOffline(true)
    await page.context().setOffline(false)
    await savedOnServer(page, 'week/2027-04-05', `${content} rest and sleep`)
    await expect(week).toContainText('Then rest and sleep')
    await expect(page.getByText('This page also changed on another device')).toBeHidden()
  })

  for (const leaves of [false, true]) {
    const how = leaves ? 'after leaving and coming back' : 'staying on the page'
    test(`what another device wrote is kept when one types on during a save, ${how}`, async ({
      page,
    }, testInfo) => {
      await enterAs(
        page,
        `merged-${String(leaves)}-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
      )
      const headers = { origin: new URL(page.url()).origin }
      const garden = '3f2a0000-0000-4000-8000-000000000001'
      await page.request.post('/api/notes/note', {
        headers,
        data: { key: garden, title: 'Garden', parentKey: 'root' },
      })
      const text = (first: string, last: string) =>
        `${first}\n\n[the garden](/note/${garden})\n\n${last}`
      const write = async (baseRevision: number, content: string) => {
        const res = await page.request.put('/api/notes/week/2027-04-05', {
          headers,
          data: { baseRevision, content },
        })
        expect(res.ok()).toBe(true)
      }
      await write(0, text('First', 'Last'))
      // This tab hears of the other device only by the answers to its saves.
      await page.route('**/api/changes**', (route) => route.abort())
      await page.goto('/day/2027-04-06')
      const week = page.locator('[data-page-kind="week"]')
      let saves = 0
      let release = () => {}
      const typedOn = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/api/notes/week/**', async (route) => {
        if (route.request().method() !== 'PUT') return route.fallback()
        saves += 1
        await typedOn
        await new Promise((resolve) => setTimeout(resolve, 400))
        await route.continue()
      })

      await week.getByText('Last').click()
      await page.keyboard.press('End')
      await page.keyboard.type(' mine')
      await expect.poll(() => saves).toBe(1)
      await write(1, text('First THEIRS', 'Last'))
      if (leaves) {
        await page.getByRole('link', { name: 'the garden', exact: true }).click()
        await expect(page.getByRole('textbox', { name: 'Garden', exact: true })).toBeFocused()
        await page.getByRole('button', { name: /^Back to Week 14/ }).click()
        await expect(week.getByRole('textbox')).toBeFocused()
        await week.getByText('Last mine').click()
        await page.keyboard.press('End')
      }
      await page.keyboard.type(' too')
      release()

      await savedOnServer(page, 'week/2027-04-05', text('First THEIRS', 'Last mine too'))
      await expect(week).toContainText('First THEIRS')
      await expect(week).toContainText('Last mine too')
      await expect(page.getByText('This page also changed on another device')).toBeHidden()
    })
  }

  test('a link to a note that turns out to be deleted says so beside it', async ({
    page,
  }, testInfo) => {
    await enterAs(
      page,
      `late-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
    )
    const headers = { origin: new URL(page.url()).origin }
    const garden = '3f2a0000-0000-4000-8000-000000000001'
    await page.request.post('/api/notes/note', {
      headers,
      data: { key: garden, title: 'Garden', parentKey: 'root' },
    })
    await page.request.put('/api/notes/week/2027-04-05', {
      headers,
      data: { baseRevision: 0, content: `See\n\n[the garden](/note/${garden})` },
    })
    await page.goto('/day/2027-04-06')
    const link = page.getByRole('link', { name: 'the garden', exact: true })
    await expect(link).toBeVisible()
    // This tab has not heard of it yet.
    await page.route('**/api/changes**', (route) => route.abort())
    const gone = await page.request.delete(`/api/notes/note/${garden}?count=1`, { headers })
    expect(gone.ok()).toBe(true)

    await link.click()

    const notice = page.getByText('This note was deleted.')
    await expect(notice).toBeVisible()
    const [said, at] = [await notice.boundingBox(), await link.boundingBox()]
    if (said === null || at === null) throw new Error('not on screen')
    expect(said.x).toBeGreaterThan(at.x + at.width)
    expect(Math.abs(said.y + said.height / 2 - (at.y + at.height / 2))).toBeLessThan(3)
  })
})

test('notes: a long page stays where it is as the first link to it appears', async ({
  page,
}, testInfo) => {
  await enterAs(
    page,
    `linked-long-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}@example.com`,
  )
  const headers = { origin: new URL(page.url()).origin }
  const [date, from] = ['2027-06-01', '2027-06-02']
  const put = async (key: string, content: string, links: object[] = []) => {
    const data = { baseRevision: 0, content, links }
    expect((await page.request.put(`/api/notes/day/${key}`, { headers, data })).ok()).toBe(true)
  }
  await put(date, Array.from({ length: 120 }, (_, i) => `line ${String(i + 1)}`).join('\n'))
  await page.goto(`/day/${date}`)
  const day = dayPage(page, date)
  await day.getByText('line 1', { exact: true }).click()
  await page.keyboard.press('ControlOrMeta+End')
  const last = day.getByText('line 120', { exact: true })
  await expect(last).toBeInViewport()
  const before = await last.boundingBox()

  await put(from, `after [Tuesday](/day/${date})`, [{ kind: 'day', key: date }])
  const listed = page.getByRole('region', { name: 'Linked from' })
  // At the next poll.
  await expect(listed).toBeAttached({ timeout: 10_000 })

  expect((await last.boundingBox())?.y).toBeCloseTo(before?.y ?? Number.NaN, 0)
  await page.keyboard.type(' and on')
  await expect(day.getByText('line 120 and on', { exact: true })).toBeInViewport()
})

test.describe('notes: a pinned one', () => {
  const [garden, beans] = [1, 2].map((n) => `3f2a0000-0000-4000-8000-00000000000${String(n)}`) as [
    string,
    string,
  ]
  const panel = (id: string, shows: Extract<LayoutNode, { type: 'panel' }>['panel']) =>
    ({ node: { type: 'panel', id, panel: shows }, size: 0.5 }) as const
  const day = panel('day', { type: 'note', kind: 'day', offset: 0 })
  const browser = panel('browser', { type: 'notesBrowser' })
  const pinned = panel('pin', { type: 'pinnedNote', noteKey: garden })
  const beside = (...children: { node: LayoutNode; size: number }[]): Layout => ({
    weekStrip: true,
    main: { type: 'split', id: 'pages', direction: 'row', children },
    drawers: {},
  })

  /** An account of its own with "Garden", which has a link to "Beans", inside it, in `layout`. */
  async function open(page: Page, layout: Layout, account: string) {
    await enterAs(page, `${account}@example.com`)
    const headers = { origin: new URL(page.url()).origin }
    for (const [key, title, parentKey, content] of [
      [garden, 'Garden', 'root', `Sow the [beans](/note/${beans})\n\nand wait`],
      [beans, 'Beans', garden, 'In May'],
    ] as const) {
      await page.request.post('/api/notes/note', { headers, data: { key, title, parentKey } })
      const data = { content, baseRevision: 1 }
      const saved = await page.request.put(`/api/notes/note/${key}`, { headers, data })
      expect(saved.ok()).toBe(true)
    }
    await useLayout(page, layout)
    await page.goto('/day/2027-04-06')
    await expect(dayPage(page, '2027-04-06')).toBeVisible()
    const inPanel = (id: string) => page.locator(`[data-panel="${id}"]`)
    return {
      inPanel,
      text: (id: string, name: string) => inPanel(id).getByRole('textbox', { name, exact: true }),
    }
  }

  test('beside the browser and a day has the one editor', async ({ page }, testInfo) => {
    const account = `pin-a-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`
    const { inPanel, text } = await open(page, beside(browser, pinned, day), account)
    await expect(inPanel('pin').getByText('Pinned', { exact: true })).toBeVisible()

    await inPanel('browser')
      .getByRole('button', { name: /^Garden/ })
      .click()
    await expect(inPanel('browser')).toBeFocused()
    await expect(inPanel('browser').getByRole('textbox')).toHaveCount(0)
    await inPanel('browser').getByText('and wait').click()
    await expect(text('pin', 'Garden')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' for rain')
    await savedOnServer(page, `note/${garden}`, /and wait for rain$/)
    await expect(inPanel('browser')).toContainText('and wait for rain')

    await inPanel('pin').getByRole('link', { name: 'beans' }).click()
    await expect(text('browser', 'Beans')).toBeFocused()
    await expect(text('pin', 'Garden')).toBeVisible()
    await page.goBack()
    await expect(inPanel('browser')).toContainText('and wait for rain')
  })

  test('takes over from the browser while one types, and gives back', async ({
    page,
  }, testInfo) => {
    const layout: Layout = {
      ...beside(browser, day),
      drawers: { left: { node: pinned.node, size: 0.35, closeOnBlur: false } },
    }
    const account = `pin-b-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`
    const { inPanel, text } = await open(page, layout, account)
    await inPanel('browser')
      .getByRole('button', { name: /^Garden/ })
      .click()
    await expect(text('browser', 'Garden')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' one')
    await page.keyboard.press('ControlOrMeta+\\')
    await expect(text('pin', 'Garden')).toBeFocused()
    await page.keyboard.type(' two')
    await expect(inPanel('browser').getByRole('textbox')).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+\\')
    await expect(text('browser', 'Garden')).toBeFocused()
    await page.keyboard.type(' three')
    await savedOnServer(page, `note/${garden}`, /and wait one two three$/)

    // The same in the title.
    await inPanel('browser').getByRole('textbox', { name: 'Title', exact: true }).click()
    // To the start of the line on a Mac, and of the word elsewhere.
    await page.keyboard.press('ControlOrMeta+ArrowLeft')
    await page.keyboard.type('A')
    await page.keyboard.press('ControlOrMeta+\\')
    const title = inPanel('pin').getByRole('textbox', { name: 'Title', exact: true })
    await expect(title).toBeFocused()
    await page.keyboard.type('B')
    await expect(title).toHaveValue('ABGarden')
    await page.keyboard.press('ControlOrMeta+\\')
    const again = inPanel('browser').getByRole('textbox', { name: 'Title', exact: true })
    await expect(again).toBeFocused()
    await page.keyboard.type('C')
    await expect(again).toHaveValue('ABCGarden')
  })

  test('has notes over it, and can be deleted and replaced', async ({ page }, testInfo) => {
    const account = `pin-c-${String(testInfo.retry)}-${String(testInfo.repeatEachIndex)}`
    const { inPanel, text } = await open(page, beside(pinned, day), account)
    const edge = page.getByRole('button', { name: 'Back to Pinned note, Garden' })

    await inPanel('pin').getByRole('link', { name: 'beans' }).click()
    await expect(text('pin', 'Beans')).toBeFocused()
    await page.reload()
    await expect(text('pin', 'Beans')).toBeVisible()
    await edge.click()
    await expect(text('pin', 'Garden')).toBeFocused()
    await page.goBack()
    await expect(text('pin', 'Beans')).toBeVisible()
    await page.goBack()
    await expect(text('pin', 'Garden')).toBeVisible()
    await expect(edge).toBeHidden()

    await inPanel('pin').getByRole('button', { name: 'New note here' }).click()
    const title = inPanel('pin').getByRole('textbox', { name: 'Title', exact: true })
    await expect(title).toHaveValue('')
    await expect(title).toBeFocused()
    await page.keyboard.type('Peas')
    await expect(edge).toBeVisible()
    await edge.click()
    await expect(inPanel('pin').getByRole('button', { name: /^Peas/ })).toBeVisible()
    // Back to it from the day: the cursor stays there.
    await dayPage(page, '2027-04-06').click()
    await page.goBack()
    await expect(title).toHaveValue('Peas')
    await expect(dayPage(page, '2027-04-06')).toBeFocused()
    await edge.click()
    await expect(text('pin', 'Garden')).toBeFocused()

    await inPanel('pin').getByRole('button', { name: 'More for this note' }).click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    await page.getByRole('button', { name: 'Delete 3 notes' }).click()
    await expect(
      inPanel('pin').getByRole('heading', { name: 'This note was deleted' }),
    ).toBeVisible()
    await expect(inPanel('pin')).toBeFocused()
    await page.getByRole('button', { name: 'Edit layout' }).press('Enter')
    await expect(page.getByRole('button', { name: /Choose a note/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await page.getByRole('treeitem', { name: 'Notes', exact: true }).press('Enter')
    await page.getByRole('button', { name: 'Save layout' }).click()
    await page.getByRole('link', { name: 'Back to planner' }).click()
    await expect(text('pin', 'Notes')).toBeVisible()
  })
})
