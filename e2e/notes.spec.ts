import type { Layout, Layouts } from '@agendina/core'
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
    await expect(page.getByRole('option', { name: 'Open Notes' })).toBeHidden()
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
