import { ROOT_NOTE, layoutOf } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { editorText, replaceText } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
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
  let settings: ReturnType<typeof settingsWithLayout>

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
    settings = settingsWithLayout(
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
      if (input === '/api/auth/login') return logIn(init)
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

  /** Until it is answered, nobody is signed in. */
  const logIn = async (init: RequestInit | undefined) => {
    const response = await real('/api/auth/login', init)
    if (response.ok) signedInAs = (JSON.parse(init?.body as string) as { email: string }).email
    return response
  }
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

  it('goes on with the text while the first try after signing in fails too', async () => {
    const { user } = await open()
    await expire()
    replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'one and old')
    await later(800)
    await signInScreen()
    const saves = holdRequests(server, /^PUT /)

    await signIn(user, ME)

    const plan = await screen.findByRole('textbox', { name: 'Plan' })
    expect(editorText(plan)).toBe('one and old')
    replaceText(plan, 'one and new')
    sent = []
    await saves.fail()
    await later(60_000)

    expect(sent.map(({ body }) => (body as { content: string }).content)).toEqual(['one and new'])
    expect((await stored()).content).toBe('one and new')
    expect(screen.queryByRole('group', { name: /also changed on another/ })).toBeNull()
  })

  it('shows by itself that nobody is signed in, and saves the text once the account is back', async () => {
    const { user } = await open()
    await expire()
    replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'one and two')
    await later(800)

    await screen.findByRole('button', { name: 'Sign in' })

    expect(screen.queryByRole('textbox', { name: DAY })).not.toBeInTheDocument()
    expect(warnsOnClosing()).toBe(true)
    await signIn(user, ME)
    await waitFor(async () => {
      expect((await stored()).content).toBe('one and two')
    })
  })

  it('asks who is signed in once for many refusals, and not again when it knows', async () => {
    const { user } = await open()
    await expire()
    const questions = holdRequests(server, /^GET .*auth.state/)
    replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'one and two')
    await typeTitle('Mine alone')
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    // The tries of both saves and of the live updates are refused meanwhile.
    await later(12_000)
    expect(sent.length).toBeGreaterThan(3)
    expect(questions.count()).toBe(1)
    const asked = vi.fn()
    server.fetch = ((through) => (input, init) => {
      if (input === '/api/auth/state') asked()
      return through(input, init)
    })(server.fetch)

    await questions.release()
    await screen.findByRole('button', { name: 'Sign in' })
    sent = []
    await later(120_000)

    expect(sent.length).toBeGreaterThan(1)
    expect(asked).not.toHaveBeenCalled()

    await signIn(user, ME)
    await waitFor(async () => {
      expect(await stored()).toEqual({ title: 'Mine alone', content: 'one and two' })
    })
  })

  it('leaves a template being written on screen, as it would be lost, until it is saved', async () => {
    const { user } = renderApp(server, '/day/2026-10-26/settings/templates/day')
    replaceText(await screen.findByRole('textbox', { name: 'Day template' }), '## Mine')
    await expire()
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await later(12_000)
    expect(editorText(screen.getByRole('textbox', { name: 'Day template' }))).toBe('## Mine')

    // Signed in again in another tab.
    await new Api(real).login({ email: ME, password: PASSWORD })
    await user.click(screen.getByRole('button', { name: /^Save and apply from/ }))

    await waitFor(async () => {
      expect((await new Api(real).template('day'))?.content).toBe('## Mine')
    })
    await expire()
    await later(12_000)
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeVisible()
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

  describe('and whose answers come once another account is signed in', () => {
    /** What the other account has on the same pages. */
    beforeEach(async () => {
      const api = new Api(real)
      await api.logout()
      await api.login({ email: OTHER, password: PASSWORD })
      await api.saveSettings(settings)
      await api.createNote({ key: PLAN, title: 'Theirs', parentKey: ROOT_NOTE })
      await api.saveNote('note', PLAN, 'their text', 1)
      await api.saveNote('day', '2026-10-26', 'their day', 0)
      await api.logout()
      await api.login({ email: ME, password: PASSWORD })
    })

    const theirPages = async () => {
      expect(await title()).toHaveValue('Theirs')
      expect(editorText(await screen.findByRole('textbox', { name: 'Theirs' }))).toBe('their text')
      expect(editorText(await screen.findByRole('textbox', { name: DAY }))).toBe('their day')
    }
    /** Lets what `matches` go unanswered, does `change`, and answers as the other one is there. */
    const answerLate = async (matches: RegExp, change: () => void | Promise<void>) => {
      const { user } = await open()
      const answers = holdRequests(server, matches, 'answer')
      await change()
      await later(800)
      await waitFor(() => {
        expect(answers.count()).toBe(1)
      })
      await expire()
      await signInScreen()
      await signIn(user, OTHER)
      await waitFor(theirPages)

      await answers.release()
      await later(100)
    }

    it.each([
      [
        'the text of a day',
        /^PUT .*day/,
        async () => {
          // Often enough to be newer than what the other account has.
          for (const text of ['one', 'two', 'three']) {
            await new Api(real).saveNote(
              'day',
              '2026-10-26',
              text,
              ['one', 'two', 'three'].indexOf(text),
            )
          }
          replaceText(await screen.findByRole('textbox', { name: DAY }), 'mine alone')
        },
      ],
      [
        'the text of a note',
        /^PUT .*note/,
        async () => {
          replaceText(await screen.findByRole('textbox', { name: 'Plan' }), 'mine alone')
        },
      ],
      ['a title', /^PATCH /, () => typeTitle('Mine alone')],
    ])('shows it nothing of %s that was being saved', async (_what, matches, change) => {
      await answerLate(matches, change)

      await theirPages()
      expect(within(document.body).queryByText(/mine alone/i)).not.toBeInTheDocument()
    })

    it('shows it nothing of the notes that were being read', async () => {
      const { user } = await open()
      await new Api(real).updateNote(PLAN, { title: 'Mine alone' })
      const answers = holdRequests(server, /^GET .*(tree|note.PLAN)/, 'answer')
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
      await later(100)
      await waitFor(() => {
        expect(answers.count()).toBeGreaterThan(0)
      })
      await expire()
      await signInScreen()
      await signIn(user, OTHER)

      await answers.release()

      await waitFor(theirPages)
      expect(within(document.body).queryByText(/mine alone/i)).not.toBeInTheDocument()
    })

    it('makes room for one signed in from another tab, and goes on once its own is back', async () => {
      await open()
      const inOtherTab = new Api(real)
      const signedInThere = async (email: string) => {
        await inOtherTab.logout()
        await inOtherTab.login({ email, password: PASSWORD })
        signedInAs = email
        act(() => {
          window.dispatchEvent(new Event('offline'))
          window.dispatchEvent(new Event('online'))
        })
      }
      await inOtherTab.saveNote('day', '2026-10-26', 'my day', 0)
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
      await waitFor(() => {
        expect(editorText(screen.getByRole('textbox', { name: DAY }))).toBe('my day')
      })
      await inOtherTab.logout()
      await typeTitle('Mine alone')
      replaceText(await screen.findByRole('textbox', { name: 'Mine alone' }), 'my text')
      await later(800)

      await signedInThere(OTHER)

      await waitFor(theirPages)
      // What was sent before the tab knew was in the first one's name, and refused.
      sent = []
      for (const mine of [/mine alone/i, /my text/, /my day/, /could not be loaded/]) {
        expect(document.body).not.toHaveTextContent(mine)
        expect(screen.queryByDisplayValue(mine)).not.toBeInTheDocument()
      }
      expect(warnsOnClosing()).toBe(false)
      await later(60_000)
      expect(sent).toEqual([])
      expect(await inOtherTab.getNote('note', PLAN)).toMatchObject({
        title: 'Theirs',
        content: 'their text',
      })
      await theirPages()

      await signedInThere(ME)

      await waitFor(async () => {
        expect(await title()).toHaveValue('Mine alone')
        expect(editorText(await screen.findByRole('textbox', { name: 'Mine alone' }))).toBe(
          'my text',
        )
      })
      await waitFor(async () => {
        expect(await inOtherTab.getNote('note', PLAN)).toMatchObject({
          title: 'Mine alone',
          content: 'my text',
        })
      })
    })

    it('makes room by itself for one signed in from another tab', async () => {
      await open()
      await expire()
      await new Api(real).login({ email: OTHER, password: PASSWORD })

      await later(6000)

      await waitFor(theirPages)
    })

    it('does not take it back from a note that could not be made', async () => {
      const { user, router } = await open()
      const making = holdRequests(server, /^POST .*notes/)
      await user.click(screen.getByRole('button', { name: 'New note here' }))
      await waitFor(() => {
        expect(making.count()).toBe(1)
      })
      await expire()
      await signInScreen()
      // Its browser has not found out yet that it has no such note.
      const reading = holdRequests(server, /^GET .*notes.(tree|note)/)
      await signIn(user, OTHER)
      await later(100)
      const at = router.state.location.key

      await making.fail()
      await later(100)

      expect(router.state.location.key).toBe(at)
      await reading.release()
    })
  })

  it('reads again what changed elsewhere until the same account was back', async () => {
    const { user } = await open()
    await expire()
    await signInScreen()
    const elsewhere = new Api(real)
    await elsewhere.login({ email: ME, password: PASSWORD })
    await elsewhere.saveNote('note', PLAN, 'changed elsewhere', 2)
    await elsewhere.logout()
    const reading = holdRequests(server, /^GET .*notes.note/)

    await signIn(user, ME)

    await later(100)
    expect(reading.count()).toBeGreaterThan(0)
    for (const page of screen.getAllByRole('textbox')) {
      expect(page).not.toHaveTextContent('one')
    }
    await reading.release()

    await waitFor(() => {
      expect(editorText(screen.getByRole('textbox', { name: 'Plan' }))).toBe('changed elsewhere')
    })
  })
})
