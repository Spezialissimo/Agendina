import { ROOT_NOTE, layoutOf, type LayoutNode } from '@agendina/core'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'

const PLAN = '3f2a0000-0000-4000-8000-000000000001'
const DAY = 'Monday, October 26, 2026'

const day: LayoutNode = {
  type: 'panel',
  id: 'day',
  panel: { type: 'note', kind: 'day', offset: 0 },
}
const pinned: LayoutNode = {
  type: 'panel',
  id: 'pinned',
  panel: { type: 'pinnedNote', noteKey: PLAN },
}
const browser: LayoutNode = { type: 'panel', id: 'browser', panel: { type: 'notesBrowser' } }
const group = (type: 'split' | 'accordion', ...nodes: LayoutNode[]): LayoutNode => ({
  type,
  id: 'pages',
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 / nodes.length })),
})

// Until the pinned note is written in on screen, it is only read there.
describe('a pinned note in the planner', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: ROOT_NOTE })
    await api.saveNote('note', PLAN, 'Ship it in May', 1)
  })

  afterEach(async () => {
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const show = async (layout: LayoutNode) => {
    await api.saveSettings(settingsWithLayout(layoutOf(layout)))
    const view = renderApp(server, '/day/2026-10-26')
    await screen.findByRole('textbox', { name: DAY })
    return view
  }
  const panel = () => document.querySelector<HTMLElement>('[data-panel="pinned"]') as HTMLElement

  it('shows the note on every day, to read', async () => {
    const { user } = await show(group('split', pinned, day))
    await waitFor(() => {
      expect(panel()).toHaveTextContent('Ship it in May')
    })
    expect(within(panel()).getByRole('heading', { name: 'Plan' })).toBeInTheDocument()

    await user.keyboard('{Meta>}{Shift>}[Period]{/Shift}{/Meta}')

    expect(await screen.findByRole('textbox', { name: 'Tuesday, October 27, 2026' })).toBeVisible()
    expect(panel()).toHaveTextContent('Ship it in May')
    expect(within(panel()).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('leaves the one editor of the note to the browser that stands on it', async () => {
    const { layouts } = settingsWithLayout(layoutOf(group('split', pinned, day, browser)))
    localStorage.setItem('agendina.notes', JSON.stringify({ [layouts.active.desktop]: PLAN }))
    const { user } = await show(group('split', pinned, day, browser))
    const editor = await screen.findByRole('textbox', { name: 'Plan' })
    expect(editor.closest('[data-panel]')).toHaveAttribute('data-panel', 'browser')
    await waitFor(() => {
      expect(panel()).toHaveTextContent('Ship it in May')
    })

    await user.click(within(panel()).getByRole('heading', { name: 'Plan' }))

    await waitFor(() => {
      expect(editor).toHaveFocus()
    })
  })

  it('has the focus when its bar opens it, and a page move leads out of it', async () => {
    const { user } = await show(group('accordion', day, pinned))

    await user.click(screen.getByRole('button', { name: 'Pinned note', expanded: false }))
    await waitFor(() => {
      expect(panel()).toHaveFocus()
    })

    await user.keyboard('{Control>}{Shift>}[KeyH]{/Shift}{/Control}')
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: DAY })).toHaveFocus()
    })
  })

  it('says that the note was deleted, also when that happens meanwhile', async () => {
    await show(group('split', pinned, day))
    await waitFor(() => {
      expect(panel()).toHaveTextContent('Ship it in May')
    })

    await api.deleteNotes(PLAN, 1)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })

    expect(panel()).toHaveTextContent('This note was deleted')
    expect(panel()).not.toHaveTextContent('Ship it in May')
  })
})
