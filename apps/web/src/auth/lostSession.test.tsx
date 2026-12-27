import { ROOT_NOTE, layoutOf } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { editorText, replaceText } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'

const PLAN = '3f2a0000-0000-4000-8000-000000000001'
const DAY = 'Monday, October 26, 2026'
const ME = 'me@example.com'
const OTHER = 'other@example.com'

describe('a login that expires while something is unsaved', () => {
  let server: TestServer
  let real: TestServer['fetch']
  /** The changes that the app sent, with who was signed in. */
  let sent: { by: string; request: string; body: unknown }[]
  let signedInAs: string

  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      shouldAdvanceTime: true,
    })
    server = await startTestServer()
    real = server.fetch
    await server.signup(ME)
    const api = new Api(real)
    await api.setInstanceSettings({ signupOpen: true })
    const settings = settingsWithLayout(
      layoutOf({
        type: 'split',
        id: 'both',
        direction: 'row',
        children: [
          {
            node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
            size: 1,
          },
          { node: { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }, size: 1 },
        ],
      }),
    )
    await server.signup(OTHER)
    await api.logout()
    await api.login({ email: ME, password: PASSWORD })
    await api.saveSettings(settings)
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: ROOT_NOTE })
    await api.saveNote('note', PLAN, 'one', 1)
    localStorage.setItem(
      'agendina.notes',
      JSON.stringify({ [settings.layouts.active.desktop]: PLAN }),
    )
    sent = []
    signedInAs = ME
    server.fetch = (input, init) => {
      const method = init?.method ?? 'GET'
      if (/^\/api\/notes\//.test(input) && method !== 'GET') {
        const body: unknown = JSON.parse(init?.body as string)
        sent.push({ by: signedInAs, request: `${method} ${input}`, body })
      }
      return real(input, init)
    }
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const title = () => screen.findByRole('textbox', { name: 'Title' })
  const typeTitle = async (value: string) => {
    fireEvent.change(await title(), { target: { value } })
  }
  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    await screen.findByRole('textbox', { name: 'Plan' })
    return view
  }
  type User = Awaited<ReturnType<typeof open>>['user']
  /** The server forgets the login; the app does not know yet. */
  const expire = async () => {
    await new Api(real).logout()
    signedInAs = ''
  }
  const signInScreen = async () => {
    act(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    })
    await screen.findByRole('button', { name: 'Sign in' })
  }
  const signIn = async (user: User, email: string) => {
    await user.type(await screen.findByLabelText('Email'), email)
    signedInAs = email
    await user.type(screen.getByLabelText('Password'), `${PASSWORD}{Enter}`)
    await screen.findByRole('textbox', { name: DAY })
  }
  const warnsOnClosing = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  /** Of the note, whoever is signed in. */
  const stored = () =>
    server.db
      .selectFrom('notes')
      .select(['title', 'content'])
      .where('key', '=', PLAN)
      .executeTakeFirstOrThrow()

  it('saves the title once the same account is back', async () => {
    const { user } = await open()
    await expire()
    await typeTitle('Old')
    await later(800)
    await signInScreen()
    expect(warnsOnClosing()).toBe(true)
    expect((await stored()).title).toBe('Plan')

    await signIn(user, ME)

    expect(await title()).toHaveValue('Old')
    await waitFor(async () => {
      expect((await stored()).title).toBe('Old')
    })
    await later(0)
    expect(warnsOnClosing()).toBe(false)
  })

  it('never sends an old title after a newer one', async () => {
    const { user } = await open()
    await expire()
    await typeTitle('Old')
    await later(800)
    await signInScreen()
    // Not saved at once: the first try after signing in fails too.
    server.fetch = ((through) => (input, init) => {
      if (init?.method === 'PATCH' && (init.body as string).includes('Old')) {
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return through(input, init)
    })(server.fetch)
    await signIn(user, ME)
    await screen.findByRole('textbox', { name: 'Old' })
    const through = real
    server.fetch = (input, init) => {
      if (init?.method === 'PATCH') {
        const body: unknown = JSON.parse(init.body as string)
        sent.push({ by: signedInAs, request: 'PATCH', body })
      }
      return through(input, init)
    }
    sent = []

    await typeTitle('Newer')
    await later(60_000)

    expect(sent.map(({ body }) => body)).toEqual([{ title: 'Newer' }])
    expect((await stored()).title).toBe('Newer')
    expect(await title()).toHaveValue('Newer')
  })

  it('sends nothing for another account, nor warns about it, and saves it when its own is back', async () => {
    const { user } = await open()
    await expire()
    await typeTitle('Mine alone')
    replaceText(await screen.findByRole('textbox', { name: 'Mine alone' }), 'my text')
    await later(800)
    await signInScreen()

    await signIn(user, OTHER)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(warnsOnClosing()).toBe(false)
    await later(60_000)

    expect(sent.filter(({ by }) => by === OTHER)).toEqual([])
    expect(await stored()).toEqual({ title: 'Plan', content: 'one' })

    await expire()
    await signInScreen()
    await signIn(user, ME)
    await waitFor(async () => {
      expect(await stored()).toEqual({ title: 'Mine alone', content: 'my text' })
    })
  })

  it('saves the text once the same account is back, and shows it', async () => {
    const { user } = await open()
    await expire()
    replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'one and two')
    await later(800)
    await signInScreen()

    await signIn(user, ME)

    await waitFor(async () => {
      expect((await stored()).content).toBe('one and two')
    })
    await waitFor(async () => {
      expect(editorText(await screen.findByRole('textbox', { name: 'Plan' }))).toBe('one and two')
    })
  })

  it('asks about text that another device changed meanwhile, instead of losing it', async () => {
    const { user } = await open()
    await expire()
    replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'mine')
    await later(800)
    await signInScreen()
    const api = new Api(real)
    await api.login({ email: ME, password: PASSWORD })
    await api.saveNote('note', PLAN, 'theirs', 2)
    await api.logout()

    await signIn(user, ME)

    expect(
      await screen.findByRole('group', { name: 'This page also changed on another device' }),
    ).toBeInTheDocument()
    expect((await stored()).content).toBe('theirs')
  })
})
