import { activeLayout, type LayoutNode } from '@agendina/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { placeCursor, typeInto } from '../test/editor.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetUnsavedOpenChildren } from './openChildren.ts'

const MONDAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const WEEK = 'Week 44'

// Keys by physical code, as in pageMoves.test.tsx.
const DOWN = '{Control>}{Shift>}[KeyJ]{/Shift}{/Control}'
const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

/** The day page, and the week page closed under it. */
const DAY_THEN_WEEK: LayoutNode = {
  type: 'accordion',
  id: 'stack',
  direction: 'column',
  children: [
    { size: 0.5, node: note('day', 'day', 0) },
    { size: 0.5, node: note('week', 'week', 0) },
  ],
}

/** The week page, and the day page closed under it. */
const WEEK_THEN_DAY: LayoutNode = {
  type: 'accordion',
  id: 'stack',
  direction: 'column',
  children: [
    { size: 0.5, node: note('week', 'week', 0) },
    { size: 0.5, node: note('day', 'day', 0) },
  ],
}

describe('accordions', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    localStorage.clear()
    forgetUnsavedOpenChildren()
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.saveSettings(settingsWithLayout(DAY_THEN_WEEK))
  })

  afterEach(async () => {
    await server.close()
  })

  /** Today is Monday 26 October 2026 (ISO week 44). */
  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26', { now: new Date('2026-10-26T09:00:00') })
    await screen.findAllByRole('textbox')
    return view
  }
  const bar = (name: string) => screen.getByRole('button', { name })
  /** Only the day page is open. */
  const expectDayOpen = () => {
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('textbox', { name: MONDAY })).toBeInTheDocument()
    expect(bar(WEEK)).toBeInTheDocument()
  }
  const layoutId = async () => activeLayout((await api.settings()).layouts, 'desktop').id
  const expectFocusIn = async (name: string) => {
    const found = await screen.findByRole('textbox', { name })
    await waitFor(() => {
      expect(found).toHaveFocus()
    })
  }

  it('shows the first page of an accordion and a bar for each other page', async () => {
    await open()

    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByRole('textbox', { name: MONDAY })).toBeInTheDocument()
    expect(bar(WEEK)).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: MONDAY })).not.toBeInTheDocument()
    // An accordion is not resized: only one page is open.
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  it('opens a page from its bar and closes the open one', async () => {
    const { user } = await open()

    await user.click(bar(WEEK))

    expect(await screen.findByRole('textbox', { name: WEEK })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: MONDAY })).not.toBeInTheDocument()
    expect(bar(MONDAY)).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: WEEK })).not.toBeInTheDocument()
    // The bars keep the order of the pages: the day's is above the open week.
    const day = bar(MONDAY)
    const week = screen.getByRole('textbox', { name: WEEK })
    expect(day.compareDocumentPosition(week) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('slides a bar into its page: both carry the same transition name', async () => {
    const { user } = await open()
    const name = bar(WEEK).style.viewTransitionName
    expect(name).not.toBe('')

    await user.click(bar(WEEK))

    const page = (await screen.findByRole('textbox', { name: WEEK })).closest<HTMLElement>(
      '.accordion-child',
    )
    expect(page?.style.viewTransitionName).toBe(name)
  })

  it('remembers the open page on this device after a reload', async () => {
    const { user, unmount } = await open()
    await user.click(bar(WEEK))
    await screen.findByRole('textbox', { name: WEEK })
    unmount()

    await open()

    expect(screen.getByRole('textbox', { name: WEEK })).toBeInTheDocument()
    expect(bar(MONDAY)).toBeInTheDocument()
    // On this device only: the settings do not know which page is open.
    expect(JSON.stringify(await api.settings())).not.toContain('"stack":"week"')
  })

  it('opens the first page when the stored one is gone or unreadable', async () => {
    localStorage.setItem('agendina.accordions', 'not json')
    const first = await open()
    expectDayOpen()
    first.unmount()

    localStorage.setItem(
      'agendina.accordions',
      JSON.stringify({ [await layoutId()]: { stack: 'no-such-page' } }),
    )
    await open()
    expectDayOpen()
  })

  it('saves what was typed before switching to another page', async () => {
    const { user } = await open()
    typeInto(screen.getByRole('textbox', { name: MONDAY }), 'Call the plumber')

    await user.click(bar(WEEK))

    // Guards that text typed just before a page is closed by switching the accordion still
    // reaches the server.
    await waitFor(async () => {
      expect((await api.getNote('day', '2026-10-26'))?.content).toBe('Call the plumber')
    })
  })

  it('shows an accordion as bars in the layout miniature', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: 'Settings' }))

    const dialog = within(screen.getByRole('dialog', { name: 'Settings' }))
    const card = dialog.getByRole('radio', { checked: true }).closest('.layout-card')
    const bars = [...(card?.querySelectorAll('.layout-preview-bar') ?? [])]
    expect(bars.map((b) => b.textContent)).toEqual(['Week'])
    expect(card?.querySelector('.layout-preview-page')?.textContent).toBe('Day')
  })

  it('opens the selected day a shortcut goes to', async () => {
    await api.saveSettings(settingsWithLayout(WEEK_THEN_DAY))
    const { user } = await open()
    expect(bar(MONDAY)).toBeInTheDocument()

    // No editor was written in yet, so the shortcut goes to the day page.
    await user.keyboard(NEXT_DAY)

    await expectFocusIn(TUESDAY)
    expect(screen.queryByRole('textbox', { name: WEEK })).not.toBeInTheDocument()
  })

  it('opens the page a touch navigation goes to, without moving the cursor', async () => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'split',
        id: 'planner',
        direction: 'column',
        children: [
          { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
          { size: 0.9, node: WEEK_THEN_DAY },
        ],
      }),
    )
    await open()
    const tuesday = within(screen.getByRole('navigation', { name: 'Week' })).getByRole('link', {
      name: /^Tue 27/,
    })

    tap(tuesday)

    expect(await screen.findByRole('textbox', { name: TUESDAY })).toBeInTheDocument()
    await rest()
    expect(document.activeElement?.closest('[data-editor]')).toBeNull()
  })

  it.each([
    ['Next week', '{Enter}', 'Week 45', 'Monday, November 2, 2026'],
    ['Previous week', ' ', 'Week 43', 'Monday, October 19, 2026'],
  ])(
    'keeps the open page when %s is pressed with the keyboard, keeping focus on it',
    async (name, key, page, closedPage) => {
      await api.saveSettings(
        settingsWithLayout({
          type: 'split',
          id: 'planner',
          direction: 'column',
          children: [
            { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
            { size: 0.9, node: WEEK_THEN_DAY },
          ],
        }),
      )
      const { user } = await open()
      const button = within(screen.getByRole('navigation', { name: 'Week' })).getByRole('button', {
        name,
      })
      act(() => {
        button.focus()
      })

      await user.keyboard(key)

      expect(await screen.findByRole('textbox', { name: page })).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: closedPage })).not.toBeInTheDocument()
      await rest()
      expect(button).toHaveFocus()
    },
  )

  it('keeps the week open on Next week when it was opened by a tap, with no cursor in it', async () => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'split',
        id: 'planner',
        direction: 'column',
        children: [
          { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
          { size: 0.9, node: DAY_THEN_WEEK },
        ],
      }),
    )
    await open()
    tap(bar(WEEK))
    expect(await screen.findByRole('textbox', { name: WEEK })).toBeInTheDocument()

    tap(
      within(screen.getByRole('navigation', { name: 'Week' })).getByRole('button', {
        name: 'Next week',
      }),
    )

    expect(await screen.findByRole('textbox', { name: 'Week 45' })).toBeInTheDocument()
    expect(
      screen.queryByRole('textbox', { name: 'Monday, November 2, 2026' }),
    ).not.toBeInTheDocument()
  })

  it.each([
    [
      'next',
      '{Meta>}{Alt>}{Shift>}[Period]{/Shift}{/Alt}{/Meta}',
      'Week 45',
      'Monday, November 2, 2026',
    ],
    [
      'previous',
      '{Meta>}{Alt>}{Shift>}[Comma]{/Shift}{/Alt}{/Meta}',
      'Week 43',
      'Monday, October 19, 2026',
    ],
  ])(
    'keeps the open week when the %s week shortcut is pressed, though it was never focused',
    async (_, keys, page, closedPage) => {
      const { user } = await open()
      tap(bar(WEEK))
      expect(await screen.findByRole('textbox', { name: WEEK })).toBeInTheDocument()

      await user.keyboard(keys)

      expect(await screen.findByRole('textbox', { name: page })).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: closedPage })).not.toBeInTheDocument()
    },
  )

  it.each([
    ['clicked', 'click'],
    ['pressed with the keyboard', 'keyboard'],
  ])('opens the day when Today is %s, even with the week open by a tap', async (_, how) => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'split',
        id: 'planner',
        direction: 'column',
        children: [
          { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
          { size: 0.9, node: DAY_THEN_WEEK },
        ],
      }),
    )
    const { user } = renderApp(server, '/day/2026-11-04', {
      now: new Date('2026-10-26T09:00:00'),
    })
    await screen.findAllByRole('textbox')
    tap(bar('Week 45'))
    expect(await screen.findByRole('textbox', { name: 'Week 45' })).toBeInTheDocument()
    const today = within(screen.getByRole('navigation', { name: 'Week' })).getByRole('button', {
      name: 'Today',
    })

    if (how === 'click') {
      tap(today)
    } else {
      act(() => {
        today.focus()
      })
      await user.keyboard('{Enter}')
    }

    expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Week 44' })).not.toBeInTheDocument()
  })

  it('⌃⇧J moves into a closed page and opens it', async () => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'split',
        id: 'pages',
        direction: 'row',
        children: [
          { size: 0.5, node: note('today', 'day', 0) },
          {
            size: 0.5,
            node: {
              type: 'accordion',
              id: 'stack',
              direction: 'column',
              children: [
                { size: 0.5, node: note('week', 'week', 0) },
                { size: 0.5, node: note('tomorrow', 'day', 1) },
              ],
            },
          },
        ],
      }),
    )
    const { user } = await open()
    placeCursor(await screen.findByRole('textbox', { name: WEEK }), 0)

    await user.keyboard(DOWN)

    await expectFocusIn(TUESDAY)
    expect(bar(WEEK)).toBeInTheDocument()
  })

  it('"Choose a day" opens the closed page of the week strip and its month', async () => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'accordion',
        id: 'stack',
        direction: 'column',
        children: [
          { size: 0.5, node: note('day', 'day', 0) },
          { size: 0.5, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
        ],
      }),
    )
    const { user } = await open()
    expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()

    await user.keyboard('{Meta>}k{/Meta}')
    await user.keyboard('Choose a day{Enter}')

    expect(await screen.findByRole('navigation', { name: 'Week' })).toBeInTheDocument()
    expect(await screen.findByRole('dialog', { name: 'October 2026' })).toBeInTheDocument()
  })

  it.each([
    ['Week strip', { type: 'weekStrip' } as const],
    ['Calendar', { type: 'calendar' } as const],
  ])('focuses a %s opened from its bar with the keyboard', async (name, panel) => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'accordion',
        id: 'stack',
        direction: 'column',
        children: [
          { size: 0.5, node: note('day', 'day', 0) },
          { size: 0.5, node: { type: 'panel', id: 'other', panel } },
        ],
      }),
    )
    const { user } = await open()
    act(() => {
      bar(name).focus()
    })

    await user.keyboard('{Enter}')

    expect(screen.queryByRole('textbox', { name: MONDAY })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(document.activeElement?.closest('.accordion-child')).not.toBeNull()
    })
    if (name === 'Week strip') {
      expect(screen.getByRole('button', { name: 'Previous week' })).toHaveFocus()
    }
  })

  it('puts the cursor in a day page opened from its bar with a mouse', async () => {
    await api.saveSettings(settingsWithLayout(WEEK_THEN_DAY))
    const { user } = await open()

    await user.click(bar(MONDAY))

    await expectFocusIn(MONDAY)
  })
})
