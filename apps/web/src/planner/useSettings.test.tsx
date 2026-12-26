import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { holdSaves } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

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
