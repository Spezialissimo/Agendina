import { ChangesResponse, NoteResponse } from '@agendina/contract'
import { testDatabases } from '@agendina/db/testing'
import { sql } from 'kysely'
import { describe, expect, it, vi } from 'vitest'
import { NOW, useSignedInServer } from '../testing.ts'
import { changeNotes, findRow, leaveTombstones } from './repository.ts'

describe.each(testDatabases())('sync on $kind', ({ create }) => {
  const t = useSignedInServer(create)

  const save = async (key: string, content: string, baseRevision: number, as = t.cookie) =>
    (await t.server.saveNote('day', key, { content, baseRevision }, as)).note
  const remove = (key: string, baseRevision: number) =>
    t.server.request(`/api/notes/day/${key}?baseRevision=${baseRevision}`, {
      method: 'DELETE',
      cookie: t.cookie,
    })
  const changes = async (query: string, as = t.cookie) => {
    const res = await t.server.request(`/api/changes?${query}`, { cookie: as })
    expect(res.status).toBe(200)
    return ChangesResponse.parse(await res.json())
  }
  const summary = (feed: ChangesResponse) =>
    feed.changes.map((c) => `${c.key}@${c.revision}${c.deleted ? ' deleted' : ''}`)

  describe('deleting a note', () => {
    it('removes the page and its text, keeping only a tombstone', async () => {
      await save('2026-10-26', 'secret v1', 0)
      await save('2026-10-26', 'secret v2', 1)

      const res = await remove('2026-10-26', 2)

      expect(res.status).toBe(204)
      expect(
        (await t.server.request('/api/notes/day/2026-10-26', { cookie: t.cookie })).status,
      ).toBe(404)
      const rows = await t.handle.db
        .selectFrom('notes')
        .select(['content', 'revision', 'deleted_at'])
        .execute()
      expect(rows).toEqual([{ content: '', revision: 3, deleted_at: '2026-10-26T10:00:00.000Z' }])
      const history = await t.handle.db
        .selectFrom('note_revisions')
        .select(['revision', 'content'])
        .execute()
      expect(history).toEqual([{ revision: 3, content: '' }])
    })

    it('refuses to delete a page that changed since the client last saw it', async () => {
      await save('2026-10-26', 'v1', 0)
      await save('2026-10-26', 'v2', 1)

      const res = await remove('2026-10-26', 1)

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'stale_revision' })
      expect(
        (await t.server.request('/api/notes/day/2026-10-26', { cookie: t.cookie })).status,
      ).toBe(200)
    })

    it('answers 404 for a page that does not exist or is already deleted', async () => {
      expect((await remove('2026-10-26', 1)).status).toBe(404)
      await save('2026-10-26', 'v1', 0)
      await remove('2026-10-26', 1)

      expect((await remove('2026-10-26', 2)).status).toBe(404)
    })

    it('lets the page be written again, continuing its revisions', async () => {
      await save('2026-10-26', 'v1', 0)
      await remove('2026-10-26', 1)

      const note = await save('2026-10-26', 'fresh start', 0)

      expect(note).toMatchObject({ content: 'fresh start', revision: 3 })
      expect(
        NoteResponse.parse(
          await (await t.server.request('/api/notes/day/2026-10-26', { cookie: t.cookie })).json(),
        ).note.content,
      ).toBe('fresh start')
    })

    it('keeps an edit made on another device before it saw the deletion (edit wins)', async () => {
      await save('2026-10-26', 'v1', 0)
      await remove('2026-10-26', 1)

      const note = await save('2026-10-26', 'v1 edited offline', 1)

      expect(note).toMatchObject({ content: 'v1 edited offline', revision: 3 })
    })

    it.each(['', '?baseRevision=0', '?baseRevision=abc'])(
      'rejects the base revision %j',
      async (query) => {
        await save('2026-10-26', 'v1', 0)

        const res = await t.server.request(`/api/notes/day/2026-10-26${query}`, {
          method: 'DELETE',
          cookie: t.cookie,
        })

        expect(res.status).toBe(400)
      },
    )
  })

  describe('changes feed', () => {
    it('starts empty', async () => {
      expect(await changes('since=0')).toEqual({ changes: [], cursor: 0, hasMore: false })
    })

    it('lists the latest state of each changed note, oldest change first', async () => {
      await save('2026-10-24', 'a', 0)
      await save('2026-10-25', 'b', 0)
      await save('2026-10-24', 'a2', 1)

      const feed = await changes('since=0')

      expect(summary(feed)).toEqual(['2026-10-25@1', '2026-10-24@2'])
      expect(feed.changes[1]).toMatchObject({ kind: 'day', content: 'a2', deleted: false })
      expect(feed.hasMore).toBe(false)
    })

    it('returns only what changed after the cursor', async () => {
      await save('2026-10-24', 'a', 0)
      const first = await changes('since=0')
      await save('2026-10-25', 'b', 0)

      const next = await changes(`since=${first.cursor}`)

      expect(summary(next)).toEqual(['2026-10-25@1'])
      expect(await changes(`since=${next.cursor}`)).toEqual({
        changes: [],
        cursor: next.cursor,
        hasMore: false,
      })
    })

    it('pages through long feeds', async () => {
      for (let day = 20; day <= 24; day++) await save(`2026-10-${day}`, `day ${day}`, 0)

      const page1 = await changes('since=0&limit=2')
      const page2 = await changes(`since=${page1.cursor}&limit=2`)
      const page3 = await changes(`since=${page2.cursor}&limit=2`)

      expect([summary(page1), summary(page2), summary(page3)]).toEqual([
        ['2026-10-20@1', '2026-10-21@1'],
        ['2026-10-22@1', '2026-10-23@1'],
        ['2026-10-24@1'],
      ])
      expect([page1.hasMore, page2.hasMore, page3.hasMore]).toEqual([true, true, false])
    })

    it('includes deletions without their text', async () => {
      await save('2026-10-24', 'private', 0)
      await remove('2026-10-24', 1)

      const feed = await changes('since=0')

      expect(feed.changes).toEqual([
        expect.objectContaining({ key: '2026-10-24', revision: 2, deleted: true, content: '' }),
      ])
    })

    it('records nothing for saves that change nothing or conflict', async () => {
      await save('2026-10-24', 'line', 0)
      const before = await changes('since=0')

      await save('2026-10-24', 'line', 1)
      await save('2026-10-24', 'line changed', 1)
      const conflict = await t.server.request('/api/notes/day/2026-10-24', {
        method: 'PUT',
        cookie: t.cookie,
        body: { content: 'line changed differently', baseRevision: 1 },
      })
      expect(conflict.status).toBe(409)

      const after = await changes(`since=${before.cursor}`)
      expect(summary(after)).toEqual(['2026-10-24@2'])
      expect(after.cursor).toBe(before.cursor + 1)
    })

    it('shows each user only their own changes', async () => {
      await t.server.request('/api/admin/settings', {
        method: 'PUT',
        cookie: t.cookie,
        body: { signupOpen: true },
      })
      const other = await t.server.signup('other@example.com')
      await save('2026-10-24', 'mine', 0)

      expect(await changes('since=0', other)).toEqual({ changes: [], cursor: 0, hasMore: false })
    })

    it('without a cursor, tells only where the feed is now, to follow it from there', async () => {
      expect(await changes('')).toEqual({ changes: [], cursor: 0, hasMore: false })
      await save('2026-10-24', 'a', 0)
      await save('2026-10-24', 'a2', 1)

      const now = await changes('')
      await save('2026-10-25', 'b', 0)

      expect(now).toEqual({ changes: [], cursor: 2, hasMore: false })
      expect(summary(await changes(`since=${now.cursor}`))).toEqual(['2026-10-25@1'])
    })

    describe('with notes', () => {
      const NOTE = 'aaaaaaaa-0000-4000-8000-000000000000'
      const OTHER_NOTE = 'bbbbbbbb-0000-4000-8000-000000000000'
      const makeNote = async (key: string) => {
        const res = await t.server.request('/api/notes/note', {
          method: 'POST',
          cookie: t.cookie,
          body: { key, title: 'Ideas', parentKey: 'root' },
        })
        expect(res.status).toBe(201)
      }

      it('sends notes only to a client that asks for them', async () => {
        await save('2026-10-24', 'a', 0)
        await makeNote(NOTE)

        const without = await changes('since=0')
        const withNotes = await changes('since=0&notes=true')

        expect(summary(without)).toEqual(['2026-10-24@1'])
        expect(summary(withNotes)).toEqual(['2026-10-24@1', `${NOTE}@1`])
        expect(withNotes.changes[1]).toMatchObject({
          kind: 'note',
          title: 'Ideas',
          parentKey: 'root',
          deleted: false,
        })
        expect(without.cursor).toBe(withNotes.cursor)
      })

      it('a feed page of notes only moves the cursor for a client that did not ask for notes', async () => {
        await makeNote(NOTE)
        await makeNote(OTHER_NOTE)
        await save('2026-10-24', 'a', 0)

        const page1 = await changes('since=0&limit=2')
        const page2 = await changes(`since=${page1.cursor}&limit=2`)

        expect(page1).toEqual({ changes: [], cursor: 2, hasMore: true })
        expect(summary(page2)).toEqual(['2026-10-24@1'])
        expect(page2).toMatchObject({ cursor: 3, hasMore: false })
      })

      it('still sends templates to every client', async () => {
        const res = await t.server.request('/api/templates/day', {
          method: 'PUT',
          cookie: t.cookie,
          body: { content: '## Today', baseRevision: 0 },
        })
        expect(res.status).toBe(200)

        expect((await changes('since=0')).changes).toMatchObject([{ kind: 'template' }])
      })
    })

    it.each([
      'since=',
      'since=%20',
      'since=1.5',
      'since=-1',
      'since=abc',
      'since=0&limit=0',
      'since=0&limit=1001',
    ])('rejects %j', async (query) => {
      const res = await t.server.request(`/api/changes?${query}`, { cookie: t.cookie })

      expect(res.status).toBe(400)
    })

    it('requires a signed-in user', async () => {
      expect((await t.server.request('/api/changes?since=0')).status).toBe(401)
    })
  })
})

function signal() {
  let send = () => {}
  const sent = new Promise<void>((resolve) => (send = resolve))
  return { sent, send }
}

// SQLite has one connection and runs transactions one at a time: nothing can be read meanwhile.
const postgres = testDatabases().filter(({ kind }) => kind === 'postgres')

describe.each(postgres)('changes feed during a change on $kind', ({ create }) => {
  const t = useSignedInServer(create)

  const save = (key: string) =>
    t.server.saveNote('day', key, { content: 'text', baseRevision: 0 }, t.cookie)
  const changes = async (query: string) =>
    ChangesResponse.parse(
      await (await t.server.request(`/api/changes?${query}`, { cookie: t.cookie })).json(),
    )
  const summary = (feed: ChangesResponse) =>
    feed.changes.map((c) => `${c.key}@${c.revision}${c.deleted ? ' deleted' : ''}`)

  it('shows nothing of an open change, no cursor beyond it, and misses nothing afterwards', async () => {
    const { db } = t.handle
    await save('2026-10-24')
    const { id: userId } = await db.selectFrom('users').select('id').executeTakeFirstOrThrow()
    // One connection each for the open change, the save that waits for it and the reader.
    await Promise.all([1, 2, 3].map(() => sql`select 1`.execute(db)))

    const written = signal()
    const commit = signal()
    const open = changeNotes(db, userId, async (trx) => {
      const row = await findRow(trx, userId, 'day', '2026-10-24')
      if (row === undefined) throw new Error('the page is not there')
      await leaveTombstones(trx, userId, [row], NOW)
      written.send()
      await commit.sent
    })
    try {
      await Promise.race([written.sent, open])
      let saved = false
      const next = save('2026-10-25').then(() => (saved = true))
      await vi.waitFor(async () => {
        const waiting = await sql`
          select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `.execute(db)
        expect(saved || waiting.rows.length > 0).toBe(true)
      })

      const during = await changes('since=0')
      expect(summary(during)).toEqual(['2026-10-24@1'])
      expect(during).toMatchObject({ cursor: 1, hasMore: false })
      expect((await changes('')).cursor).toBe(1)

      commit.send()
      await Promise.all([open, next])

      const after = await changes(`since=${during.cursor}`)
      expect(summary(after)).toEqual(['2026-10-24@2 deleted', '2026-10-25@1'])
      expect(after.cursor).toBe(3)
    } finally {
      commit.send()
      await open
    }
  })
})
