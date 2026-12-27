import type { PageKind } from '@agendina/contract'
import { ROOT_NOTE, layoutOf } from '@agendina/core'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import {
  cursorPosition,
  editorText,
  placeCursor,
  replaceText,
  typeInto,
  undoIn,
} from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const DATE = '2026-10-26'
const CONFLICT = 'This page also changed on another device'
const text = (first: string, last: string) =>
  `${first}\n\n[Apps](/note/${APPS})\n\nbetween\n\n${last}`

describe.each<[PageKind, string, string, string]>([
  ['week', DATE, 'Week 44', `/day/${DATE}`],
  ['day', DATE, 'Monday, October 26, 2026', `/day/${DATE}`],
  ['note', PLAN, 'Plan', `/note/${PLAN}`],
])('coming back to a %s before its save has arrived', (kind, key, name, path) => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  let sent: string[]

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    const page = (of: 'day' | 'week') => ({
      node: { type: 'panel', id: of, panel: { type: 'note', kind: of, offset: 0 } } as const,
      size: 1,
    })
    await api.saveSettings(
      settingsWithLayout(
        layoutOf({
          type: 'split',
          id: 'both',
          direction: 'row',
          children: [page('week'), page('day')],
        }),
      ),
    )
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    if (kind === 'note') await api.createNote({ key: PLAN, title: 'Plan', parentKey: ROOT_NOTE })
    await api.saveNote(kind, key, text('first', 'last'), kind === 'note' ? 1 : 0)
    sent = []
    const real = server.fetch
    server.fetch = (input, init) => {
      if (init?.method === 'PUT' && input.includes(key)) {
        sent.push((JSON.parse(init.body as string) as { content: string }).content)
      }
      return real(input, init)
    }
  })

  afterEach(async () => {
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const editor = () => screen.findByRole('textbox', { name })
  const stored = async () => (await api.getNote(kind, key))?.content
  const asked = () => screen.queryByRole('group', { name: CONFLICT })
  const online = () => {
    server.setOffline(false)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
  }
  const open = async () => {
    const view = renderApp(server, path)
    await waitFor(async () => {
      expect(editorText(await editor())).toBe(text('first', 'last'))
    })
    // Read before, the note linked to opens without a connection too.
    await follow(view)
    await comeBack(view)
    return view
  }
  type View = Awaited<ReturnType<typeof open>>
  const follow = async ({ user }: View) => {
    const page = within(await screen.findByRole('region', { name }))
    await user.click(await page.findByRole('link', { name: 'Apps' }))
    await screen.findByRole('textbox', { name: 'Apps' })
    expect(screen.queryByRole('textbox', { name })).not.toBeInTheDocument()
  }
  const comeBack = async ({ user, router }: View) => {
    if (kind === 'note') await act(() => router.navigate(-1))
    else await user.click(screen.getByRole('button', { name: /^Back to / }))
    return editor()
  }

  it('offline shows what was typed, and saves it as soon as the connection is back', async () => {
    const view = await open()
    server.setOffline(true)
    replaceText(await editor(), text('first', 'last and more'))
    await follow(view)

    expect(editorText(await comeBack(view))).toBe(text('first', 'last and more'))

    // After the first try again, so that the next would come in 3 seconds.
    const page = within(screen.getByRole('region', { name }))
    await waitFor(
      () => {
        expect(sent.length).toBeGreaterThan(1)
        expect(page.getByText('Offline, will retry')).toBeInTheDocument()
      },
      { timeout: 10_000 },
    )
    sent = []
    online()
    // At once, however long the save then takes.
    expect(sent).toEqual([text('first', 'last and more')])
    await waitFor(async () => {
      expect(await stored()).toBe(text('first', 'last and more'))
    })
    expect(editorText(await editor())).toBe(text('first', 'last and more'))
  })

  it.each([
    ['elsewhere on the page', text('first and more', 'last and more')],
    ['at the same place', text('first', 'last and yet more')],
  ])('offline goes on with what is typed %s, as one text', async (_, newest) => {
    const view = await open()
    server.setOffline(true)
    replaceText(await editor(), text('first', 'last and more'))
    await follow(view)
    replaceText(await comeBack(view), newest)
    sent = []

    online()

    await waitFor(async () => {
      expect(await stored()).toBe(newest)
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)))
    expect(sent).toEqual([newest])
    expect(asked()).toBeNull()
    expect(editorText(await editor())).toBe(newest)
  })

  it('with the save on its way, goes on with what is typed at the same place', async () => {
    const view = await open()
    const saves = holdRequests(server, new RegExp(`^PUT .*${key}`))
    const older = text('first', 'last and more')
    const newest = text('first', 'last and yet more')
    replaceText(await editor(), older)
    await follow(view)
    await waitFor(() => {
      expect(saves.count()).toBe(1)
    })
    const back = await comeBack(view)
    expect(editorText(back)).toBe(older)
    replaceText(back, newest)
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
    expect(saves.count()).toBe(1)

    await saves.release()

    await waitFor(async () => {
      expect(await stored()).toBe(newest)
    })
    expect(sent).toEqual([older, newest])
    expect(asked()).toBeNull()
    expect(editorText(await editor())).toBe(newest)
  })

  it('shows it also when gone there and back twice', async () => {
    const view = await open()
    server.setOffline(true)
    replaceText(await editor(), text('first', 'one'))
    await follow(view)
    replaceText(await comeBack(view), text('first', 'one two'))
    await follow(view)

    expect(editorText(await comeBack(view))).toBe(text('first', 'one two'))
    replaceText(await editor(), text('first', 'one two three'))
    sent = []
    online()

    await waitFor(async () => {
      expect(await stored()).toBe(text('first', 'one two three'))
    })
    expect(sent).toEqual([text('first', 'one two three')])
    expect(asked()).toBeNull()
  })

  it('still merges what another device really changed meanwhile', async () => {
    const view = await open()
    const saves = holdRequests(server, new RegExp(`^PUT .*${key}`))
    replaceText(await editor(), text('first', 'mine'))
    await follow(view)
    await saves.fail()
    await api.saveNote(kind, key, text('theirs', 'last'), kind === 'note' ? 2 : 1)

    replaceText(await comeBack(view), text('first', 'mine too'))

    await waitFor(
      async () => {
        expect(await stored()).toBe(text('theirs', 'mine too'))
      },
      { timeout: 3000 },
    )
    await waitFor(async () => {
      expect(editorText(await editor())).toBe(text('theirs', 'mine too'))
    })
    expect(asked()).toBeNull()
  })

  it('still asks when another device really changed the same line meanwhile', async () => {
    const view = await open()
    const saves = holdRequests(server, new RegExp(`^PUT .*${key}`))
    replaceText(await editor(), text('first', 'mine'))
    await follow(view)
    await saves.fail()
    await api.saveNote(kind, key, text('first', 'theirs'), kind === 'note' ? 2 : 1)

    replaceText(await comeBack(view), text('first', 'mine too'))

    const group = await screen.findByRole('group', { name: CONFLICT }, { timeout: 3000 })
    expect(within(group).getByRole('radio', { name: /Keep mine/ })).toHaveAccessibleDescription(
      'mine too',
    )
    expect(await stored()).toBe(text('first', 'theirs'))
  })

  it('shows a conflict again that is still to be decided, and saves the decision', async () => {
    const view = await open()
    await api.saveNote(kind, key, text('first', 'theirs'), kind === 'note' ? 2 : 1)
    replaceText(await editor(), text('first', 'mine'))
    await screen.findByRole('group', { name: CONFLICT }, { timeout: 3000 })

    await view.user.click(screen.getByRole('radio', { name: /Keep mine/ }))
    // Back or Forward, whichever leads to the other note from here.
    const away = kind === 'note' ? 1 : -1
    await act(() => view.router.navigate(away))
    await screen.findByRole('textbox', { name: 'Apps' })
    expect(asked()).toBeNull()
    await act(() => view.router.navigate(-away))

    const group = await screen.findByRole('group', { name: CONFLICT })
    expect(within(group).getByRole('radio', { name: /Keep mine/ })).toBeChecked()
    await view.user.click(within(group).getByRole('button', { name: 'Save page' }))
    await waitFor(async () => {
      expect(await stored()).toBe(text('first', 'mine'))
    })
    expect(editorText(await editor())).toBe(text('first', 'mine'))
  })

  describe('when the server merges the save with a change from another device', () => {
    const THEIRS = text('first THEIRS', 'last')

    /** "mine" is on its way and "THEIRS" is there before it. */
    const saveUnderWay = async (view: View) => {
      const saves = holdRequests(server, new RegExp(`^PUT .*${key}`))
      replaceText(await editor(), text('first', 'mine'))
      await waitFor(
        () => {
          expect(saves.count()).toBe(1)
        },
        { timeout: 2000 },
      )
      await api.saveNote(kind, key, THEIRS, kind === 'note' ? 2 : 1)
      return { view, saves }
    }
    const savedAs = (content: string) =>
      waitFor(
        async () => {
          expect(await stored()).toBe(content)
        },
        { timeout: 3000 },
      )

    it('keeps that when one leaves, comes back and types on before the answer', async () => {
      const { view, saves } = await saveUnderWay(await open())
      await follow(view)
      typeInto(await comeBack(view), ' too')

      await saves.release()

      await savedAs(text('first THEIRS', 'mine too'))
      expect(editorText(await editor())).toBe(text('first THEIRS', 'mine too'))
      expect(asked()).toBeNull()
    })

    it('keeps that when one types on, with the cursor, and undo takes back only that', async () => {
      const { saves } = await saveUnderWay(await open())
      const box = await editor()
      typeInto(box, ' too')
      placeCursor(box, editorText(box).length - 4)

      await saves.release()

      await savedAs(text('first THEIRS', 'mine too'))
      expect(editorText(box)).toBe(text('first THEIRS', 'mine too'))
      expect(cursorPosition(box)).toBe(editorText(box).length - 4)
      undoIn(box)
      expect(editorText(box)).toContain('first THEIRS')
      expect(editorText(box)).not.toContain('too')
      await savedAs(editorText(box))
    })
  })
})
