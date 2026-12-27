import type { PageKind } from '@agendina/contract'
import { ROOT_NOTE } from '@agendina/core'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { SignedIn } from '../auth/SignedIn.tsx'
import { useSession, type Session } from '../auth/session.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { useNoteDocument } from './useNoteDocument.ts'

const PLAN = '3f2a0000-0000-4000-8000-000000000001'
const DATE = '2026-10-26'

/** A page as an editor shows it, without the looks. */
function Page({ kind, pageKey }: { kind: PageKind; pageKey: string }) {
  const page = useNoteDocument(kind, pageKey)
  return (
    <>
      {page.status !== 'loading' && (
        <textarea
          aria-label="Text"
          value={page.text}
          onChange={(event) => {
            page.edit(event.target.value)
          }}
        />
      )}
      <p data-testid="status">{page.status}</p>
    </>
  )
}

describe.each<[PageKind, string]>([
  ['day', DATE],
  ['week', DATE],
  ['note', PLAN],
])('the text of a %s', (kind, pageKey) => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  let userId: string
  let session: Session
  let sent: { text: string; keepalive: boolean; at: number }[]

  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      shouldAdvanceTime: true,
      now: new Date('2026-10-26T10:00:00'),
    })
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    userId = (await api.authState()).user?.id ?? ''
    if (kind === 'note') await api.createNote({ key: PLAN, title: 'Plan', parentKey: ROOT_NOTE })
    sent = []
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    await server.close()
  })

  function Probe() {
    const own = useSession()
    useState(() => (session = own))
    return null
  }

  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const field = () => screen.findByRole('textbox', { name: 'Text' })
  const type = async (value: string) => {
    fireEvent.change(await field(), { target: { value } })
  }
  const status = () => screen.getByTestId('status').textContent
  const stored = async () => (await api.getNote(kind, pageKey))?.content
  const texts = () => sent.map(({ text }) => text)
  const online = () => {
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
  }
  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  /** The page on screen; `leave` takes it off, `comeBack` shows it again. */
  const open = async () => {
    const recorded = new Api((input, init) => {
      if (init?.method === 'PUT') {
        const { content } = JSON.parse(init.body as string) as { content: string }
        sent.push({ text: content, keepalive: init.keepalive ?? false, at: Date.now() })
      }
      return server.fetch(input, init)
    })
    const around = (shown: boolean) => (
      <StrictMode>
        <AppProviders api={recorded}>
          <SignedIn userId={userId}>
            <Probe />
            {shown && <Page kind={kind} pageKey={pageKey} />}
          </SignedIn>
        </AppProviders>
      </StrictMode>
    )
    const view = render(around(true))
    await field()
    return {
      leave: () => {
        view.rerender(around(false))
      },
      comeBack: () => {
        view.rerender(around(true))
      },
    }
  }

  it('is saved 700 ms after the last key, not while typing goes on', async () => {
    await open()
    for (const value of ['a', 'ab', 'abc']) {
      await type(value)
      await later(500)
    }
    expect(texts()).toEqual([])

    await later(250)

    expect(texts()).toEqual(['abc'])
    await waitFor(() => {
      expect(status()).toBe('saved')
    })
  })

  it('is sent once at a time, and what was typed meanwhile right after', async () => {
    await open()
    const saves = holdRequests(server, /^PUT /)
    await type('one')
    await later(750)
    await type('one two')
    await later(5000)
    expect(texts()).toEqual(['one'])
    expect(status()).toBe('saving')

    await saves.release()

    await waitFor(async () => {
      expect(await stored()).toBe('one two')
    })
    expect(texts()).toEqual(['one', 'one two'])
  })

  it('is tried again after 1, 3, 10 and then every 30 seconds', async () => {
    await open()
    server.setOffline(true)
    await type('typed')
    await later(76_000)

    const between = sent.slice(1).map(({ at }, i) => Math.round((at - (sent[i]?.at ?? 0)) / 1000))
    expect(between).toEqual([1, 3, 10, 30, 30])
    expect(status()).toBe('offline')
  })

  it('is tried again at once when the connection is back', async () => {
    await open()
    server.setOffline(true)
    await type('typed')
    // Until the next try is 30 seconds away.
    await later(16_000)
    const tries = sent.length
    server.setOffline(false)

    online()
    await later(100)

    expect(sent).toHaveLength(tries + 1)
    expect(await stored()).toBe('typed')
  })

  it('is sent at once, to outlast the page, when that is left or closed', async () => {
    const view = await open()
    await type('left')
    view.leave()
    await later(100)
    expect(sent.map(({ text, keepalive }) => ({ text, keepalive }))).toEqual([
      { text: 'left', keepalive: true },
    ])
    view.comeBack()
    await type('closed')

    expect(unload()).toBe(true)

    await later(100)
    expect(sent.at(-1)).toMatchObject({ text: 'closed', keepalive: true })
    expect(unload()).toBe(false)
  })

  it('is not sent when it was typed and erased again', async () => {
    await open()
    await type('typed')
    await type('')
    expect(session.pages.size).toBe(1)
    await later(1000)

    expect(texts()).toEqual([])
    expect(status()).toBe('saved')
    expect(session.pages.size).toBe(0)
  })

  it('goes on being tried after its page was left', async () => {
    const view = await open()
    server.setOffline(true)
    await type('typed')
    view.leave()
    await later(5000)
    expect(session.pages.size).toBe(1)
    server.setOffline(false)

    await later(30_000)

    expect(await stored()).toBe('typed')
    expect(session.pages.size).toBe(0)
  })

  it('is not tried again once its account signed out', async () => {
    await open()
    server.setOffline(true)
    await type('typed')
    await later(1000)
    const tries = sent.length

    act(() => {
      session.end()
    })
    server.setOffline(false)
    online()
    await later(60_000)

    expect(sent).toHaveLength(tries)
    expect(await stored()).not.toBe('typed')
  })
})
