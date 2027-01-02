import type { PageKind } from '@agendina/contract'
import { ROOT_NOTE } from '@agendina/core'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { SignedIn } from '../auth/SignedIn.tsx'
import { useSession, type Session } from '../auth/session.ts'
import { editorText, replaceText } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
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
  let queries: QueryClient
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
    const client = useQueryClient()
    useState(() => {
      session = own
      queries = client
    })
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

  it('is tried again after 1 second once more when a save has arrived in between', async () => {
    await open()
    server.setOffline(true)
    await type('one')
    await later(16_000)
    server.setOffline(false)
    online()
    await later(100)
    expect(await stored()).toBe('one')
    server.setOffline(true)
    sent = []

    await type('one two')
    await later(2500)

    expect(sent).toHaveLength(2)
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

  it('has one saver, however often its page is left and shown again', async () => {
    const view = await open()
    server.setOffline(true)
    for (const value of ['one', 'one two', 'one two three']) {
      await type(value)
      view.leave()
      await later(100)
      view.comeBack()
      expect(await field()).toHaveValue(value)
    }
    expect(session.pages.size).toBe(1)
    server.setOffline(false)
    sent = []

    online()
    await later(60_000)

    expect(texts()).toEqual(['one two three'])
    expect(await stored()).toBe('one two three')
  })

  it('left behind is saved at once when the connection is back, and sent once more on closing', async () => {
    const view = await open()
    server.setOffline(true)
    await type('typed')
    view.leave()
    await later(16_000)
    expect(unload()).toBe(true)
    await later(100)
    expect(sent.at(-1)).toMatchObject({ text: 'typed', keepalive: true })
    server.setOffline(false)

    online()
    await later(100)

    expect(await stored()).toBe('typed')
    expect(unload()).toBe(false)
  })

  it('is not saved again when it is discarded while a save of it is under way', async () => {
    await open()
    await type('kept')
    await later(1000)
    const saves = holdRequests(server, /^PUT /)
    await type('discarded')
    await later(750)
    sent = []

    act(() => {
      for (const page of [...session.pages]) page.discard()
    })
    await saves.release()
    await later(5000)

    // It had been sent: that is what the server has, and what shows.
    expect(texts()).toEqual([])
    expect(await field()).toHaveValue('discarded')
    expect(session.pages.size).toBe(0)
  })

  it('takes in news after it was discarded while a save of it was under way that then failed', async () => {
    await open()
    await type('kept')
    await later(1000)
    const saves = holdRequests(server, /^PUT /)
    await type('discarded')
    await later(750)
    const [page] = session.pages
    act(() => page?.discard())

    await saves.fail()
    await later(5000)
    expect(page?.unsaved()).toBe(false)
    await elsewhere('news')
    act(() => {
      void queries.invalidateQueries({ queryKey: ['note'] })
    })
    await later(100)

    expect(await field()).toHaveValue('news')
    expect(await stored()).toBe('news')
  })

  it('left behind by an account that is not signed in now is neither sent nor asked about', async () => {
    const view = await open()
    server.setOffline(true)
    await type('typed')
    view.leave()
    await later(100)
    sent = []
    session.leave()

    expect(unload()).toBe(false)
    await later(100)

    expect(texts()).toEqual([])
  })

  it('stays what was saved when an older read is answered after that', async () => {
    await open()
    await type('one')
    await later(1000)
    const reads = holdRequests(server, new RegExp(`^GET .*${pageKey}`), 'answer')
    act(() => {
      void queries.invalidateQueries({ queryKey: ['note'] })
    })
    await waitFor(() => {
      expect(reads.count()).toBeGreaterThan(0)
    })
    await type('one two')
    await later(1000)
    expect(await stored()).toBe('one two')

    await reads.release()
    await later(100)

    expect(await field()).toHaveValue('one two')
  })

  it('is the newest on coming back, when a save was answered after a newer one was read', async () => {
    const view = await open()
    await type('mine')
    await later(1000)
    const { revision } = (await api.getNote(kind, pageKey)) ?? { revision: 0 }
    const saves = holdRequests(server, /^PUT /, 'answer')
    await type('mine too')
    await later(1000)
    await api.saveNote(kind, pageKey, 'theirs', revision + 1)
    await act(() => queries.invalidateQueries({ queryKey: ['note'] }))
    await saves.release()
    await later(100)
    view.leave()
    server.setOffline(true)

    view.comeBack()

    expect(await field()).toHaveValue('theirs')
  })

  it('waits for the decision when it is typed on in a conflict', async () => {
    await open()
    await type('base')
    await later(1000)
    const { revision } = (await api.getNote(kind, pageKey)) ?? { revision: 0 }
    await api.saveNote(kind, pageKey, 'theirs', revision)
    await type('mine')
    await later(1000)
    expect(status()).toBe('conflict')
    sent = []

    await type('mine too')
    await later(5000)

    expect(status()).toBe('conflict')
    expect(await field()).toHaveValue('mine too')
    expect(texts()).toEqual([])
  })

  /** The other device saves `text` on top of what the server has. */
  const elsewhere = async (text: string) => {
    const note = await api.getNote(kind, pageKey)
    await api.saveNote(kind, pageKey, text, note?.revision ?? 0)
  }

  describe('when the server merges a save with a change from another device', () => {
    const BASE = 'a\nb\nc'
    const THEIRS = 'a THEIRS\nb\nc'
    const MINE = 'a\nb\nc\nmine'
    type View = Awaited<ReturnType<typeof open>>

    /** "mine" is on its way, `theirs` is there before it, and `since` is typed meanwhile. */
    const typeOn = async (theirs: string, since: string, meanwhile?: (view: View) => void) => {
      await elsewhere(BASE)
      const view = await open()
      expect(await field()).toHaveValue(BASE)
      const saves = holdRequests(server, /^PUT /)
      await type(MINE)
      await later(750)
      await elsewhere(theirs)
      meanwhile?.(view)
      await type(since)
      return { view, saves }
    }
    const comeBack = (view: View) => {
      view.leave()
      view.comeBack()
    }

    it.each<[string, ((view: View) => void) | undefined]>([
      ['staying on the page', undefined],
      ['after leaving and coming back', comeBack],
    ])('keeps that beside what was typed since, %s', async (_, meanwhile) => {
      const { saves } = await typeOn(THEIRS, `${MINE} too`, meanwhile)

      await saves.release()
      await later(5000)

      expect(await field()).toHaveValue(`${THEIRS}\nmine too`)
      expect(await stored()).toBe(`${THEIRS}\nmine too`)
      expect(status()).toBe('saved')
    })

    it.each([
      ['the same line', THEIRS, 'a typed\nb\nc\nmine'],
      ['the very place', 'a\nTHEIRS\nb\nc', 'a\ntyped\nb\nc\nmine'],
    ])('asks when what was typed since is on %s', async (_, theirs, since) => {
      const { saves } = await typeOn(theirs, since)

      await saves.release()
      await later(5000)

      expect(status()).toBe('conflict')
      expect(await field()).toHaveValue(since)
      expect(await stored()).toBe(`${theirs}\nmine`)
    })

    it('keeps it while the page is not on screen', async () => {
      const { view, saves } = await typeOn(THEIRS, `${MINE} too`)
      view.leave()

      await saves.release()
      await later(5000)

      expect(await stored()).toBe(`${THEIRS}\nmine too`)
      expect(session.pages.size).toBe(0)
      view.comeBack()
      expect(await field()).toHaveValue(`${THEIRS}\nmine too`)
    })

    it('asks on coming back when that took place while the page was not on screen', async () => {
      const { view, saves } = await typeOn(THEIRS, 'a typed\nb\nc\nmine')
      view.leave()
      await saves.release()
      await later(5000)
      expect(await stored()).toBe(`${THEIRS}\nmine`)

      view.comeBack()

      await waitFor(() => {
        expect(status()).toBe('conflict')
      })
      expect(await field()).toHaveValue('a typed\nb\nc\nmine')
    })

    it('keeps it when typing goes on during the next save too', async () => {
      const { saves } = await typeOn(THEIRS, `${MINE} too`)
      const next = holdRequests(server, /^PUT /)
      await saves.release()
      await waitFor(() => {
        expect(next.count()).toBeGreaterThan(0)
      })
      await elsewhere(`${THEIRS.replace('b', 'b THEIRS')}\nmine`)
      await type(`${THEIRS}\nmine too, and more`)

      await next.release()
      await later(5000)

      const all = 'a THEIRS\nb THEIRS\nc\nmine too, and more'
      expect(await stored()).toBe(all)
      expect(await field()).toHaveValue(all)
    })

    it('shows it when nothing was typed since', async () => {
      const { saves } = await typeOn(THEIRS, MINE)

      await saves.release()
      await later(5000)

      expect(await field()).toHaveValue(`${THEIRS}\nmine`)
      expect(status()).toBe('saved')
    })
  })

  describe('when a save arrives and its answer is lost', () => {
    const BASE = 'a\nb\nc'
    const MINE = 'a\nb\nc\nmine'

    /** Each of `sent` arrives, and the answer to it is lost. */
    const loseAnswers = async (...texts: string[]) => {
      await elsewhere(BASE)
      await open()
      for (const text of texts) {
        const answers = holdRequests(server, /^PUT /, 'answer')
        await type(text)
        await waitFor(
          async () => {
            await later(1000)
            expect(answers.count()).toBe(1)
          },
          { timeout: 4000 },
        )
        await answers.fail()
      }
      expect(status()).toBe('offline')
    }

    it.each([
      ['at the same place', `${MINE} too`],
      ['elsewhere', `top\n${MINE}`],
      ['by taking it out', BASE],
      ['by taking it out, and elsewhere', `top\n${BASE}`],
    ])('goes on with what is typed %s, without a question', async (_, since) => {
      await loseAnswers(MINE)
      expect(await stored()).toBe(MINE)

      await type(since)
      await later(35_000)

      expect(status()).toBe('saved')
      expect(await field()).toHaveValue(since)
      expect(await stored()).toBe(since)
    })

    it('takes a text exactly like it for that save, also if another device wrote it', async () => {
      await elsewhere(BASE)
      await open()
      const saves = holdRequests(server, /^PUT /)
      await type(MINE)
      await later(750)
      await saves.fail()
      await elsewhere(MINE)

      await type(`${MINE} too`)
      await later(35_000)

      expect(status()).toBe('saved')
      expect(await stored()).toBe(`${MINE} too`)
    })

    it('takes no line twice on a page that was empty', async () => {
      await open()
      const answers = holdRequests(server, /^PUT /, 'answer')
      await type('milk')
      await later(1000)
      expect(answers.count()).toBe(1)
      await answers.fail()
      expect(await stored()).toBe('milk')

      await type('milk\n\neggs')
      await later(35_000)

      expect(status()).toBe('saved')
      expect(await field()).toHaveValue('milk\n\neggs')
      expect(await stored()).toBe('milk\n\neggs')
    })

    it('asks the server nothing more once a save is answered again', async () => {
      await loseAnswers(MINE)
      const reads = holdRequests(server, new RegExp(`^GET .*${pageKey}`))

      await type(`${MINE} too`)
      await later(35_000)

      expect(status()).toBe('saved')
      expect(reads.count()).toBe(0)
      await reads.release()
      expect(await stored()).toBe(`${MINE} too`)
    })

    it('is done with it when the text is discarded, and takes in news again', async () => {
      await loseAnswers(MINE)

      act(() => {
        for (const page of [...session.pages]) page.discard()
      })
      await elsewhere('news')
      act(() => {
        void queries.invalidateQueries({ queryKey: ['note'] })
      })
      await later(100)

      expect(session.pages.size).toBe(0)
      expect(await field()).toHaveValue('news')
    })

    it('goes on so too after several', async () => {
      await loseAnswers(MINE, `top\n${MINE}`, `top\n${MINE} too`)

      await type(`top\n${MINE} too, and more`)
      await later(35_000)

      expect(status()).toBe('saved')
      expect(await stored()).toBe(`top\n${MINE} too, and more`)
    })

    it('merges what another device then changed elsewhere', async () => {
      await loseAnswers(MINE)
      await elsewhere('a THEIRS\nb\nc\nmine')

      await type('a\nb typed\nc\nmine')
      await later(35_000)

      expect(status()).toBe('saved')
      expect(await field()).toHaveValue('a THEIRS\nb typed\nc\nmine')
      expect(await stored()).toBe('a THEIRS\nb typed\nc\nmine')
    })

    it('asks when another device then changed the same line', async () => {
      await loseAnswers(MINE)
      await elsewhere(`${BASE}\nmine THEIRS`)

      await type(`${MINE} too`)
      await later(35_000)

      expect(status()).toBe('conflict')
      expect(await field()).toHaveValue(`${MINE} too`)
      expect(await stored()).toBe(`${BASE}\nmine THEIRS`)
    })

    it('writes nothing on a page that was not written on, when none has arrived', async () => {
      if (kind === 'note') return
      await open()
      server.setOffline(true)
      await type('typed')
      await later(1000)
      await type('')
      server.setOffline(false)
      await later(5000)

      expect(status()).toBe('saved')
      expect(await api.getNote(kind, pageKey)).toBeNull()
    })
  })

  it('takes no line twice when the title brought its deleted note back first', async () => {
    if (kind !== 'note') return
    await elsewhere('milk')
    await open()
    await api.deleteNotes(PLAN, 1)
    // As the title saves it, with the text there was.
    const place = { title: 'Shopping', parentKey: ROOT_NOTE }
    await api.saveNote(kind, PLAN, 'milk', 2, place)

    await type('milk\n\neggs')
    await later(5000)

    expect(status()).toBe('saved')
    expect(await field()).toHaveValue('milk\n\neggs')
    expect(await stored()).toBe('milk\n\neggs')
  })

  it('is the newest on coming back, when a read from before a save is answered after it', async () => {
    const view = await open()
    const reads = holdRequests(server, new RegExp(`^GET .*${pageKey}`), 'answer')
    act(() => {
      void queries.invalidateQueries({ queryKey: ['note'] })
    })
    await waitFor(() => {
      expect(reads.count()).toBeGreaterThan(0)
    })
    await type('newest')
    await later(1000)
    expect(await stored()).toBe('newest')
    await reads.release()
    await later(100)
    view.leave()
    server.setOffline(true)

    view.comeBack()

    expect(await field()).toHaveValue('newest')
  })

  it('leaves the cache once the page is deleted elsewhere', async () => {
    await elsewhere('text')
    await open()
    const revision = (await api.getNote(kind, pageKey))?.revision ?? 0
    const path = `/api/notes/${kind}/${pageKey}`
    const query = kind === 'note' ? 'count=1' : `baseRevision=${String(revision)}`
    expect((await server.fetch(`${path}?${query}`, { method: 'DELETE' })).ok).toBe(true)

    act(() => {
      void queries.invalidateQueries({ queryKey: ['note'] })
    })

    await waitFor(() => {
      expect(queries.getQueryData(['note', kind, pageKey])).toBeNull()
    })
  })

  it('is read anew after a clean page was left', async () => {
    const view = await open()
    await type('typed')
    await later(1000)
    view.leave()
    const { revision } = (await api.getNote(kind, pageKey)) ?? { revision: 0 }
    await api.saveNote(kind, pageKey, 'theirs', revision)
    view.comeBack()

    await waitFor(async () => {
      expect(await field()).toHaveValue('theirs')
    })
    await later(1000)
    expect(texts()).toEqual(['typed'])
  })
})

describe('the text of a page made from a template', () => {
  let server: TestServer
  let api: Api
  const TODAY = 'Monday, October 26, 2026'

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.saveTemplate('day', '## Old', 0, DATE)
  })
  afterEach(async () => {
    cleanup()
    await server.close()
  })
  const editor = () => screen.findByRole('textbox', { name: TODAY })
  const open = async () => {
    const view = renderApp(server, `/day/${DATE}`)
    await waitFor(async () => {
      expect(editorText(await editor())).toBe('## Old')
    })
    return view
  }
  const elsewhere = async ({ router }: Awaited<ReturnType<typeof open>>) => {
    await act(() => router.navigate('/day/2026-11-10'))
    await screen.findByRole('textbox', { name: 'Tuesday, November 10, 2026' })
  }

  it('is that of the newest template on coming back, while nobody wrote on it', async () => {
    const view = await open()
    await elsewhere(view)
    await api.saveTemplate('day', '## New', 1, DATE)

    await act(() => view.router.navigate(`/day/${DATE}`))

    await waitFor(async () => {
      expect(editorText(await editor())).toBe('## New')
    })
    expect(await api.getNote('day', DATE)).toBeNull()
  })

  it('stays what was typed on coming back, and is saved with the template it began with', async () => {
    const view = await open()
    const saves = holdRequests(server, /^PUT .*day/)
    replaceText(await editor(), '## Old\nmine')
    await elsewhere(view)
    await api.saveTemplate('day', '## New', 1, DATE)

    await act(() => view.router.navigate(`/day/${DATE}`))
    expect(editorText(await editor())).toBe('## Old\nmine')
    replaceText(await editor(), '## Old\nmine too')
    await saves.fail()

    await waitFor(
      async () => {
        expect(await api.getNote('day', DATE)).toMatchObject({
          content: '## Old\nmine too',
          templateRevision: 1,
        })
      },
      { timeout: 3000 },
    )
  })
})
