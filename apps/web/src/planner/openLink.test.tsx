import { ROOT_NOTE, type Layout, type LayoutNode } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { cursorPosition, editorText, placeCursor } from '../test/editor.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenDrawers } from './openDrawers.ts'

const KEY = '2026-10-26'
const TODAY = 'Monday, October 26, 2026'
const HOME = '3f2a0000-0000-4000-8000-000000000001'
const GONE = '3f2a0000-0000-4000-8000-000000000009'
const TEXT = [
  'first',
  `[Home](/note/${HOME}) and [old](/note/${GONE})`,
  '[Friday](/day/2026-11-20)',
  '[that week](/week/2026-11-18) and [this week](/week/2026-10-28)',
  '[the plan](https://a.example/x)',
  '[bad](javascript:alert(1))',
].join('\n')

const page = (kind: 'day' | 'week'): LayoutNode => ({
  type: 'panel',
  id: kind,
  panel: { type: 'note', kind, offset: 0 },
})
const notes: LayoutNode = { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }
const beside = (...nodes: LayoutNode[]): LayoutNode => ({
  type: 'split',
  id: 'split',
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 })),
})

describe('a link in a page', () => {
  let server: TestServer
  let api: Api
  const openTab = vi.fn<typeof window.open>(() => null)

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.saveNote('note', HOME, '[Friday](/day/2026-11-20)\n\nat home', 1)
    await api.saveNote('day', KEY, TEXT, 0)
    openTab.mockClear()
    vi.stubGlobal('open', openTab)
  })

  afterEach(async () => {
    cleanup()
    vi.unstubAllGlobals()
    localStorage.clear()
    forgetOpenNotes()
    forgetOpenDrawers('mine')
    await server.close()
  })

  const editor = (name: string) => screen.findByRole('textbox', { name })
  const open = async (layout: Layout | LayoutNode = beside(page('week'), page('day'), notes)) => {
    await api.saveSettings(settingsWithLayout(layout))
    const view = renderApp(server, `/day/${KEY}`)
    const link = (name: string) =>
      within(screen.getByRole('region', { name: TODAY })).getByRole('link', { name })
    await waitFor(async () => {
      expect(editorText(await editor(TODAY))).toBe(TEXT)
    })
    // The notes are known: one that is not there is drawn as deleted.
    await waitFor(() => {
      expect(link('old')).toHaveClass('cm-link-gone')
    })
    return { ...view, link }
  }

  it('opens a day as the calendar does, with the cursor in it', async () => {
    const { user, router, link } = await open()

    await user.click(link('Friday'))

    expect(router.state.location.pathname).toBe('/day/2026-11-20')
    await waitFor(async () => {
      expect(await editor('Friday, November 20, 2026')).toHaveFocus()
    })
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe(`/day/${KEY}`)
  })

  it('opens a week on the day it names, with the cursor in the week page', async () => {
    const { user, router, link } = await open()

    await user.click(link('that week'))

    expect(router.state.location.pathname).toBe('/day/2026-11-18')
    await waitFor(async () => {
      expect(await editor('Week 47')).toHaveFocus()
    })
  })

  it('keeps the day when it opens the week that is open', async () => {
    const { user, router, link } = await open()

    await user.click(link('this week'))

    expect(router.state.location.pathname).toBe(`/day/${KEY}`)
    await waitFor(async () => {
      expect(await editor('Week 44')).toHaveFocus()
    })
  })

  it('opens a note in the notes browser, and Back returns from it', async () => {
    const { user, router, link } = await open()

    await user.click(link('Home'))

    const home = await editor('Home')
    await waitFor(() => {
      expect(home).toHaveFocus()
    })
    expect(router.state.location.pathname).toBe(`/day/${KEY}`)
    // From there on to a day, which leaves the note open.
    await user.click(
      within(screen.getByRole('region', { name: 'Home' })).getByRole('link', { name: 'Friday' }),
    )
    expect(router.state.location.pathname).toBe('/day/2026-11-20')
    expect(await editor('Home')).toBeVisible()

    await act(() => router.navigate(-1))
    await act(() => router.navigate(-1))
    expect(await screen.findByRole('heading', { name: 'Notes' })).toBeVisible()
  })

  it.each([
    [
      'a closed drawer',
      {
        weekStrip: true,
        main: page('day'),
        drawers: { right: { node: notes, size: 0.3, closeOnBlur: false } },
      } satisfies Layout,
    ],
    [
      'a closed part of an accordion',
      beside(page('day'), {
        type: 'accordion',
        id: 'parts',
        direction: 'column',
        children: [
          { node: page('week'), size: 1 },
          { node: notes, size: 1 },
        ],
      }),
    ],
  ])('opens a note in %s', async (_where, layout) => {
    const { user, link } = await open(layout)
    expect(screen.queryByRole('heading', { name: 'Notes' })).not.toBeInTheDocument()

    await user.click(link('Home'))

    const home = await editor('Home')
    await waitFor(() => {
      expect(home).toHaveFocus()
    })
  })

  it('to a note does nothing while the layout has no place for one', async () => {
    const { user, router, link } = await open(beside(page('week'), page('day')))
    placeCursor(await editor(TODAY), 2)
    const at = router.state.location.key

    await user.click(link('Home'))
    await rest()

    expect(router.state.location.key).toBe(at)
    expect(openTab).not.toHaveBeenCalled()
    expect(cursorPosition(await editor(TODAY))).toBe(2)
  })

  it('to a deleted note opens nothing', async () => {
    const { user, router, link } = await open()
    const at = router.state.location.key

    await user.click(link('old'))
    await rest()

    expect(router.state.location.key).toBe(at)
    expect(screen.getByRole('heading', { name: 'Notes' })).toBeVisible()
  })

  it('opens the web in a new tab that knows nothing of this one, once for a double click', async () => {
    const { user, link } = await open()

    await user.dblClick(link('the plan'))

    expect(openTab.mock.calls).toEqual([['https://a.example/x', '_blank', 'noopener,noreferrer']])
  })

  it('opens a page in a new tab when asked to', async () => {
    const { user, router, link } = await open()

    await user.keyboard('{Meta>}')
    await user.click(link('Friday'))
    await user.keyboard('{/Meta}')
    await user.pointer({ keys: '[MouseMiddle]', target: link('Home') })

    expect(openTab.mock.calls).toEqual([
      ['/day/2026-11-20', '_blank', 'noopener,noreferrer'],
      [`/note/${HOME}`, '_blank', 'noopener,noreferrer'],
    ])
    expect(router.state.location.pathname).toBe(`/day/${KEY}`)
  })

  it('that is unsafe is text', async () => {
    await open()

    expect(screen.queryByRole('link', { name: 'bad' })).not.toBeInTheDocument()
    expect(document.querySelector('[href^="javascript" i]')).toBeNull()
  })

  it('opened by touch leaves the cursor out of the page', async () => {
    const { router, link } = await open()
    const friday = link('Friday')

    // A tap, as browsers report it.
    fireEvent.pointerDown(friday, { pointerType: 'touch', pointerId: 1 })
    fireEvent.pointerUp(friday, { pointerType: 'touch', pointerId: 1 })
    if (fireEvent.mouseDown(friday, { detail: 1 })) throw new Error('the browser would focus')
    fireEvent.mouseUp(friday, { detail: 1 })
    fireEvent.click(friday, { detail: 1 })

    expect(router.state.location.pathname).toBe('/day/2026-11-20')
    await editor('Friday, November 20, 2026')
    await rest()
    expect(document.activeElement?.closest('[data-editor]') ?? null).toBeNull()
  })

  it('is drawn anew when its note is deleted elsewhere, and when it is back', async () => {
    const { link } = await open()
    placeCursor(await editor(TODAY), 3)
    const poll = () => {
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
    }
    expect(link('Home')).not.toHaveClass('cm-link-gone')

    await api.deleteNotes(HOME, 1)
    poll()
    await waitFor(() => {
      expect(link('Home')).toHaveClass('cm-link-gone')
    })
    await api.saveNote('note', HOME, 'back', 2, { title: 'Home again', parentKey: ROOT_NOTE })
    poll()
    await waitFor(() => {
      expect(link('Home')).not.toHaveClass('cm-link-gone')
    })

    expect(cursorPosition(await editor(TODAY))).toBe(3)
    expect((await api.getNote('day', KEY))?.revision).toBe(1)
  })

  it('works while the notes are not known', async () => {
    await api.saveSettings(settingsWithLayout(beside(page('day'), notes)))
    const real = server.fetch
    server.fetch = (input, init) =>
      input === '/api/notes/tree'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : real(input, init)
    const { user } = renderApp(server, `/day/${KEY}`)
    const link = await screen.findByRole('link', { name: 'Home' })
    expect(link).not.toHaveClass('cm-link-gone')

    await user.click(link)

    expect(await editor('Home')).toBeVisible()
  })

  it('leads nowhere in a card, nor in a template being written', async () => {
    await api.saveTemplate('day', TEXT, 0)
    await open()
    const card = await screen.findByRole('button', { name: /^Home/ })
    expect(card.querySelector('.cm-link')).not.toBeNull()
    expect(card.querySelector('a, [href]')).toBeNull()
    cleanup()

    renderApp(server, `/day/${KEY}/settings/templates/day`)
    const template = await editor('Day template')
    expect(template.querySelectorAll('.cm-link').length).toBeGreaterThan(3)
    expect(template.querySelector('a, [href]')).toBeNull()
  })
})
