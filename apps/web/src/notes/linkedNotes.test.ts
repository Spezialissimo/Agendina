import type { Note } from '@agendina/contract'
import { ROOT_NOTE } from '@agendina/core'
import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { Session } from '../auth/session.ts'
import { pageDocumentOf, type PageDocument } from '../editor/pageDocument.ts'
import { withoutLinksTo } from '../editor/pageLinks.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { dropDeleted, type Desk } from './deleteNote.ts'
import { LinkedNotes } from './linkedNotes.ts'
import { markOutdated } from './useNoteTree.ts'

const KEY = '3f2a0000-0000-4000-8000-000000000001'
const OTHER = '3f2a0000-0000-4000-8000-000000000002'
const DAY = '2026-12-26'
const NEW = { title: 'packing list', parentKey: ROOT_NOTE }

describe('withoutLinksTo', () => {
  const written = [{ link: `[packing list](/note/${KEY})`, typed: '[[packing list' }]

  it('puts back what was typed, and leaves everything else', () => {
    const text = `a [packing list](/note/${KEY}), [Home](/note/${OTHER}) and [packing list](/note/${KEY})`
    expect(withoutLinksTo(text, KEY, written)).toBe(
      `a [[packing list, [Home](/note/${OTHER}) and [[packing list`,
    )
  })

  it('keeps the words, as they are written, of one that was changed', () => {
    expect(withoutLinksTo(`my [**big** \\[list\\]](/note/${KEY})!`, KEY, written)).toBe(
      'my **big** \\[list\\]!',
    )
  })
})

describe('a note made for a link', () => {
  let server: TestServer
  /** Another device. */
  let other: Api
  let session: Session
  let notes: LinkedNotes
  let page: PageDocument
  let close: () => void
  /** What becomes of the requests to make a note, in turn; those after that arrive. */
  let creations: ('lost' | 'refused' | 'held')[]
  /** Loses the one that is held. */
  let failHeld: () => void
  let queryClient: QueryClient
  let desk: Desk
  let asked: number

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    other = new Api(server.fetch)
    creations = []
    asked = 0
    const api = new Api(async (input, init) => {
      if (init?.method === 'POST') {
        asked += 1
        const outcome = creations.shift()
        if (outcome === 'held') {
          await new Promise<void>((resolve) => {
            failHeld = resolve
          })
        }
        if (outcome === 'lost' || outcome === 'held') throw new TypeError('Failed to fetch')
        if (outcome === 'refused') return Response.json({ error: 'nope' }, { status: 400 })
      }
      return server.fetch(input, init)
    })
    session = new Session()
    queryClient = new QueryClient()
    desk = { api, session, queryClient, unresolved: session.unresolved }
    notes = new LinkedNotes(desk)
    page = pageDocumentOf('day', DAY, desk)
    close = page.open()
  })

  afterEach(async () => {
    session.end()
    await server.close()
  })

  const load = async (content: string) => {
    let note: Note | null = null
    if (content !== '') {
      const saved = await other.saveNote('day', DAY, content, 0)
      if (saved.status === 'saved') note = saved.note
    }
    page.take({ note, template: null })
  }
  const link = () => {
    const written = notes.make(NEW, page, '[[packing list')
    page.edit(`mine ${written}`)
    return written
  }

  it('leaves the other version of a conflict to be decided, without the link', async () => {
    await load('line')
    creations = ['lost', 'refused']
    link()
    await other.saveNote('day', DAY, 'theirs', 1)

    await vi.waitFor(() => {
      expect(page.get().conflict).toBeDefined()
      expect(page.get().notMade).toBe('packing list')
    }, 4000)

    const { text, conflict } = page.get()
    expect(text).toBe('mine [[packing list')
    expect(conflict?.current.content).toBe('theirs')
    expect(JSON.stringify(conflict?.chunks)).not.toContain('/note/')
  })

  it('is asked for once more as the tab closes, which would cut off the first request', async () => {
    await load('')
    creations = ['lost']
    link()
    await vi.waitFor(() => {
      expect(asked).toBe(1)
    })

    expect(session.saveOnClosing()).toBe(true)

    await vi.waitFor(async () => {
      expect((await other.noteTree()).map(({ title }) => title)).toEqual(['packing list'])
    })
  })

  it('is waited for before signing out, and so is the text without a link that is not made', async () => {
    await load('')
    creations = ['refused']
    link()
    close()

    expect(await session.saveAll()).toBe(0)

    expect((await other.getNote('day', DAY))?.content).toBe('mine [[packing list')
  })

  it('is given up once signed out', async () => {
    await load('')
    creations = ['lost']
    link()
    await vi.waitFor(() => {
      expect(asked).toBe(1)
    })
    session.end()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(asked).toBe(1)
    expect(page.get()).toMatchObject({ text: '', notMade: undefined })
  })

  it('is said to be missing once: not again after the page was left', async () => {
    await load('')
    creations = ['refused']
    link()
    close()
    await vi.waitFor(() => {
      expect(page.get()).toMatchObject({ notMade: 'packing list', status: 'loading' })
    }, 3000)
    page.open()()
    expect(page.get().notMade).toBeUndefined()
  })

  describe('on a note that is deleted meanwhile', () => {
    const HOME = OTHER
    const INSIDE = '3f2a0000-0000-4000-8000-000000000003'
    let home: PageDocument

    /** The link on `key`, left at once, whose note is refused once `fail` is called. */
    const linkOn = async (key: string) => {
      await other.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
      await other.createNote({ key: INSIDE, title: 'Inside', parentKey: HOME })
      queryClient.setQueryData(['noteTree'], await other.noteTree())
      const note = await other.getNote('note', key)
      queryClient.setQueryData(['note', 'note', key], note)
      home = pageDocumentOf('note', key, desk)
      const leave = home.open()
      home.take({ note, template: null })
      creations = ['held', 'refused']
      home.edit(`about ${notes.make(NEW, home, '[[packing list')}`)
      leave()
      await vi.waitFor(async () => {
        expect((await other.getNote('note', key))?.content).toMatch(/^about \[packing/)
        expect(home.unsaved()).toBe(false)
      })
    }
    const fail = async () => {
      failHeld()
      await vi.waitFor(() => {
        expect(asked).toBe(2)
      }, 3000)
      await new Promise((resolve) => setTimeout(resolve, 100))
      await session.saveAll()
    }
    const titles = async () => (await other.noteTree()).map(({ title }) => title)

    it.each([
      ['that note', HOME],
      ['one inside it', INSIDE],
    ])('here: %s does not come back', async (_, key) => {
      await linkOn(key)
      await other.deleteNotes(HOME, 2)
      await dropDeleted(desk, [HOME, INSIDE], false)
      expect(home.get()).toMatchObject({ text: '', status: 'loading' })
      await fail()
      expect(await titles()).toEqual([])
      expect(home.get()).toMatchObject({ text: '', notMade: undefined })
    })

    it.each([
      ['that note, as the news says', HOME, true],
      ['one inside it, as the news says', INSIDE, true],
      ['that note, as the tree says', HOME, false],
      ['one inside it, as the tree says', INSIDE, false],
    ])('on another device: %s, does not come back', async (_, key, news) => {
      await linkOn(key)
      await other.deleteNotes(HOME, 2)
      if (news) markOutdated(queryClient, { key, deleted: true, revision: 9 })
      else queryClient.setQueryData(['noteTree'], await other.noteTree())
      await fail()
      expect(await titles()).toEqual([])
      expect(home.get().text).toBe('')
    })

    it('goes on in one that is there, without the link', async () => {
      await linkOn(HOME)
      await fail()
      expect((await other.getNote('note', HOME))?.content).toBe('about [[packing list')
    })
  })
})
