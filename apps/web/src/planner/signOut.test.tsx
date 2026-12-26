import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, replaceText, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'

const TODAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, November 10, 2026'
const DAY = '2026-10-26'
const ME = 'me@example.com'
const OTHER = 'other@example.com'
const QUESTION = 'Sign out without saving?'

/** What becomes of a page's save. */
type Saves = 'arrive' | 'fail' | 'hang'

describe('signing out with text not saved yet', () => {
  let server: TestServer
  let real: TestServer['fetch']
  let saves: Saves
  /** The saves of pages sent, arrived or not. */
  let sent: number
  let holdLogout: Promise<void>
  let logoutAsked: boolean

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    localStorage.clear()
    server = await startTestServer()
    await server.signup()
    await post('/api/admin/settings', { signupOpen: true }, 'PUT')
    await server.signup(OTHER)
    await signInAs(ME)
    real = server.fetch
    saves = 'arrive'
    sent = 0
    holdLogout = Promise.resolve()
    logoutAsked = false
    server.fetch = async (input, init) => {
      if (input === '/api/auth/logout') {
        logoutAsked = true
        await holdLogout
      }
      if (init?.method === 'PUT' && input.startsWith('/api/notes/')) {
        sent += 1
        if (saves === 'fail') return Response.json({ error: 'unavailable' }, { status: 503 })
        if (saves === 'hang') return new Promise<Response>(() => undefined)
      }
      return real(input, init)
    }
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.close()
  })

  function post(path: string, body: unknown, method = 'POST') {
    return server.fetch(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  /** Signs in outside the app, as in another tab: the cookie is shared. */
  async function signInAs(email: string) {
    await post('/api/auth/logout', {})
    await post('/api/auth/login', { email, password: PASSWORD })
  }

  const later = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))

  /** What `email` has on a day page, read without disturbing who the app is signed in as. */
  const stored = async (email: string, day = DAY) => {
    const user = await server.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', email)
      .executeTakeFirstOrThrow()
    const note = await server.db
      .selectFrom('notes')
      .select('content')
      .where('user_id', '=', user.id)
      .where('kind', '=', 'day')
      .where('key', '=', day)
      .executeTakeFirst()
    return note?.content
  }

  const open = async (path = `/day/${DAY}`) => {
    const view = renderApp(server, path)
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    return { ...view, textbox }
  }
  type View = Awaited<ReturnType<typeof open>>

  const signOut = async ({ user }: View) => {
    await user.keyboard('{Meta>}k{/Meta}')
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'sign out{Enter}')
  }

  const signInHere = async ({ user }: View, email: string) => {
    await user.type(await screen.findByLabelText('Email'), email)
    await user.type(screen.getByLabelText('Password'), `${PASSWORD}{Enter}`)
    return screen.findByRole('textbox', { name: TODAY })
  }

  const question = () => screen.findByRole('alertdialog', { name: QUESTION })
  const signedOut = () => screen.findByRole('button', { name: 'Sign in' })

  it('saves what was typed a moment before, without asking', async () => {
    const view = await open()

    typeInto(view.textbox, 'typed just now')
    await signOut(view)

    await signedOut()
    expect(await stored(ME)).toBe('typed just now')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('never gives it to who signs in next in the same tab', async () => {
    const view = await open()

    typeInto(view.textbox, 'mine alone')
    await signOut(view)
    const theirs = await signInHere(view, OTHER)
    await later(60)

    expect(await stored(OTHER)).toBeUndefined()
    expect(editorText(theirs)).toBe('')
  })

  it('asks when it cannot be saved, and keeps it and its retries on Stay', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'not saved yet')

    await signOut(view)

    const dialog = await question()
    expect(dialog).toHaveAccessibleDescription(
      'Text on 1 page is not saved yet. If you sign out, it will be lost.',
    )
    expect(screen.getByRole('button', { name: 'Stay' })).toHaveFocus()
    await view.user.click(screen.getByRole('button', { name: 'Stay' }))
    expect(editorText(view.textbox)).toBe('not saved yet')
    saves = 'arrive'
    await later(60)
    expect(await stored(ME)).toBe('not saved yet')
    expect((await new Api(real).authState()).user?.email).toBe(ME)
  })

  it('drops it on Sign out, and sends nothing of it afterwards', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'given up')
    await signOut(view)
    await question()

    await view.user.click(screen.getByRole('button', { name: 'Sign out' }))

    await signedOut()
    const before = sent
    const theirs = await signInHere(view, OTHER)
    saves = 'arrive'
    await later(120)
    expect(sent).toBe(before)
    expect(await stored(OTHER)).toBeUndefined()
    expect(await stored(ME)).toBeUndefined()
    expect(editorText(theirs)).toBe('')
  })

  it('sends nothing while signing out is under way', async () => {
    saves = 'fail'
    let answer: () => void = () => undefined
    holdLogout = new Promise((resolve) => {
      answer = resolve
    })
    const view = await open()
    typeInto(view.textbox, 'given up')
    await signOut(view)
    await question()
    logoutAsked = false
    await view.user.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => {
      expect(logoutAsked).toBe(true)
    })
    const before = sent

    saves = 'arrive'
    await later(120)

    expect(sent).toBe(before)
    answer()
    await signedOut()
  })

  it('goes on retrying when signing out itself fails', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'still here')
    await signOut(view)
    await question()
    server.setOffline(true)
    const offline = server.fetch
    server.fetch = async (input, init) => {
      if (input === '/api/auth/logout') throw new TypeError('Failed to fetch')
      return offline(input, init)
    }
    await view.user.click(screen.getByRole('button', { name: 'Sign out' }))
    await later(1)
    server.setOffline(false)
    saves = 'arrive'

    await later(60)

    expect(await stored(ME)).toBe('still here')
  })

  it('saves a page left behind that is still being retried', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'left behind')
    await later(1)
    await view.router.navigate('/day/2026-11-10')
    await screen.findByRole('textbox', { name: TUESDAY })
    saves = 'arrive'

    await signOut(view)

    await signedOut()
    expect(await stored(ME)).toBe('left behind')
  })

  it('asks about a page left behind that cannot be saved', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'left behind')
    await view.router.navigate('/day/2026-11-10')
    typeInto(await screen.findByRole('textbox', { name: TUESDAY }), 'and here')

    await signOut(view)

    expect(await question()).toHaveAccessibleDescription(
      'Text on 2 pages is not saved yet. If you sign out, it will be lost.',
    )
  })

  it('asks after ten seconds of a save with no answer', async () => {
    saves = 'hang'
    const view = await open()
    typeInto(view.textbox, 'on its way')
    await later(1)

    await signOut(view)
    await later(5)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await later(6)

    await question()
  })

  it('asks the conflict question when the save turns into a conflict', async () => {
    const api = new Api(real)
    await api.saveNote('day', DAY, 'a\nb\nc', 0)
    const view = await open()
    await waitFor(() => {
      expect(editorText(view.textbox)).toBe('a\nb\nc')
    })
    await api.saveNote('day', DAY, 'a\nB-other\nc', 1)

    replaceText(view.textbox, 'a\nB-mine\nc')
    await signOut(view)

    await screen.findByRole('alertdialog', { name: 'Sign out without deciding?' })
    await view.user.click(screen.getByRole('button', { name: 'Stay' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'This page also changed on another device' }),
    ).toBeInTheDocument()

    await signOut(view)
    await view.user.click(screen.getByRole('button', { name: 'Sign out' }))
    await signedOut()
    expect(await stored(ME)).toBe('a\nB-other\nc')
  })

  it('asks about the text before it asks about a template, one question at a time', async () => {
    saves = 'fail'
    const view = await open()
    typeInto(view.textbox, 'not saved yet')
    await view.user.click(screen.getByRole('button', { name: 'Settings' }))
    await view.user.click(screen.getByRole('link', { name: 'Templates' }))
    replaceText(await screen.findByRole('textbox', { name: /template$/ }), 'changed')
    await view.user.click(screen.getByRole('link', { name: 'General' }))
    await view.user.click(screen.getByRole('button', { name: 'Keep editing' }))
    await view.user.click(screen.getByRole('button', { name: 'Sign out' }))

    const dialog = await question()
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
    await view.user.click(within(dialog).getByRole('button', { name: 'Sign out' }))

    await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
    await view.user.click(screen.getByRole('button', { name: 'Leave without saving' }))
    await signedOut()
  })

  describe('a session that ends by itself', () => {
    it('keeps the text from the account another tab signed in to', async () => {
      const view = await open()
      typeInto(view.textbox, 'mine alone')
      await signInAs(OTHER)

      await later(60)

      expect(await stored(OTHER)).toBeUndefined()
      expect(editorText(view.textbox)).toBe('mine alone')
      // Delivered when its own account is back.
      await signInAs(ME)
      await later(60)
      expect(await stored(ME)).toBe('mine alone')
    })

    it('shows the next account in this tab nothing of the last one', async () => {
      const api = new Api(real)
      await api.saveNote('day', DAY, 'mine alone', 0)
      const view = await open()
      await waitFor(() => {
        expect(editorText(view.textbox)).toBe('mine alone')
      })
      await post('/api/auth/logout', {})
      await act(async () => {
        window.dispatchEvent(new Event('offline'))
        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(100)
      })

      const theirs = await signInHere(view, OTHER)

      expect(editorText(theirs)).toBe('')
      await later(5)
      expect(editorText(theirs)).toBe('')
    })
  })
})
