import { activeLayout, type Layout } from '@agendina/core'
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetUnsavedOpenChildren } from './openChildren.ts'

const MONDAY = 'Monday, October 26, 2026'
const WEEK = 'Week 44'

const note = (id: string, kind: 'day' | 'week', offset: number): Layout => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

/** The day page, and the week page closed under it. */
const DAY_THEN_WEEK: Layout = {
  type: 'accordion',
  id: 'stack',
  direction: 'column',
  children: [
    { size: 0.5, node: note('day', 'day', 0) },
    { size: 0.5, node: note('week', 'week', 0) },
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

    // Sooner than the autosave delay: the page closing saves it, it does not wait for the timer.
    await waitFor(
      async () => {
        expect((await api.getNote('day', '2026-10-26'))?.content).toBe('Call the plumber')
      },
      { timeout: 400 },
    )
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
})
