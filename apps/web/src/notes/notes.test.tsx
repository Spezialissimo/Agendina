import { useQuery, useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ROOT_NOTE } from '@agendina/core'
import { NoteTitle, type Note } from '@agendina/contract'
import fc from 'fast-check'
import { useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders, useApi } from '../app/AppProviders.tsx'
import { SignedIn } from '../auth/SignedIn.tsx'
import { useSession, type Session } from '../auth/session.ts'
import { UnresolvedContext, UnresolvedPages } from '../editor/unresolved.ts'
import { useNoteDocument } from '../editor/useNoteDocument.ts'
import { useLiveUpdates } from '../planner/useLiveUpdates.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { noteChildrenQuery, storeNote, useNoteTree } from './useNoteTree.ts'
import { cleanTitle } from './noteTitle.ts'
import { useNoteTitle } from './useNoteTitle.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const HOME = '3f2a0000-0000-4000-8000-000000000003'
const POLL_MS = 5000

/** Whether any note on screen was said to be gone, however shortly. */
let everGone = false

/** What a panel showing a note does with it, without the looks. */
function NotePanel({ noteKey }: { noteKey: string }) {
  const text = useNoteDocument('note', noteKey)
  const title = useNoteTitle(noteKey)
  useEffect(() => {
    if (text.gone) everGone = true
  }, [text.gone])
  return (
    <section aria-label="Note">
      <textarea
        aria-label="Title"
        value={title.title}
        onChange={(event) => {
          title.edit(event.target.value)
        }}
      />
      <p data-testid="title status">{title.status}</p>
      {text.status !== 'loading' && text.conflict === undefined && (
        <textarea
          aria-label="Text"
          value={text.text}
          onChange={(event) => {
            text.edit(event.target.value)
          }}
        />
      )}
      {text.conflict !== undefined && (
        <button
          onClick={() => {
            text.resolve('decided')
          }}
        >
          Decide
        </button>
      )}
      <p data-testid="text status">{text.status}</p>
      {text.gone && <p>Gone</p>}
    </section>
  )
}

/** The tree as lines, each with the levels above it. */
function Tree() {
  const { tree } = useNoteTree()
  if (tree === undefined) return null
  return (
    <ul aria-label="Tree">
      {tree.within(ROOT_NOTE).map((key) => (
        <li key={key}>{[...tree.pathTo(key), tree.get(key)].map((n) => n?.title).join(' / ')}</li>
      ))}
    </ul>
  )
}

function Inside({ noteKey }: { noteKey: string }) {
  const notes = useQuery(noteChildrenQuery(useApi(), noteKey)).data
  return (
    <ul aria-label="Inside">
      {notes?.map((note) => (
        <li key={note.key}>{`${note.title ?? ''}: ${note.content}`}</li>
      ))}
    </ul>
  )
}

function Live({ children }: { children: ReactNode }) {
  return useLiveUpdates() ? children : null
}

describe('notes in the web app', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  let userId: string
  let session: Session
  /** Puts a note in the cached data, as whoever made or changed it does. */
  let store: (note: Note) => void
  /** Requests the app sent, with their bodies. */
  let sent: { request: string; body: unknown; keepalive: boolean }[]

  beforeEach(async () => {
    // The clock still runs on its own; `later` jumps ahead.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      shouldAdvanceTime: true,
    })
    server = await startTestServer()
    await server.signup()
    const real = server.fetch
    api = new Api(real)
    userId = (await api.authState()).user?.id ?? ''
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    sent = []
    everGone = false
  })

  afterEach(async () => {
    vi.useRealTimers()
    await server.close()
  })

  function Probe() {
    const queryClient = useQueryClient()
    const own = useSession()
    useState(() => {
      session = own
      store = (note) => {
        storeNote(queryClient, note)
      }
    })
    return null
  }

  /** The app's data around `children`, as when signed in. */
  const show = (children: ReactNode) => {
    const recorded = new Api(async (input, init) => {
      sent.push({
        request: `${init?.method ?? 'GET'} ${input}`,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        keepalive: init?.keepalive ?? false,
      })
      return server.fetch(input, init)
    })
    const unresolved = new UnresolvedPages()
    const around = (inside: ReactNode) => (
      <AppProviders api={recorded}>
        <SignedIn userId={userId}>
          <UnresolvedContext value={unresolved}>
            <Probe />
            <Live>{inside}</Live>
          </UnresolvedContext>
        </SignedIn>
      </AppProviders>
    )
    const view = render(around(children))
    return {
      show: (inside: ReactNode) => {
        view.rerender(around(inside))
      },
    }
  }
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const nextPoll = () => later(POLL_MS)

  const field = (name: 'Title' | 'Text') => screen.findByRole('textbox', { name })
  const type = async (name: 'Title' | 'Text', value: string) => {
    fireEvent.change(await field(name), { target: { value } })
  }
  const status = (of: 'title' | 'text') => screen.getByTestId(`${of} status`).textContent
  const settled = () =>
    waitFor(() => {
      expect([status('title'), status('text')]).toEqual(['saved', 'saved'])
    })
  const stored = async (key = PLAN) => {
    const note = await api.getNote('note', key)
    return note === null
      ? null
      : { title: note.title, content: note.content, parentKey: note.parentKey }
  }
  const lines = (name: string) =>
    within(screen.getByRole('list', { name }))
      .queryAllByRole('listitem')
      .map((item) => item.textContent)
  const requests = (matches: RegExp) => sent.filter(({ request }) => matches.test(request))
  const saves = () => requests(/^(PUT|PATCH|POST) /)
  /** The note, loaded, with `text` in it. */
  const open = async (text = '') => {
    if (text !== '') await api.saveNote('note', PLAN, text, 1)
    const view = show(<NotePanel noteKey={PLAN} />)
    await settled()
    expect(await field('Text')).toHaveValue(text)
    expect(await field('Title')).toHaveValue('Plan')
    return view
  }

  describe('the text', () => {
    it('is saved shortly after typing, with the title and place it would come back with', async () => {
      await open()

      await type('Text', 'Ship it')
      expect(status('text')).toBe('dirty')
      await later(700)

      await settled()
      expect(await stored()).toEqual({ title: 'Plan', content: 'Ship it', parentKey: APPS })
      expect(saves()).toMatchObject([
        {
          request: `PUT /api/notes/note/${PLAN}`,
          body: { content: 'Ship it', baseRevision: 1, title: 'Plan', parentKey: APPS },
        },
      ])
    })

    it('asks for no template', async () => {
      await open()

      expect(requests(/templates/)).toEqual([])
    })

    it('is merged with what another device wrote', async () => {
      await open('one\ntwo\nthree')
      await type('Text', 'ONE\ntwo\nthree')
      await api.saveNote('note', PLAN, 'one\ntwo\nTHREE', 2)

      await later(700)

      await settled()
      expect(await field('Text')).toHaveValue('ONE\ntwo\nTHREE')
      expect((await stored())?.content).toBe('ONE\ntwo\nTHREE')
    })

    it('takes in what came from another device before the answer to an earlier save', async () => {
      await open('one')
      const put = holdRequests(server, /^PUT /, 'answer')
      await type('Text', 'one\ntwo')
      await later(700)
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await api.saveNote('note', PLAN, 'one\ntwo\nthree', 3)
      await nextPoll()
      expect(await field('Text')).toHaveValue('one\ntwo')

      await put.release()

      await waitFor(async () => {
        expect(await field('Text')).toHaveValue('one\ntwo\nthree')
      })
    })

    it('asks when the same line changed elsewhere, and saves the decision', async () => {
      await open('one')
      await type('Text', 'mine')
      await api.saveNote('note', PLAN, 'theirs', 2)

      await later(700)
      fireEvent.click(await screen.findByRole('button', { name: 'Decide' }))

      await settled()
      expect((await stored())?.content).toBe('decided')
    })

    it('of the top note is empty until it is written, and can be written', async () => {
      show(<NotePanel noteKey={ROOT_NOTE} />)
      await settled()
      expect(await field('Text')).toHaveValue('')
      expect(screen.queryByText('Gone')).not.toBeInTheDocument()

      await type('Text', 'Start here')
      await later(700)

      await settled()
      expect(await stored(ROOT_NOTE)).toEqual({
        title: 'Notes',
        content: 'Start here',
        parentKey: null,
      })
    })
  })

  describe('a note deleted on another device', () => {
    it('is gone, not empty, when nothing is unsaved', async () => {
      const view = await open('Ship it')

      await api.deleteNotes(PLAN, 1)
      await nextPoll()

      expect(await screen.findByText('Gone')).toBeInTheDocument()
      view.show(null)
      await later(60_000)
      expect(saves()).toEqual([])
      expect(await stored()).toBeNull()
    })

    it('is gone also when it was not on screen before, with nothing to write in', async () => {
      await api.deleteNotes(PLAN, 1)

      show(<NotePanel noteKey={PLAN} />)

      expect(await screen.findByText('Gone')).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Text' })).not.toBeInTheDocument()
    })

    it('comes back with its title and place when text is still to be saved', async () => {
      const view = await open('Ship it')
      await api.updateNote(PLAN, { title: 'Plan B', parentKey: ROOT_NOTE })
      await nextPoll()
      expect(await field('Title')).toHaveValue('Plan B')
      const put = holdRequests(server, /^PUT /)
      await type('Text', 'Ship it now')
      await later(700)

      await api.deleteNotes(PLAN, 1)
      await nextPoll()
      expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      expect(await field('Text')).toHaveValue('Ship it now')

      await put.fail()
      expect(status('text')).toBe('offline')
      expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      await later(1000)

      await settled()
      expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      const back = { title: 'Plan B', content: 'Ship it now', parentKey: ROOT_NOTE }
      expect(await stored()).toEqual(back)
      view.show(<Tree />)
      await waitFor(() => {
        expect(lines('Tree')).toEqual(['Notes', 'Notes / Apps', 'Notes / Plan B'])
      })
    })

    it('comes back with the title that only the list of notes knew', async () => {
      const view = show(
        <>
          <Tree />
          <NotePanel noteKey={PLAN} />
        </>,
      )
      await settled()
      // The open note is not read again: its answer is held.
      const reading = holdRequests(server, new RegExp(`^GET /api/notes/note/${PLAN}$`))
      await api.updateNote(PLAN, { title: 'Plan B' })
      await nextPoll()
      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Plan B')
      })
      const put = holdRequests(server, /^PUT /)

      await type('Text', 'Ship it')
      await later(700)
      await api.deleteNotes(PLAN, 1)
      await put.release()
      await reading.release()

      await waitFor(async () => {
        expect(await stored()).toEqual({ title: 'Plan B', content: 'Ship it', parentKey: APPS })
      })
      view.show(null)
    })

    it('is gone also when the answer to an earlier save comes after the news', async () => {
      await open()
      const put = holdRequests(server, /^PUT /, 'answer')
      await type('Text', 'Ship it')
      await later(700)
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })

      await api.deleteNotes(PLAN, 1)
      await nextPoll()
      await put.release()

      expect(await screen.findByText('Gone')).toBeInTheDocument()
      expect(await stored()).toBeNull()
    })

    it('is not taken for gone once it is back, by an answer that is older', async () => {
      await open()
      const put = holdRequests(server, /^PUT /)
      await type('Text', 'Ship it')
      await later(700)
      await api.deleteNotes(PLAN, 1)
      const reading = holdRequests(server, new RegExp(`^GET /api/notes/note/${PLAN}$`), 'answer')
      await nextPoll()
      await waitFor(() => {
        expect(reading.count()).toBe(1)
      })

      await put.release()
      await settled()
      await reading.release()

      expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      expect(await field('Text')).toHaveValue('Ship it')
    })

    it('comes back when its title is still to be saved', async () => {
      await open('Ship it')
      await nextPoll()
      await api.deleteNotes(PLAN, 1)
      // The poll that brings the news comes before the title is saved.
      await later(POLL_MS - 300)
      await type('Title', 'Plan B')
      await later(400)
      await waitFor(() => {
        expect(requests(new RegExp(`^GET /api/notes/note/${PLAN}$`)).length).toBeGreaterThan(1)
      })
      expect(status('title')).toBe('dirty')
      await later(700)

      await settled()
      expect(everGone).toBe(false)
      expect(await stored()).toEqual({ title: 'Plan B', content: 'Ship it', parentKey: APPS })
    })

    it('is not gone when it is shown again while text left behind is not saved', async () => {
      const view = await open('one')
      const saves = holdRequests(server, /^PUT /)
      await type('Text', 'mine')
      view.show(<p>Elsewhere</p>)
      await later(100)
      await api.deleteNotes(PLAN, 1)
      await nextPoll()

      view.show(<NotePanel noteKey={PLAN} />)
      expect(await field('Text')).toHaveValue('mine')
      await nextPoll()
      expect(everGone).toBe(false)

      await saves.release()
      await waitFor(async () => {
        expect(await stored()).toMatchObject({ title: 'Plan', content: 'mine', parentKey: APPS })
      })
      await later(1000)
      expect(everGone).toBe(false)
    })

    it('is not gone while its title is being saved, nor while that fails', async () => {
      await open('Ship it')
      const patch = holdRequests(server, /^PATCH /)
      await type('Title', 'Plan B')
      await later(700)
      expect(status('title')).toBe('saving')

      await api.deleteNotes(PLAN, 1)
      await nextPoll()
      expect(await field('Text')).toHaveValue('Ship it')
      expect(everGone).toBe(false)

      await patch.fail()
      expect(status('title')).toBe('offline')
      expect(everGone).toBe(false)
      await later(1000)

      await settled()
      expect(everGone).toBe(false)
      expect(await stored()).toEqual({ title: 'Plan B', content: 'Ship it', parentKey: APPS })
    })

    it('is gone once a title typed back to what it was leaves nothing to save', async () => {
      await open('Ship it')
      await nextPoll()
      await api.deleteNotes(PLAN, 1)
      await later(POLL_MS - 300)
      await type('Title', 'Plan B')
      await type('Title', 'Plan')
      await later(1000)

      expect(await screen.findByText('Gone')).toBeInTheDocument()
      expect(saves()).toEqual([])
    })

    it.each([
      ['the title', 'Title', 'Text'],
      ['the text', 'Text', 'Title'],
    ] as const)('comes back whole with both typed, %s first', async (_, first, second) => {
      const typed = { Title: 'Plan B', Text: 'Ship it now' }
      await open('Ship it')
      await api.deleteNotes(PLAN, 1)

      await type(first, typed[first])
      await later(400)
      await type(second, typed[second])
      await later(700)

      await settled()
      expect(screen.queryByRole('button', { name: 'Decide' })).not.toBeInTheDocument()
      expect(await stored()).toEqual({ title: 'Plan B', content: 'Ship it now', parentKey: APPS })
    })

    it('comes back whole when the text gets there between the two requests of the title', async () => {
      await open('Ship it')
      await api.deleteNotes(PLAN, 1)
      const patch = holdRequests(server, /^PATCH /, 'answer')
      await type('Title', 'Plan B')
      await later(700)
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })
      await type('Text', 'Ship it now')
      await later(700)
      await waitFor(async () => {
        expect((await stored())?.content).toBe('Ship it now')
      })

      await patch.release()

      await settled()
      expect(await stored()).toEqual({ title: 'Plan B', content: 'Ship it now', parentKey: APPS })
      expect(await field('Text')).toHaveValue('Ship it now')
    })

    it('is shown again once another device brings it back', async () => {
      await open('Ship it')
      await api.deleteNotes(PLAN, 1)
      await nextPoll()
      await screen.findByText('Gone')

      await api.saveNote('note', PLAN, 'Back', 3, { title: 'Plan', parentKey: APPS })
      await nextPoll()

      await waitFor(() => {
        expect(screen.queryByText('Gone')).not.toBeInTheDocument()
      })
      expect(await field('Text')).toHaveValue('Back')
    })
  })

  describe('the title', () => {
    it('is saved shortly after typing', async () => {
      await open()

      await type('Title', 'Plan')
      await type('Title', 'Plan B')
      expect(status('title')).toBe('dirty')
      await later(700)

      await settled()
      expect((await stored())?.title).toBe('Plan B')
      expect(saves()).toMatchObject([
        { request: `PATCH /api/notes/note/${PLAN}`, body: { title: 'Plan B' } },
      ])
    })

    it('is not saved while the user goes on typing', async () => {
      await open()

      await type('Title', 'Plan')
      await type('Title', 'Plan B')
      await later(400)
      await type('Title', 'Plan B, longer')
      await later(400)
      expect(saves()).toEqual([])
      await later(300)

      await settled()
      expect(saves()).toMatchObject([{ body: { title: 'Plan B, longer' } }])
    })

    it('is sent again after the connection was lost', async () => {
      await open()
      server.setOffline(true)
      await type('Title', 'Plan B')
      await later(700)
      expect(status('title')).toBe('offline')

      server.setOffline(false)
      await later(1000)

      await settled()
      expect((await stored())?.title).toBe('Plan B')
    })

    it('is saved at once when the note is left, also if the page is being closed', async () => {
      const view = await open()
      await type('Title', 'Plan B')

      view.show(null)

      await waitFor(async () => {
        expect((await stored())?.title).toBe('Plan B')
      })
      expect(saves()).toMatchObject([{ keepalive: true }])
    })

    it('is warned about before the tab is closed, until it is saved', async () => {
      await open()
      const close = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      expect(close()).toBe(false)

      await type('Title', 'Plan B')

      expect(close()).toBe(true)
      expect(saves()).toMatchObject([{ keepalive: true }])
      await settled()
      expect(close()).toBe(false)
    })

    it('typed back to what it was is not warned about before the tab is closed', async () => {
      await open()
      await type('Title', 'Plan B')
      await type('Title', 'Plan')

      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(false)
      expect(saves()).toEqual([])
    })

    it('is waited for by signing out, and counted with the text as one page', async () => {
      await open()
      await type('Title', 'Plan B')
      await type('Text', 'Ship it')
      server.setOffline(true)
      expect(await act(() => session.saveAll())).toBe(1)

      server.setOffline(false)
      expect(await act(() => session.saveAll())).toBe(0)

      expect(await stored()).toMatchObject({ title: 'Plan B', content: 'Ship it' })
    })

    it('is not sent any more once signed out', async () => {
      const view = await open()
      server.setOffline(true)
      await type('Title', 'Plan B')
      await later(700)

      session.close()
      session.end()
      server.setOffline(false)
      sent = []
      await later(60_000)
      view.show(null)

      expect(saves()).toEqual([])
      expect((await stored())?.title).toBe('Plan')
    })

    it('from another device shows', async () => {
      await open()

      await api.updateNote(PLAN, { title: 'From elsewhere' })
      await nextPoll()

      await waitFor(async () => {
        expect(await field('Title')).toHaveValue('From elsewhere')
      })
      expect(saves()).toEqual([])
    })

    it('from another device does not replace one being typed, which wins once saved', async () => {
      await open()
      const patch = holdRequests(server, /^PATCH /)
      await type('Title', 'Mine')
      await later(700)

      await api.updateNote(PLAN, { title: 'From elsewhere' })
      await nextPoll()
      expect(await field('Title')).toHaveValue('Mine')
      await patch.release()

      await settled()
      expect(await field('Title')).toHaveValue('Mine')
      expect((await stored())?.title).toBe('Mine')
    })

    it('typed on while it is being saved is saved as well', async () => {
      await open()
      const patch = holdRequests(server, /^PATCH /)
      await type('Title', 'Plan B')
      await later(700)
      await type('Title', 'Plan B, longer')
      await later(700)
      // One at a time: two could arrive in the wrong order.
      expect(patch.count()).toBe(1)
      await patch.release()

      await settled()
      expect(await field('Title')).toHaveValue('Plan B, longer')
      expect((await stored())?.title).toBe('Plan B, longer')
    })

    it('typed before the note has loaded is kept and saved', async () => {
      const reading = holdRequests(server, /^GET .*notes\/note\//)
      show(<NotePanel noteKey={PLAN} />)
      await type('Title', 'Typed early')
      await reading.release()
      expect(await field('Title')).toHaveValue('Typed early')
      await later(700)

      await settled()
      expect((await stored())?.title).toBe('Typed early')
    })

    it('typed back to what it was while another is being saved wins over all others', async () => {
      await open()
      const patch = holdRequests(server, /^PATCH /)
      await type('Title', 'Plan B')
      await later(700)
      await type('Title', 'Plan')
      await api.updateNote(PLAN, { title: 'From elsewhere' })
      await nextPoll()
      await patch.release()

      await settled()
      expect(await field('Title')).toHaveValue('Plan')
      expect((await stored())?.title).toBe('Plan')
    })

    it('left unsaved is shown and saved by the next showing, and never sent after a newer one', async () => {
      const view = await open()
      server.setOffline(true)
      await type('Title', 'Old')
      await later(700)
      view.show(null)
      await later(1000)

      view.show(<NotePanel noteKey={PLAN} />)
      expect(await field('Title')).toHaveValue('Old')
      expect(status('title')).toBe('offline')

      server.setOffline(false)
      sent = []
      await type('Title', 'Newer')
      await later(700)
      await settled()
      await later(60_000)

      expect(requests(/^PATCH /).map(({ body }) => body)).toEqual([{ title: 'Newer' }])
      expect(await field('Title')).toHaveValue('Newer')
      expect((await stored())?.title).toBe('Newer')
    })

    it('left unsaved is still warned about before the tab is closed', async () => {
      const view = await open()
      server.setOffline(true)
      await type('Title', 'Plan B')
      await later(700)
      view.show(null)
      const close = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      expect(close()).toBe(true)
      await later(0)

      server.setOffline(false)
      act(() => {
        window.dispatchEvent(new Event('online'))
      })
      await waitFor(async () => {
        expect((await stored())?.title).toBe('Plan B')
      })
      await later(0)
      expect(close()).toBe(false)
    })

    it('typed in one of two showings shows in the other, and is sent once', async () => {
      const first = <NotePanel key="first" noteKey={PLAN} />
      const second = <NotePanel key="second" noteKey={PLAN} />
      const view = show([first, second])
      const fields = () =>
        screen
          .getAllByRole<HTMLTextAreaElement>('textbox', { name: 'Title' })
          .map(({ value }) => value)
      await screen.findAllByRole('textbox', { name: 'Title' })
      await waitFor(() => {
        expect(fields()).toEqual(['Plan', 'Plan'])
      })
      const typeIn = (index: number, value: string) => {
        const field = screen.getAllByRole('textbox', { name: 'Title' })[index]
        fireEvent.change(field as HTMLElement, { target: { value } })
      }

      typeIn(0, 'From the first')
      expect(fields()).toEqual(['From the first', 'From the first'])
      typeIn(1, 'From the second')
      expect(fields()).toEqual(['From the second', 'From the second'])
      await later(700)
      // One goes; what is typed in the other goes on.
      typeIn(1, 'From the second, longer')
      view.show([second])
      await later(60_000)

      expect(fields()).toEqual(['From the second, longer'])
      expect(requests(/^PATCH /).map(({ body }) => body)).toEqual([
        { title: 'From the second' },
        { title: 'From the second, longer' },
      ])
      expect((await stored())?.title).toBe('From the second, longer')
    })

    it('typed back after an answer was lost is sent, as the other one may have arrived', async () => {
      await open()
      const patch = holdRequests(server, /^PATCH /, 'answer')
      await type('Title', 'Plan B')
      await later(700)
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })
      expect((await stored())?.title).toBe('Plan B')
      await patch.fail()

      await type('Title', 'Plan')
      await nextPoll()

      await settled()
      expect(await field('Title')).toHaveValue('Plan')
      expect((await stored())?.title).toBe('Plan')
    })

    it('that ends as it was is not saved, and takes what came meanwhile', async () => {
      await open()
      await type('Title', 'Plan B')
      await type('Title', 'Plan')
      await api.updateNote(PLAN, { title: 'From elsewhere' })
      await later(700)
      await nextPoll()

      await waitFor(async () => {
        expect(await field('Title')).toHaveValue('From elsewhere')
      })
      expect(saves()).toEqual([])
    })

    it('stays one line, of 200 characters at most', async () => {
      await open()

      await type('Title', 'one\r\ntwo\tthree\u2028four')
      expect(await field('Title')).toHaveValue('one two three four')
      await type('Title', 'x'.repeat(300))
      expect(await field('Title')).toHaveValue('x'.repeat(200))
      await later(700)

      await settled()
      expect((await stored())?.title).toBe('x'.repeat(200))
    })

    it('of the top note is always "Notes"', async () => {
      show(<NotePanel noteKey={ROOT_NOTE} />)
      await settled()

      await type('Title', 'Mine')
      await later(700)

      expect(await field('Title')).toHaveValue('Notes')
      expect(status('title')).toBe('saved')
      expect(saves()).toEqual([])
    })
  })

  describe('renaming while the text is being saved', () => {
    it.each(['request', 'answer'] as const)('keeps both, with the %s held', async (what) => {
      await open('one')
      const put = holdRequests(server, /^PUT /, what)
      await type('Text', 'one\ntwo')
      await later(700)
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })

      await type('Title', 'Plan B')
      await later(700)
      await waitFor(async () => {
        expect((await stored())?.title).toBe('Plan B')
      })
      await put.release()

      await settled()
      expect(await stored()).toMatchObject({ title: 'Plan B', content: 'one\ntwo' })
      expect(await field('Text')).toHaveValue('one\ntwo')
      expect(await field('Title')).toHaveValue('Plan B')
      // And what is written next still goes on top.
      await type('Text', 'one\ntwo\nthree')
      await later(700)
      await settled()
      expect(await stored()).toMatchObject({ title: 'Plan B', content: 'one\ntwo\nthree' })
    })

    it('keeps both also when the answer to the new title comes last', async () => {
      await open('one')
      const patch = holdRequests(server, /^PATCH /, 'answer')
      await type('Title', 'Plan B')
      await later(700)
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })

      await type('Text', 'one\ntwo')
      await later(700)
      await waitFor(async () => {
        expect((await stored())?.content).toBe('one\ntwo')
      })
      await patch.release()

      await settled()
      expect(await field('Text')).toHaveValue('one\ntwo')
      expect(await stored()).toMatchObject({ title: 'Plan B', content: 'one\ntwo' })
    })
  })

  describe('the tree and the notes inside one', () => {
    const everything = (
      <>
        <Tree />
        <Inside noteKey={APPS} />
        <NotePanel noteKey={PLAN} />
      </>
    )

    it('follow what another device changes', async () => {
      show(everything)
      await settled()
      await waitFor(() => {
        expect(lines('Tree')).toEqual(['Notes', 'Notes / Apps', 'Notes / Apps / Plan'])
        expect(lines('Inside')).toEqual(['Plan: '])
      })

      await api.createNote({ key: HOME, title: 'Home', parentKey: APPS })
      await api.saveNote('note', PLAN, 'Ship it', 1)
      await nextPoll()

      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Home')
        expect(lines('Inside')).toEqual(['Plan: Ship it', 'Home: '])
      })
      expect(await field('Text')).toHaveValue('Ship it')

      await api.deleteNotes(HOME, 1)
      await nextPoll()
      await waitFor(() => {
        expect(lines('Tree')).toEqual(['Notes', 'Notes / Apps', 'Notes / Apps / Plan'])
        expect(lines('Inside')).toEqual(['Plan: Ship it'])
      })
    })

    it('are read once for all that a poll brings', async () => {
      show(everything)
      await settled()
      await nextPoll()
      sent = []

      await api.createNote({ key: HOME, title: 'Home', parentKey: APPS })
      await api.saveNote('note', APPS, 'About apps', 1)
      await nextPoll()

      await waitFor(() => {
        expect(lines('Inside')).toEqual(['Plan: ', 'Home: '])
      })
      expect(requests(/tree$/)).toHaveLength(1)
      expect(requests(/children$/)).toHaveLength(1)
    })

    it('follow what is written here, without waiting for the next poll', async () => {
      show(everything)
      await settled()

      await type('Text', 'Ship it')
      await later(700)
      await waitFor(() => {
        expect(lines('Inside')).toEqual(['Plan: Ship it'])
      })

      await type('Title', 'Plan B')
      await later(700)
      await waitFor(() => {
        expect(lines('Inside')).toEqual(['Plan B: Ship it'])
      })
      expect(requests(/changes\?/)).toEqual([])
    })

    it('show a note just renamed or made at once, before the tree is read again', async () => {
      show(everything)
      await settled()
      await waitFor(() => {
        expect(lines('Tree')).toHaveLength(3)
      })
      const reading = holdRequests(server, /tree$/)

      await type('Title', 'Plan B')
      await later(700)
      await waitFor(() => {
        expect(lines('Tree')).toEqual(['Notes', 'Notes / Apps', 'Notes / Apps / Plan B'])
      })
      const home = await api.createNote({ key: HOME, title: 'Home', parentKey: PLAN })
      act(() => {
        store(home)
      })
      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Plan B / Home')
      })

      // An answer older than what the tree has changes nothing in it.
      act(() => {
        store({ ...home, title: 'Older', revision: 0 })
      })
      await later(0)
      expect(lines('Tree')).toContain('Notes / Apps / Plan B / Home')
      await reading.release()
    })

    it('show a title saved while they are read for the first time', async () => {
      const reading = holdRequests(server, /(tree|children)$/, 'answer')
      show(everything)
      await settled()
      await waitFor(() => {
        expect(reading.count()).toBe(2)
      })
      await type('Title', 'Plan B')
      await later(700)
      await settled()

      await reading.release()

      await waitFor(() => {
        expect(lines('Tree')).toEqual(['Notes', 'Notes / Apps', 'Notes / Apps / Plan B'])
        expect(lines('Inside')).toEqual(['Plan B: '])
      })
      expect(requests(/changes\?/)).toEqual([])
    })

    it('show what another device changes while they are read for the first time', async () => {
      const reading = holdRequests(server, /(tree|children)$/, 'answer')
      show(everything)
      await settled()
      await waitFor(() => {
        expect(reading.count()).toBe(2)
      })
      await api.createNote({ key: HOME, title: 'Home', parentKey: APPS })
      await nextPoll()

      await reading.release()

      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Home')
        expect(lines('Inside')).toEqual(['Plan: ', 'Home: '])
      })
    })

    it('show a note just renamed at once also while they are being read again', async () => {
      show(everything)
      await settled()
      await waitFor(() => {
        expect(lines('Tree')).toHaveLength(3)
      })
      const reading = holdRequests(server, /tree$/)
      await api.createNote({ key: HOME, title: 'Home', parentKey: APPS })
      await nextPoll()
      await waitFor(() => {
        expect(reading.count()).toBe(1)
      })

      await type('Title', 'Plan B')
      await later(700)

      await settled()
      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Plan B')
      })
      await reading.release()
    })

    it('go on after a change of a kind this version does not know', async () => {
      const real = server.fetch
      server.fetch = async (input, init) => {
        const response = await real(input, init)
        if (!input.startsWith('/api/changes?')) return response
        const feed = (await response.json()) as { changes: { kind: string }[] }
        const [first] = feed.changes
        if (first === undefined) return Response.json(feed)
        const unknown = { ...first, kind: 'drawing', strokes: 3, title: 7 }
        return Response.json({ ...feed, changes: [unknown, ...feed.changes] })
      }
      show(everything)
      await settled()

      await api.saveNote('note', PLAN, 'Ship it', 1)
      await nextPoll()

      await waitFor(async () => {
        expect(await field('Text')).toHaveValue('Ship it')
      })
      expect(requests(/changes\?/).map(({ request }) => request)).toEqual([
        'GET /api/changes?since=2&notes=true',
      ])
    })

    it('are read again when the first poll that works finds how far the feed is', async () => {
      const cursor = holdRequests(server, /changes$/)
      show(everything)
      await cursor.fail()
      await settled()
      await waitFor(() => {
        expect(lines('Inside')).toEqual(['Plan: '])
      })
      await api.createNote({ key: HOME, title: 'Home', parentKey: APPS })

      await nextPoll()

      await waitFor(() => {
        expect(lines('Tree')).toContain('Notes / Apps / Home')
        expect(lines('Inside')).toEqual(['Plan: ', 'Home: '])
      })
    })
  })
})

describe('a title as it is typed or pasted', () => {
  it('has a space for each run of tabs, line breaks and control characters', () => {
    expect(cleanTitle('one\r\n\ttwo')).toBe('one two')
    expect(cleanTitle('a\u0000b\u0085c\u2029d')).toBe('a b c d')
    // The user's own spaces stay, also while the next word is not typed yet.
    expect(cleanTitle('two  spaces ')).toBe('two  spaces ')
  })

  it('is cut before a character that does not fit whole', () => {
    const before = 'x'.repeat(199)
    expect(cleanTitle(`${before}😀`)).toBe(before)
    expect(cleanTitle(`${before}e\u0301`)).toBe(before)
    expect(cleanTitle(`${'x'.repeat(195)}👩‍👩‍👧`)).toBe('x'.repeat(195))
    expect(cleanTitle(`${'x'.repeat(198)}😀`)).toBe(`${'x'.repeat(198)}😀`)
    // One that never ends is cut all the same, not dropped.
    expect(cleanTitle(`e${'\u0301'.repeat(300)}`)).toHaveLength(200)
  })

  it('is always one the server takes, and stays as it is when cleaned again', () => {
    const anything = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 400 }),
      fc.string({
        unit: fc.constantFrom('\n', '\t', '😀', '\ud83d', '\ude00', 'a'),
        maxLength: 400,
      }),
    )
    fc.assert(
      fc.property(anything, (typed) => {
        const title = cleanTitle(typed)
        expect(NoteTitle.safeParse(title).success).toBe(true)
        expect(title).not.toMatch(/\p{Cs}/u)
        expect(cleanTitle(title)).toBe(title)
      }),
    )
  })
})
