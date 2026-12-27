import { ROOT_NOTE, layoutOf } from '@agendina/core'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { writtenIn } from '../editor/focusedEditor.ts'
import { PageDocument } from '../editor/pageDocument.ts'
import { NoteTitleDocument } from '../notes/noteTitle.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { editorText, replaceText } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { Accounts, type Session } from './session.ts'

const PLAN = '3f2a0000-0000-4000-8000-000000000001'
const DAY = 'Monday, October 26, 2026'
const ME = 'me@example.com'
/** In everything written here, so that it can be looked for. */
const MARK = 'secret'

/** Every string in `value`, however deep, with where it is. */
function stringsIn(value: unknown, at: string, seen = new Set<unknown>()): [string, string][] {
  if (typeof value === 'string') return [[at, value]]
  if (typeof value !== 'object' || value === null || seen.has(value)) return []
  if (value instanceof Node || value === window) return []
  seen.add(value)
  const inside: [unknown, unknown][] =
    value instanceof Map
      ? [...(value as Map<unknown, unknown>)]
      : value instanceof Set
        ? [...(value as Set<unknown>)].map((each, i) => [i, each])
        : Object.entries(value)
  return inside.flatMap(([key, each]) => stringsIn(each, `${at}.${String(key)}`, seen))
}

describe('what the tab keeps of an account', () => {
  let server: TestServer
  let api: Api
  let clients: Set<QueryClient>
  let sessions: Set<Session>
  let accounts: Set<Accounts>
  let titles: Set<NoteTitleDocument>
  let pages: Set<PageDocument>
  let entries: unknown[]

  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      shouldAdvanceTime: true,
    })
    clients = new Set()
    sessions = new Set()
    accounts = new Set()
    titles = new Set()
    pages = new Set()
    entries = []
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { mount } = QueryClient.prototype
    vi.spyOn(QueryClient.prototype, 'mount').mockImplementation(function (this: QueryClient) {
      clients.add(this)
      mount.call(this)
    })
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { enter } = Accounts.prototype
    vi.spyOn(Accounts.prototype, 'enter').mockImplementation(function (this: Accounts, ...of) {
      const account = enter.apply(this, of)
      sessions.add(account.session)
      accounts.add(this)
      return account
    })
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { take } = NoteTitleDocument.prototype
    vi.spyOn(NoteTitleDocument.prototype, 'take').mockImplementation(function (
      this: NoteTitleDocument,
      note,
    ) {
      titles.add(this)
      take.call(this, note)
    })
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { open } = PageDocument.prototype
    vi.spyOn(PageDocument.prototype, 'open').mockImplementation(function (this: PageDocument) {
      pages.add(this)
      return open.call(this)
    })

    server = await startTestServer()
    await server.signup(ME)
    api = new Api(server.fetch)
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
    await api.saveSettings(settings)
    await api.createNote({ key: PLAN, title: `Plan ${MARK}`, parentKey: ROOT_NOTE })
    await api.saveNote('note', PLAN, `note ${MARK}`, 1)
    await api.saveNote('day', '2026-10-26', `day ${MARK}`, 0)
    localStorage.setItem(
      'agendina.notes',
      JSON.stringify({ [settings.layouts.active.desktop]: PLAN }),
    )
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    view.router.subscribe(({ location }) => entries.push(location.state))
    await screen.findByRole('textbox', { name: `Plan ${MARK}` })
    await waitFor(() => {
      expect(editorText(screen.getByRole('textbox', { name: DAY }))).toBe(`day ${MARK}`)
    })
    return view
  }
  type User = Awaited<ReturnType<typeof open>>['user']
  const signOut = async (user: User) => {
    await user.keyboard('{Meta>}k{/Meta}')
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'sign out{Enter}')
  }
  const signedOut = () => screen.findByRole('button', { name: 'Sign in' })
  const queries = () =>
    [...clients].flatMap((client) =>
      client
        .getQueryCache()
        .getAll()
        .map(({ queryKey, state }) => ({ queryKey, state })),
    )
  /** Where the tab still has something of the account. */
  const kept = () =>
    [
      ...stringsIn(queries(), 'queries'),
      ...stringsIn(
        [...clients].map((client) =>
          client
            .getMutationCache()
            .getAll()
            .map(({ state }) => state),
        ),
        'mutations',
      ),
      ...stringsIn(sessions, 'sessions'),
      ...stringsIn(titles, 'titles'),
      ...stringsIn(pages, 'pages'),
      ...stringsIn(entries, 'history'),
      ...stringsIn(writtenIn.editor?.state.doc.toString(), 'last editor'),
      ...stringsIn(Object.entries(localStorage), 'localStorage'),
      ...stringsIn(Object.entries(sessionStorage), 'sessionStorage'),
      ...stringsIn(document.body.innerHTML, 'page'),
    ]
      .filter(([, text]) => [MARK, ME, PASSWORD].some((each) => text.includes(each)))
      .map(([at]) => at)
  const nothingIsKept = async () => {
    await later(100)
    expect(clients.size).toBeGreaterThan(1)
    expect(sessions.size).toBeGreaterThan(0)
    expect(titles.size).toBeGreaterThan(0)
    expect(pages.size).toBeGreaterThan(0)
    expect(writtenIn).toEqual({ editor: undefined, title: undefined })
    expect(kept()).toEqual([])
    for (const each of accounts) expect(Object.values(each)).toEqual([new Map()])
    expect(queries().map(({ queryKey }) => queryKey)).toEqual([['auth']])
  }
  const typeTitle = (value: string) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value } })
  }

  it('is nothing once it is signed out', async () => {
    const { user } = await open()
    expect(kept()).not.toEqual([])

    await signOut(user)
    await signedOut()

    await nothingIsKept()
  })

  it('is nothing of the text and the title that were written in last', async () => {
    const { user } = await open()
    act(() => {
      screen.getByRole('textbox', { name: DAY }).focus()
      screen.getByRole('textbox', { name: 'Title' }).focus()
    })
    expect(writtenIn.editor?.state.doc.toString()).toContain(MARK)
    expect(writtenIn.title).toHaveValue(`Plan ${MARK}`)

    await signOut(user)
    await signedOut()

    await nothingIsKept()
  })

  it('is nothing of a password typed to sign in, nor of that account later', async () => {
    await api.logout()
    const { user } = renderApp(server, '/day/2026-10-26')
    await user.type(await screen.findByLabelText('Email'), ME)
    await user.type(screen.getByLabelText('Password'), `${PASSWORD}{Enter}`)
    await screen.findByRole('textbox', { name: `Plan ${MARK}` })
    await later(1100)
    expect(kept().filter((at) => at.startsWith('mutations'))).toEqual([])

    await signOut(user)
    await signedOut()

    await nothingIsKept()
  })

  it.each([
    { form: 'signing in', submit: 'Sign in' },
    { form: 'signing up', submit: 'Create account' },
  ])('is nothing of a password sent by $form, once the form is gone', async ({ form, submit }) => {
    await api.setInstanceSettings({ signupOpen: true })
    await api.logout()
    const { user } = renderApp(server, '/day/2026-10-26')
    if (form === 'signing up') {
      await user.click(await screen.findByRole('button', { name: 'Create an account' }))
      await user.type(screen.getByLabelText('Repeat password'), PASSWORD)
    }
    await user.type(await screen.findByLabelText('Email'), 'nobody@example.com')
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    const inAnotherTab = new Api(server.fetch)
    const requests = holdRequests(server, /^POST /)
    await user.click(screen.getByRole('button', { name: submit }))
    await inAnotherTab.login({ email: ME, password: PASSWORD })
    act(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    })
    await screen.findByRole('textbox', { name: `Plan ${MARK}` })
    // A form still to be answered must not keep the tab busy.
    const timers = vi.spyOn(globalThis, 'setTimeout')
    await later(5000)
    expect(timers.mock.calls.length).toBeLessThan(100)
    timers.mockRestore()

    await requests.fail()
    await later(1100)

    expect(kept().filter((at) => at.startsWith('mutations'))).toEqual([])
  })

  it('is nothing of a conflict and an unsaved title, once their loss was agreed to', async () => {
    const { user } = await open()
    await api.saveNote('note', PLAN, `theirs ${MARK}`, 2)
    replaceText(screen.getByRole('textbox', { name: `Plan ${MARK}` }), `mine ${MARK}`)
    await screen.findByRole('group', { name: 'This page also changed on another device' })
    const saves = holdRequests(server, /^(PATCH|PUT) /)
    typeTitle(`Unsaved ${MARK}`)
    replaceText(screen.getByRole('textbox', { name: DAY }), `unsaved ${MARK}`)
    await later(1000)
    const savers = [...sessions].flatMap(({ pages }) => [...pages])
    expect(savers.filter((saver) => saver.unsaved())).toHaveLength(2)

    await signOut(user)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Sign out/ }),
    )
    await later(10_000)
    await user.click(
      within(
        await screen.findByRole('alertdialog', { name: 'Sign out without saving?' }),
      ).getByRole('button', { name: /^Sign out/ }),
    )
    await later(10_000)
    await signedOut()
    await nothingIsKept()

    await saves.release()
    await later(60_000)
    await nothingIsKept()
    // It would try again, and keep the text until then.
    expect(savers.find(({ page }) => page.startsWith('day/'))?.unsaved()).toBe(false)
  })

  it('is nothing of what was being read', async () => {
    const { user } = await open()
    await api.saveNote('note', PLAN, `newer ${MARK}`, 2)
    const reads = holdRequests(server, /^GET .*notes/, 'answer')
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => {
      expect(reads.count()).toBeGreaterThan(0)
    })

    await signOut(user)
    await signedOut()
    await reads.release()

    await nothingIsKept()
  })

  it('is nothing of a save that is answered with a conflict afterwards', async () => {
    const { user } = await open()
    await api.saveNote('note', PLAN, `theirs ${MARK}`, 2)
    const saves = holdRequests(server, /^PUT /, 'answer')
    replaceText(screen.getByRole('textbox', { name: `Plan ${MARK}` }), `mine ${MARK}`)
    await later(1000)
    await waitFor(() => {
      expect(saves.count()).toBe(1)
    })
    await signOut(user)
    await later(10_000)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Sign out/ }),
    )
    await later(10_000)
    await signedOut()

    await saves.release()

    await nothingIsKept()
  })

  it('is nothing of a save that fails afterwards', async () => {
    const { user } = await open()
    const saves = holdRequests(server, /^PUT /)
    replaceText(screen.getByRole('textbox', { name: DAY }), `mine ${MARK}`)
    await later(1000)
    await waitFor(() => {
      expect(saves.count()).toBe(1)
    })
    await signOut(user)
    await later(10_000)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Sign out/ }),
    )
    await later(10_000)
    await signedOut()

    await saves.fail()

    await nothingIsKept()
  })

  it('is all there when signing out failed', async () => {
    const { user } = await open()
    await api.saveNote('note', PLAN, `theirs ${MARK}`, 2)
    replaceText(screen.getByRole('textbox', { name: `Plan ${MARK}` }), `mine ${MARK}`)
    await screen.findByRole('group', { name: 'This page also changed on another device' })
    const before = queries().map(({ queryKey }) => queryKey)
    const logout = holdRequests(server, /^POST .*logout/)

    await signOut(user)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Sign out/ }),
    )
    await waitFor(() => {
      expect(logout.count()).toBe(1)
    })
    await logout.fail()

    expect(await screen.findByText(/could not sign out/i)).toBeVisible()
    expect(queries().map(({ queryKey }) => queryKey)).toEqual(expect.arrayContaining(before))
    expect(
      screen.getByRole('group', { name: 'This page also changed on another device' }),
    ).toBeVisible()
    expect(editorText(screen.getByRole('textbox', { name: DAY }))).toBe(`day ${MARK}`)
    typeTitle(`Still saved ${MARK}`)
    await later(1000)
    await waitFor(async () => {
      expect((await api.getNote('note', PLAN))?.title).toBe(`Still saved ${MARK}`)
    })
  })

  it('is what was unsaved when its login was only lost', async () => {
    await open()
    await api.logout()
    typeTitle(`Unsaved ${MARK}`)
    await later(1000)
    act(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    })
    await signedOut()

    expect(kept().some((at) => at.startsWith('sessions'))).toBe(true)
  })
})
