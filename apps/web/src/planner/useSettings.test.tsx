import {
  OPEN_PLANNER,
  deleteLayout,
  renameLayout,
  saveEditedLayout,
  type Layouts,
} from '@agendina/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { holdRequests, holdSaves } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'

describe('a setting changed while another is being saved', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  it.each([
    ['arrives', true],
    ['fails', false],
  ])('is sent after it, when the first save %s', async (_how, arrives) => {
    const saves = holdSaves(server)
    const { user } = renderApp(server, '/day/2026-10-26/settings/general')
    const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
    await screen.findByRole('combobox', { name: 'Week starts on' })

    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(saves.sent).toHaveLength(1)
    })
    await user.selectOptions(firstDay(), 'Saturday')
    // Longer than a change waits before it is sent: one request at a time, so that the older
    // cannot arrive last.
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(saves.sent).toHaveLength(1)

    await saves.release(arrives)
    await waitFor(() => {
      expect(saves.sent).toHaveLength(2)
    })
    await saves.release()

    await waitFor(async () => {
      expect((await api.settings()).weekRule.firstDay).toBe(6)
    })
    expect(firstDay()).toHaveDisplayValue('Saturday')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('a settings request that is never answered', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    // The time limit is waited for on this clock, not on the real one.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.close()
  })

  const later = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
  const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
  const storedFirstDay = async () => (await api.settings()).weekRule.firstDay

  const openGeneral = async () => {
    const saves = holdSaves(server)
    const view = renderApp(server, '/day/2026-10-26/settings/general')
    await screen.findByRole('combobox', { name: 'Week starts on' })
    const sent = (count: number) =>
      waitFor(() => {
        expect(saves.sent).toHaveLength(count)
      })
    return { ...view, saves, sent }
  }

  it('is given up after ten seconds: the message shows, and the change is sent again', async () => {
    const { user, saves, sent } = await openGeneral()
    await user.selectOptions(firstDay(), 'Sunday')
    await sent(1)

    await later(8)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await later(3)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await later(5)
    await sent(2)
    await saves.release()
    await waitFor(async () => {
      expect(await storedFirstDay()).toBe(7)
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('has the ten seconds together with reading them first', async () => {
    const { user, saves, sent } = await openGeneral()
    const reads = holdRequests(server, /^GET \/api\/settings$/)
    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(reads.count()).toBe(1)
    })
    await later(6)
    await reads.release()
    await sent(1)

    await later(5)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await later(5)
    await sent(2)
    await saves.release()
    await waitFor(async () => {
      expect(await storedFirstDay()).toBe(7)
    })
  })

  it.each([
    ['a setting', 'General'],
    ['a layout', 'Layout'],
  ])('is not followed by %s when reading was given up', async (_what, category) => {
    const { user, saves, sent } = await openGeneral()
    if (category === 'Layout') {
      await user.click(screen.getByRole('link', { name: 'Layout' }))
      await user.click(screen.getByRole('button', { name: 'New layout' }))
      await screen.findByRole('textbox', { name: 'Layout' })
    }
    const reads = holdRequests(server, /^GET \/api\/settings$/)
    if (category === 'Layout') await user.click(screen.getByRole('button', { name: 'Save layout' }))
    else await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(reads.count()).toBe(1)
    })
    await later(11)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await reads.release()
    expect(saves.sent).toHaveLength(0)

    // The editor waits to be asked again.
    if (category === 'Layout') return
    await later(5)
    await sent(1)
    await saves.release()
  })

  it('does not arrive any more once the editor said that the layout was not saved', async () => {
    const { user, saves, sent } = await openGeneral()
    await user.click(screen.getByRole('link', { name: 'Layout' }))
    await user.click(screen.getByRole('button', { name: 'New layout' }))
    await user.click(await screen.findByRole('button', { name: 'Save layout' }))
    await sent(1)
    await later(11)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await saves.release()

    expect((await api.settings()).layouts.custom).toEqual([])
  })

  it('is given up too when it was sent as the page was hidden', async () => {
    const { user, saves, sent } = await openGeneral()
    await user.selectOptions(firstDay(), 'Sunday')
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await sent(1)
    await user.selectOptions(firstDay(), 'Saturday')

    await later(11)

    await sent(2)
    await saves.release()
    await waitFor(async () => {
      expect(await storedFirstDay()).toBe(6)
    })
  })

  it('lets a later change be sent, which is the one stored', async () => {
    const { user, saves, sent } = await openGeneral()
    await user.selectOptions(firstDay(), 'Sunday')
    await sent(1)
    await saves.deliverWithoutAnswer()
    await user.selectOptions(firstDay(), 'Saturday')

    await later(11)

    await sent(2)
    await saves.release()
    await waitFor(async () => {
      expect(await storedFirstDay()).toBe(6)
    })
    expect(firstDay()).toHaveDisplayValue('Saturday')
  })

  it('does not hold up signing out', async () => {
    const { user, sent } = await openGeneral()
    await user.selectOptions(firstDay(), 'Sunday')
    await sent(1)
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    // Given up once, and once more the last try before signing out.
    await later(11)
    await later(11)

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('does not pile up retries for signing out to wait behind', async () => {
    const { user, sent } = await openGeneral()
    await user.selectOptions(firstDay(), 'Sunday')
    await sent(1)
    // Two minutes, a step at a time as they pass: each request is given up, and tried again.
    for (let i = 0; i < 12; i++) await later(10)
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    await later(21)

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })
})

describe('the page hidden and shown again while settings are being saved', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
  // Longer than a change waits before it is sent.
  const due = () => new Promise((resolve) => setTimeout(resolve, 600))

  const openGeneral = async () => {
    const saves = holdSaves(server)
    const view = renderApp(server, '/day/2026-10-26/settings/general')
    await screen.findByRole('combobox', { name: 'Week starts on' })
    return { ...view, saves }
  }

  it.each([
    ['another save is under way', true],
    ['nothing else is under way', false],
  ])('stores the newest change, when %s', async (_when, busy) => {
    const { user, saves } = await openGeneral()
    if (busy) {
      await user.selectOptions(firstDay(), 'Sunday')
      await due()
    }
    await user.selectOptions(firstDay(), 'Saturday')
    if (busy) await due()
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await user.selectOptions(firstDay(), 'Monday')
    await due()
    // Nothing is sent behind the one the hidden page sent: it could arrive first.
    expect(saves.sent).toHaveLength(busy ? 2 : 1)

    for (let i = 0; i < 6; i++) await saves.release()

    await waitFor(async () => {
      expect((await api.settings()).weekRule.firstDay).toBe(1)
    })
    expect(firstDay()).toHaveDisplayValue('Monday')
    expect(saves.sent.at(-1)).toMatchObject({ weekRule: { firstDay: 1 } })
  })
})

describe('the settings sent as the page is hidden', () => {
  let server: TestServer
  let api: Api
  let real: TestServer['fetch']

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    real = server.fetch
    api = new Api(real)
  })

  afterEach(async () => {
    await server.close()
  })

  const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
  const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)))

  it('are not sent over what another device stored before the answer came', async () => {
    let answer: () => void = () => undefined
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    let arrived = 0
    server.fetch = async (input, init) => {
      const response = await real(input, init)
      if (input === '/api/settings' && init?.method === 'PUT') {
        arrived += 1
        await answered
      }
      return response
    }
    const { user } = renderApp(server, '/day/2026-10-26/settings/general')
    await screen.findByRole('combobox', { name: 'Week starts on' })
    await user.selectOptions(firstDay(), 'Sunday')
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    await waitFor(() => {
      expect(arrived).toBe(1)
    })
    const settings = await api.settings()
    await api.saveSettings({ ...settings, weekRule: { ...settings.weekRule, firstDay: 6 } })

    answer()
    await wait()
    await wait()

    expect((await api.settings()).weekRule.firstDay).toBe(6)
    expect(arrived).toBe(1)
  })

  it('are sent again in turn when that request failed', async () => {
    const saves = holdSaves(server)
    const { user } = renderApp(server, '/day/2026-10-26/settings/general')
    await screen.findByRole('combobox', { name: 'Week starts on' })
    await user.selectOptions(firstDay(), 'Sunday')
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })

    await saves.release(false)

    await waitFor(() => {
      expect(saves.sent).toHaveLength(2)
    })
    await saves.release()
    await waitFor(async () => {
      expect((await api.settings()).weekRule.firstDay).toBe(7)
    })
  })

  it('are never stored in the account of who signs in after a sign-out', async () => {
    const post = (path: string, body: unknown, method = 'POST') =>
      server.fetch(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    await post('/api/admin/settings', { signupOpen: true }, 'PUT')
    await server.signup('other@example.com')
    await post('/api/auth/logout', {})
    await post('/api/auth/login', { email: 'me@example.com', password: PASSWORD })
    const saves = holdSaves(server)
    const { user } = renderApp(server, '/day/2026-10-26/settings/general')
    await screen.findByRole('combobox', { name: 'Week starts on' })
    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(saves.sent).toHaveLength(1)
    })
    await saves.release(false)

    // The last try before signing out fails too.
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => {
      expect(saves.sent).toHaveLength(2)
    })
    await saves.release(false)
    await user.type(await screen.findByLabelText('Email'), 'other@example.com')
    await user.type(screen.getByLabelText('Password'), `${PASSWORD}{Enter}`)
    await screen.findByRole('navigation', { name: 'Settings' })
    // What was sent on the way out never arrives; nothing is to follow it.
    await saves.release(false)
    for (let i = 0; i < 3; i++) await saves.release()
    await wait()

    expect((await new Api(server.fetch).settings()).weekRule.firstDay).toBe(1)
  })
})

describe('settings changed on another device while the planner is open', () => {
  let server: TestServer
  /** The other device, straight to the server. */
  let api: Api
  let real: TestServer['fetch']
  let reads: number

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    real = server.fetch
    reads = 0
    server.fetch = (input, init) => {
      if (input === '/api/settings' && (init?.method ?? 'GET') === 'GET') reads += 1
      return real(input, init)
    }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await server.close()
  })

  const linkedFrom = () => screen.getByRole('switch', { name: 'Show Linked from' })
  const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
  const wait = (ms = 50) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
  const open = async (at = 'general') => {
    const view = renderApp(server, `/day/2026-10-26/settings/${at}`)
    await screen.findByRole('heading', { name: at === 'general' ? 'General' : 'Layout', level: 2 })
    await wait()
    return view
  }
  const focusWindow = async () => {
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await wait()
  }
  const elsewhere = async (change: (layouts: Layouts) => Layouts, firstDayThere?: 6) => {
    const settings = await api.settings()
    const weekRule = { ...settings.weekRule, firstDay: firstDayThere ?? settings.weekRule.firstDay }
    await api.saveSettings({ ...settings, weekRule, layouts: change(settings.layouts) })
  }
  const add =
    (name: string) =>
    (layouts: Layouts): Layouts =>
      saveEditedLayout(layouts, {
        editing: undefined,
        newId: `id of ${name}`,
        layout: OPEN_PLANNER,
        screen: 'desktop',
        name,
      })
  const storedNames = async () => (await api.settings()).layouts.custom.map(({ name }) => name)
  const layoutCards = () =>
    within(screen.getByRole('list', { name: 'Layouts' }))
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)

  it('keeps a layout saved there when a switch is flipped here', async () => {
    const { user } = await open()
    await elsewhere(add('Theirs'))

    await user.click(linkedFrom())

    await waitFor(async () => {
      expect((await api.settings()).linkedFrom).toBe(false)
    })
    expect(await storedNames()).toEqual(['Theirs'])
    // It is here too by now, without a reload.
    await user.click(screen.getByRole('link', { name: 'Layout' }))
    expect(layoutCards()).toEqual(['Open planner', 'Theirs'])
  })

  it('keeps a layout saved there when one is saved here in the editor', async () => {
    const { user } = await open('layout')
    await user.click(screen.getByRole('button', { name: 'New layout' }))
    const name = await screen.findByRole('textbox', { name: 'Layout' })
    await user.clear(name)
    await user.type(name, 'Mine')
    await elsewhere(add('Theirs'))

    await user.click(screen.getByRole('button', { name: 'Save layout' }))

    await screen.findByRole('list', { name: 'Layouts' })
    expect((await storedNames()).sort()).toEqual(['Mine', 'Theirs'])
    expect(layoutCards().sort()).toEqual(['Mine', 'Open planner', 'Theirs'])
    const { layouts } = await api.settings()
    expect(layouts.custom.find(({ id }) => id === layouts.active.desktop)?.name).toBe('Mine')
    const card = screen.getByRole('heading', { level: 3, name: 'Mine' }).closest('li')
    expect(card).toHaveFocus()
  })

  it('keeps a layout made there in place of a deleted one, which is resized here', async () => {
    await elsewhere(add('Old'))
    const { user } = renderApp(server, '/day/2026-10-26')
    const [separator] = await screen.findAllByRole('separator', { name: 'Resize pages' })
    await elsewhere((layouts) =>
      add('Theirs')(deleteLayout(layouts, layouts.custom[0]?.id ?? 'none')),
    )

    act(() => {
      separator?.focus()
    })
    await user.keyboard('{ArrowRight}{ArrowDown}')

    // Changed here, so it is back.
    await waitFor(async () => {
      expect((await storedNames()).sort()).toEqual(['Old', 'Theirs'])
    })
  })

  describe('when a save arrives and its answer is lost', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    // Given up after ten seconds, and sent again after five.
    const sentAgain = async (saves: ReturnType<typeof holdSaves>) => {
      for (const ms of [11_000, 6_000]) await act(() => vi.advanceTimersByTimeAsync(ms))
      await waitFor(() => {
        expect(saves.sent).toHaveLength(2)
      })
      await saves.release()
    }

    it('stores a copy once, next to what was saved there since', async () => {
      await elsewhere(add('Mornings'))
      const saves = holdSaves(server)
      const { user } = await open('layout')
      await user.click(screen.getByRole('button', { name: 'Duplicate Mornings' }))
      await waitFor(() => {
        expect(saves.sent).toHaveLength(1)
      })
      await saves.deliverWithoutAnswer()
      await elsewhere(add('Theirs'))

      await sentAgain(saves)

      expect(await storedNames()).toEqual(['Mornings', 'Mornings copy', 'Theirs'])
    })

    it.each([
      ['edited since', ' two', ['Mine two']],
      ['left as it is, with one made there before', '', ['Mine', 'Theirs']],
    ])('stores a new layout once when it is saved again, %s', async (_how, typed, names) => {
      const saves = holdSaves(server)
      const { user } = await open('layout')
      await user.click(screen.getByRole('button', { name: 'New layout' }))
      const name = await screen.findByRole('textbox', { name: 'Layout' })
      await user.clear(name)
      await user.type(name, 'Mine')
      if (typed === '') await elsewhere(add('Theirs'))
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await waitFor(() => {
        expect(saves.sent).toHaveLength(1)
      })
      await saves.deliverWithoutAnswer()
      await act(() => vi.advanceTimersByTimeAsync(11_000))
      if (typed !== '') await user.type(name, typed)

      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await waitFor(() => {
        expect(saves.sent).toHaveLength(2)
      })
      await saves.release()

      await screen.findByRole('list', { name: 'Layouts' })
      expect((await storedNames()).sort()).toEqual(names)
      const mine = names[0] ?? ''
      expect(screen.getByRole('heading', { level: 3, name: mine }).closest('li')).toHaveFocus()
    })

    it('stores a change taken back since', async () => {
      const saves = holdSaves(server)
      const { user } = await open()
      await user.click(linkedFrom())
      await waitFor(() => {
        expect(saves.sent).toHaveLength(1)
      })
      await saves.deliverWithoutAnswer()
      expect((await api.settings()).linkedFrom).toBe(false)

      await user.click(linkedFrom())
      await sentAgain(saves)

      expect((await api.settings()).linkedFrom).toBe(true)
      expect(linkedFrom()).toBeChecked()
    })
  })

  describe('and something is changed here before what was merged is drawn', () => {
    /** Does `change` as the first save is sent, which is before React has drawn what it sends. */
    const asItIsSent = (change: () => void) => {
      const before = server.fetch
      let isFirst = true
      server.fetch = (input, init) => {
        if (isFirst && input === '/api/settings' && init?.method === 'PUT') {
          isFirst = false
          change()
        }
        return before(input, init)
      }
    }

    it('keeps a layout saved there when a switch is flipped', async () => {
      const { user } = await open()
      await elsewhere(add('Theirs'))
      asItIsSent(() => {
        linkedFrom().click()
      })

      await user.selectOptions(firstDay(), 'Sunday')

      await waitFor(async () => {
        expect((await api.settings()).linkedFrom).toBe(false)
      })
      expect((await api.settings()).weekRule.firstDay).toBe(7)
      expect(await storedNames()).toEqual(['Theirs'])
    })

    it('keeps a layout saved there when one is saved in the editor', async () => {
      const { user } = await open()
      await elsewhere(add('Theirs'))
      const answers = holdRequests(server, /^GET \/api\/settings$/, 'answer')
      await user.selectOptions(firstDay(), 'Sunday')
      await user.click(screen.getByRole('link', { name: 'Layout' }))
      await user.click(screen.getByRole('button', { name: 'New layout' }))
      const name = await screen.findByRole('textbox', { name: 'Layout' })
      await user.clear(name)
      await user.type(name, 'Mine')
      await waitFor(() => {
        expect(answers.count()).toBe(1)
      })
      asItIsSent(() => {
        screen.getByRole('button', { name: 'Save layout' }).click()
      })

      await answers.release()

      await screen.findByRole('list', { name: 'Layouts' })
      expect((await storedNames()).sort()).toEqual(['Mine', 'Theirs'])
      expect((await api.settings()).weekRule.firstDay).toBe(7)
    })
  })

  it('does not take them over in a layout opened while they are being read', async () => {
    await elsewhere(add('Old'))
    const { user } = await open('layout')
    await elsewhere((layouts) => renameLayout(layouts, 'id of Old', 'Renamed there'))
    const answers = holdRequests(server, /^GET \/api\/settings$/, 'answer')
    await focusWindow()
    expect(answers.count()).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Edit Old' }))
    await screen.findByRole('textbox', { name: 'Layout' })
    await answers.release()
    await wait()
    await user.click(screen.getByRole('button', { name: 'Save layout' }))

    // Nothing was changed here.
    await screen.findByRole('list', { name: 'Layouts' })
    expect(await storedNames()).toEqual(['Renamed there'])
  })

  it('shows them when the window gets the focus', async () => {
    await open()
    await elsewhere((layouts) => layouts, 6)

    await focusWindow()

    await waitFor(() => {
      expect(firstDay()).toHaveDisplayValue('Saturday')
    })
  })

  it('does not read them again while a change here is unsaved', async () => {
    const saves = holdSaves(server)
    const { user } = await open()
    await user.click(linkedFrom())
    const before = reads
    await focusWindow()
    expect(reads).toBe(before)

    await waitFor(() => {
      expect(saves.sent).toHaveLength(1)
    })
    const sending = reads
    await focusWindow()
    expect(reads).toBe(sending)
    expect(linkedFrom()).not.toBeChecked()
    await saves.release()
  })

  it('does not read them again while a layout is being edited', async () => {
    const { user } = await open('layout')
    await user.click(screen.getByRole('button', { name: 'New layout' }))
    await screen.findByRole('textbox', { name: 'Layout' })
    const before = reads

    await focusWindow()

    expect(reads).toBe(before)
  })

  it('does not undo a change saved while they are being read', async () => {
    const { user } = await open()
    const answers = holdRequests(server, /^GET \/api\/settings$/, 'answer')
    await focusWindow()
    expect(answers.count()).toBe(1)
    // Only this read is slow: the next ones are answered.
    const slow = server.fetch
    server.fetch = real

    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(async () => {
      expect((await api.settings()).weekRule.firstDay).toBe(7)
    })
    await wait()
    server.fetch = slow
    await answers.release()
    await wait()

    expect(firstDay()).toHaveDisplayValue('Sunday')
  })

  it('sends a change once when the page is hidden while they are read for it', async () => {
    const saves = holdSaves(server)
    const { user } = await open()
    const answers = holdRequests(server, /^GET \/api\/settings$/, 'answer')
    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(answers.count()).toBe(1)
    })
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(saves.sent).toHaveLength(1)

    await answers.release()
    await wait()

    // Of two under way, the older could arrive last.
    expect(saves.sent).toHaveLength(1)
    for (let i = 0; i < 3; i++) await saves.release()
    expect((await api.settings()).weekRule.firstDay).toBe(7)
  })

  it('says nothing when they cannot be read again', async () => {
    await open()
    server.setOffline(true)

    await focusWindow()

    expect(screen.queryByText('Your settings could not be loaded.')).not.toBeInTheDocument()
    expect(firstDay()).toHaveDisplayValue('Monday')
  })
})
