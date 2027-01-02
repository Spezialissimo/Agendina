import { ROOT_NOTE, layoutOf, type Layout, type LayoutNode } from '@agendina/core'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, typeAtCursor } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const DAY = 'Monday, October 26, 2026'
const WEEK = 'Week 44'
const CREATE = /^POST \/api\/notes\/note$/

const page = (kind: 'day' | 'week'): LayoutNode => ({
  ...{ type: 'panel', id: kind, panel: { type: 'note', kind, offset: 0 } },
})
const beside = (...nodes: LayoutNode[]) =>
  layoutOf({
    ...{ type: 'split', id: 'split', direction: 'row' },
    children: nodes.map((node) => ({ node, size: 1 })),
  })
const PAGES = beside(page('week'), page('day'))
const WITH_BROWSER = beside(page('day'), {
  ...{ type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } },
})

describe('"New note here" in the "/" menu', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
  })

  afterEach(async () => {
    server.setOffline(true)
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  const title = () => screen.findByRole('textbox', { name: 'Title' })
  const open = async (layout: Layout, path = '/day/2026-10-26') => {
    await api.saveSettings(settingsWithLayout(layout))
    return renderApp(server, path)
  }
  type View = Awaited<ReturnType<typeof open>>
  const choose = async ({ user }: View, where: string, typed = '/new-note-here') => {
    const editor = await text(where)
    placeCursor(editor, editorText(editor).length)
    typeAtCursor(editor, typed)
    await user.click(await screen.findByRole('option', { name: /^New note here/ }))
    return editor
  }
  const inside = async (key: string) => (await api.noteChildren(key)).map((note) => note.title)
  const startsInTitle = async () => {
    await waitFor(async () => {
      expect(await title()).toHaveValue('')
      expect(await title()).toHaveFocus()
    })
  }

  it.each(['/new', '/note', '/new-note-here'])(
    'in a note, makes one inside it with the cursor in its title: %s',
    async (typed) => {
      await api.saveNote('note', APPS, 'mine\n', 1)
      const view = await open(PAGES, `/note/${APPS}`)

      await choose(view, 'Apps', typed)

      await startsInTitle()
      await view.user.keyboard('Inside')
      await waitFor(async () => {
        expect(await inside(APPS)).toEqual(['Inside'])
      })
      await act(() => view.router.navigate(-1))
      expect(editorText(await text('Apps'))).toBe('mine\n')
    },
  )

  it.each([DAY, WEEK])('on %s, makes one in "Notes" and opens it over the page', async (where) => {
    const view = await open(PAGES)

    await choose(view, where)

    await startsInTitle()
    await view.user.keyboard('Fresh')
    await waitFor(async () => {
      expect(await inside(ROOT_NOTE)).toEqual(['Apps', 'Fresh'])
    })
    await act(() => view.router.navigate(-1))
    expect(editorText(await text(where))).toBe('')
  })

  it('on a day, opens it in the notes browser where there is one', async () => {
    const view = await open(WITH_BROWSER)

    const day = await choose(view, DAY)

    await startsInTitle()
    expect(document.querySelector('[data-panel="notes"]')).toContainElement(await title())
    expect(day).toBeVisible()
  })

  it.each([
    ['day', PAGES, DAY],
    ['week', PAGES, WEEK],
    ['day beside the browser', WITH_BROWSER, DAY],
  ])('on a %s, goes back and says so when it cannot be made', async (_, layout, where) => {
    const view = await open(layout)
    await text(where)
    const real = server.fetch
    server.fetch = (input, init) =>
      init?.method === 'POST' && input === '/api/notes/note'
        ? Promise.resolve(Response.json({ error: 'parent_not_found' }, { status: 409 }))
        : real(input, init)

    await choose(view, where)

    expect(await screen.findByText('The note could not be created.')).toBeVisible()
    expect(await text(where)).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()
    expect(await inside(ROOT_NOTE)).toEqual(['Apps'])
  })

  it('in a note, goes back and says so when it cannot be made', async () => {
    const view = await open(PAGES, `/note/${APPS}`)
    await text('Apps')
    const held = holdRequests(server, CREATE)
    await choose(view, 'Apps')
    await startsInTitle()

    await held.fail()

    expect(await screen.findByText('The note could not be created.')).toBeVisible()
    expect(await text('Apps')).toBeVisible()
  })

  it('is not in the menu of a note that is itself still being made', async () => {
    const view = await open(PAGES, `/note/${APPS}`)
    await text('Apps')
    const held = holdRequests(server, CREATE)
    await choose(view, 'Apps')
    await startsInTitle()

    const fresh = await text('Untitled')
    placeCursor(fresh, 0)
    typeAtCursor(fresh, '/')

    expect(await screen.findByRole('option', { name: /^To-do/ })).toBeVisible()
    expect(screen.queryByRole('option', { name: /^New note here/ })).toBeNull()
    await held.release()
  })

  it('keeps a title typed before the server answers', async () => {
    const view = await open(PAGES)
    await text(DAY)
    const held = holdRequests(server, CREATE)

    await choose(view, DAY)
    await startsInTitle()
    await view.user.keyboard('Early')
    await held.release()

    await waitFor(async () => {
      expect(await inside(ROOT_NOTE)).toEqual(['Apps', 'Early'])
    })
    expect(await title()).toHaveValue('Early')
  })
})
