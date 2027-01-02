import {
  ChangesResponse,
  NoteConflict,
  NoteResponse,
  NotesResponse,
  NoteTreeResponse,
  SaveNoteResponse,
  type Note,
} from '@agendina/contract'
import { buildNoteTree, noteSetId } from '@agendina/core'
import { testDatabases } from '@agendina/db/testing'
import { sql } from 'kysely'
import { beforeEach, describe, expect, it } from 'vitest'
import { NOW, createTestServer, useSignedInServer } from '../testing.ts'

/** A note's key, readable in failures: `id('a')`. */
const id = (letter: string) => `${letter.repeat(8)}-0000-4000-8000-000000000000`
const [A, B, C, D] = [id('a'), id('b'), id('c'), id('d')]
const NOBODY = id('f')

describe.each(testDatabases())('the note tree on $kind', ({ create }) => {
  const t = useSignedInServer(create)
  /** The writes sent so far with `send`: each is a minute after the one before. */
  let writes: number
  let server: ReturnType<typeof createTestServer>
  beforeEach(() => {
    writes = 0
    server = createTestServer(t.handle, {
      now: () => new Date(NOW.getTime() + 60_000 * Math.max(0, writes - 1)),
    })
  })

  const send = (method: string, path: string, body?: unknown, as = t.cookie) => {
    if (method !== 'GET') writes++
    return server.request(`/api${path}`, { method, cookie: as, body })
  }
  const post = (key: string, title: string, parentKey: string, as = t.cookie) =>
    send('POST', '/notes/note', { key, title, parentKey }, as)
  const patch = (key: string, body: { title?: string; parentKey?: string }, as = t.cookie) =>
    send('PATCH', `/notes/note/${key}`, body, as)
  const put = (key: string, body: Record<string, unknown>, as = t.cookie) =>
    send('PUT', `/notes/note/${key}`, body, as)
  const remove = (key: string, count: number, as = t.cookie) =>
    send('DELETE', `/notes/note/${key}?count=${String(count)}`, undefined, as)

  const expectError = async (res: Response, status: number, code: string) => {
    expect({ status: res.status, body: await res.json() }).toEqual({
      status,
      body: { error: code },
    })
  }
  const noteOf = async (res: Response, status = 200): Promise<Note> => {
    expect(res.status).toBe(status)
    return NoteResponse.parse(await res.json()).note
  }
  const savedOf = async (res: Response) => {
    expect(res.status).toBe(200)
    return SaveNoteResponse.parse(await res.json())
  }
  const make = async (key: string, title: string, parentKey = 'root', as = t.cookie) =>
    noteOf(await post(key, title, parentKey, as), 201)
  const read = async (key: string) => noteOf(await send('GET', `/notes/note/${key}`))
  const tree = async (as = t.cookie) => {
    const res = await send('GET', '/notes/tree', undefined, as)
    expect(res.status).toBe(200)
    return NoteTreeResponse.parse(await res.json()).notes
  }
  const children = async (key: string, as = t.cookie) => {
    const res = await send('GET', `/notes/note/${key}/children`, undefined, as)
    expect(res.status).toBe(200)
    return NotesResponse.parse(await res.json()).notes
  }
  const titles = (notes: { title: string | null }[]) => notes.map((note) => note.title)
  const changes = async (query: string, as = t.cookie) => {
    const res = await send('GET', `/changes?${query}`, undefined, as)
    expect(res.status).toBe(200)
    return ChangesResponse.parse(await res.json())
  }
  const cursor = async () => (await changes('')).cursor
  const history = (key: string) =>
    t.handle.db
      .selectFrom('note_revisions')
      .innerJoin('notes', 'notes.id', 'note_revisions.note_id')
      .select(['note_revisions.revision', 'note_revisions.content'])
      .where('notes.key', '=', key)
      .orderBy('note_revisions.revision')
      .execute()
  const otherAccount = async () => {
    await send('PUT', '/admin/settings', { signupOpen: true })
    return server.signup('other@example.com')
  }

  it.each([
    ['GET', '/notes/tree'],
    ['GET', `/notes/note/${A}`],
    ['GET', '/notes/note/root/children'],
    ['POST', '/notes/note'],
    ['PUT', `/notes/note/${A}`],
    ['PATCH', `/notes/note/${A}`],
    ['DELETE', `/notes/note/${A}?count=1`],
  ])('%s %s requires a signed-in user', async (method, path) => {
    const body = method === 'GET' || method === 'DELETE' ? undefined : {}

    await expectError(await server.request(`/api${path}`, { method, body }), 401, 'unauthorized')
  })

  describe('creating', () => {
    it('makes an empty note with a title and a place', async () => {
      const note = await make(A, 'Ideas')

      expect(note).toEqual({
        kind: 'note',
        key: A,
        content: '',
        revision: 1,
        templateId: null,
        templateRevision: null,
        title: 'Ideas',
        parentKey: 'root',
        updatedAt: '2026-10-26T10:00:00.000Z',
      })
      expect(await read(A)).toEqual(note)
      expect(await history(A)).toEqual([{ revision: 1, content: '' }])
    })

    it('makes a note inside another', async () => {
      await make(A, 'Ideas')

      expect(await make(B, 'Apps', A)).toMatchObject({ title: 'Apps', parentKey: A })
    })

    it('sent again, answers with the note as it is, and changes nothing', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps')
      await savedOf(await put(A, { content: 'text', baseRevision: 1 }))
      const before = await cursor()

      const note = await noteOf(await post(A, 'Another title', B))

      expect(note).toMatchObject({
        content: 'text',
        revision: 2,
        title: 'Ideas',
        parentKey: 'root',
      })
      expect(await cursor()).toBe(before)
      expect(await tree()).toHaveLength(2)
    })

    it('sent again after its parent was deleted, still answers with the note', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await patch(B, { parentKey: 'root' })
      await remove(A, 1)

      expect(await noteOf(await post(B, 'Apps', A))).toMatchObject({ parentKey: 'root' })
    })

    it('sent twice at once, makes one note', async () => {
      await Promise.all([1, 2].map(() => sql`select 1`.execute(t.handle.db)))

      const answers = await Promise.all([post(A, 'Ideas', 'root'), post(A, 'Ideas', 'root')])

      expect(answers.map((res) => res.status).sort()).toEqual([200, 201])
      expect(await tree()).toHaveLength(1)
    })

    it('does not bring a deleted note back', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      await expectError(await post(A, 'Ideas', 'root'), 409, 'note_deleted')
      expect(await tree()).toEqual([])
    })

    it('refuses a parent that does not exist, was deleted, or is the note itself', async () => {
      await make(B, 'Gone')
      await remove(B, 1)

      for (const parent of [NOBODY, B, A]) {
        await expectError(await post(A, 'Ideas', parent), 400, 'invalid_parent')
      }
      expect(await tree()).toEqual([])
    })

    it('refuses to go inside a note that waits for it', async () => {
      // Brought back with a parent the server never saw, which then arrives.
      await savedOf(await put(B, { content: 'b', baseRevision: 0, title: 'B', parentKey: A }))

      await expectError(await post(A, 'A', B), 400, 'invalid_parent')
    })

    it.each([
      ['the top note', { key: 'root', title: 'Notes', parentKey: 'root' }],
      ['no parent', { key: A, title: 'Ideas' }],
      ['two lines', { key: A, title: 'a\nb', parentKey: 'root' }],
    ])('refuses %s', async (_, body) => {
      await expectError(await send('POST', '/notes/note', body), 400, 'invalid_request')
    })
  })

  describe('reading the tree', () => {
    it('is empty before there are notes', async () => {
      expect(await tree()).toEqual([])
      expect(await children('root')).toEqual([])
    })

    it('lists every living note without its text, and nothing else', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await make(C, 'Gone')
      await remove(C, 1)
      await server.saveNote('day', '2026-10-26', { content: 'day', baseRevision: 0 }, t.cookie)

      const res = await send('GET', '/notes/tree')

      expect(await res.json()).toEqual({
        notes: [
          {
            key: A,
            title: 'Ideas',
            parentKey: 'root',
            createdAt: '2026-10-26T10:00:00.000Z',
            revision: 1,
          },
          {
            key: B,
            title: 'Apps',
            parentKey: A,
            createdAt: '2026-10-26T10:01:00.000Z',
            revision: 1,
          },
        ],
      })
    })

    it('lists the top note once it was written in, titled Notes', async () => {
      await savedOf(await put('root', { content: 'Hello', baseRevision: 0 }))

      expect(await tree()).toEqual([
        expect.objectContaining({ key: 'root', title: 'Notes', parentKey: null }),
      ])
    })
  })

  describe('reading what is inside a note', () => {
    it('lists the notes directly inside, with text, in the order they were made', async () => {
      await make(A, 'Ideas')
      await make(D, 'First', A)
      await make(C, 'Second', A)
      await make(B, 'Deeper', C)
      await savedOf(await put(D, { content: 'text of first', baseRevision: 1 }))

      const inside = await children(A)

      expect(titles(inside)).toEqual(['First', 'Second'])
      expect(inside[0]).toEqual(await read(D))
      expect(titles(await children('root'))).toEqual(['Ideas'])
      expect(await children(B)).toEqual([])
    })

    it('lists in the top note also what lost its parent or is in a loop', async () => {
      await make(A, 'Loop a')
      await make(B, 'Loop b')
      await make(C, 'Lost')
      await make(D, 'Inside the loop', B)
      for (const [key, parent] of [
        [A, B],
        [B, A],
        [C, NOBODY],
      ] as const) {
        await t.handle.db
          .updateTable('notes')
          .set({ parent_key: parent })
          .where('key', '=', key)
          .execute()
      }

      expect(titles(await children('root'))).toEqual(['Loop a', 'Loop b', 'Lost'])
      expect(titles(await children(B))).toEqual(['Inside the loop'])
    })

    it('answers 404 for a note that does not exist or was deleted', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      for (const key of [A, NOBODY]) {
        await expectError(await send('GET', `/notes/note/${key}/children`), 404, 'not_found')
        await expectError(await send('GET', `/notes/note/${key}`), 404, 'not_found')
      }
    })
  })

  describe('changing the title or the place', () => {
    it('a title or a place change is a new revision with the same text, and is in the feed', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps')
      await savedOf(await put(A, { content: 'text', baseRevision: 1 }))
      const before = await cursor()

      const renamed = await noteOf(await patch(A, { title: 'Plans' }))
      const moved = await noteOf(await patch(A, { parentKey: B }))

      expect(renamed).toMatchObject({
        content: 'text',
        revision: 3,
        title: 'Plans',
        parentKey: 'root',
        updatedAt: '2026-10-26T10:03:00.000Z',
      })
      expect(moved).toMatchObject({
        content: 'text',
        revision: 4,
        title: 'Plans',
        parentKey: B,
        updatedAt: '2026-10-26T10:04:00.000Z',
      })
      expect(await read(A)).toEqual(moved)
      expect((await history(A)).slice(1)).toEqual(
        [2, 3, 4].map((revision) => ({ revision, content: 'text' })),
      )
      expect((await changes(`since=${String(before)}&notes=true`)).changes).toEqual([
        { ...moved, deleted: false },
      ])
      expect((await tree())[0]).toMatchObject({ key: A, createdAt: '2026-10-26T10:00:00.000Z' })
    })

    it('changes both at once', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps')

      expect(await noteOf(await patch(A, { title: 'Plans', parentKey: B }))).toMatchObject({
        title: 'Plans',
        parentKey: B,
        revision: 2,
      })
    })

    it('the same title again makes no new revision', async () => {
      const note = await make(A, 'Ideas')
      const before = await cursor()

      expect(await noteOf(await patch(A, { title: 'Ideas', parentKey: 'root' }))).toEqual(note)
      expect(await cursor()).toBe(before)
    })

    it('renaming while a text is being saved keeps both', async () => {
      await make(A, 'Ideas')
      const { note } = await savedOf(await put(A, { content: 'one\ntwo', baseRevision: 1 }))

      await noteOf(await patch(A, { title: 'Plans' }))
      const saved = await savedOf(
        await put(A, { content: 'one\ntwo\nthree', baseRevision: note.revision }),
      )

      expect(saved.note).toMatchObject({ content: 'one\ntwo\nthree', title: 'Plans', revision: 4 })
      expect(await read(A)).toEqual(saved.note)
    })

    it('refuses a parent that is missing, the note itself or inside it, and changes nothing', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await make(C, 'Agendina', B)
      const before = await cursor()

      for (const parentKey of [NOBODY, A, B, C]) {
        await expectError(await patch(A, { title: 'Lost?', parentKey }), 400, 'invalid_parent')
      }

      expect(await read(A)).toMatchObject({ title: 'Ideas', parentKey: 'root', revision: 1 })
      expect(await cursor()).toBe(before)
    })

    it('renames a note whose parent is gone, and can move it to a place that exists', async () => {
      await savedOf(await put(A, { content: 'a', baseRevision: 0, title: 'A', parentKey: NOBODY }))

      expect(await noteOf(await patch(A, { title: 'Found' }))).toMatchObject({ title: 'Found' })
      expect(await noteOf(await patch(A, { parentKey: 'root' }))).toMatchObject({
        parentKey: 'root',
      })
    })

    it('two moves at once cannot make a loop', async () => {
      await make(A, 'A')
      await make(B, 'B')
      await Promise.all([1, 2].map(() => sql`select 1`.execute(t.handle.db)))

      const answers = await Promise.all([patch(A, { parentKey: B }), patch(B, { parentKey: A })])

      expect(answers.map((res) => res.status).sort()).toEqual([200, 400])
      const inTop = (await tree()).filter((note) => note.parentKey === 'root')
      expect(inTop).toHaveLength(1)
    })

    it('answers 404 for a note that does not exist or was deleted', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      for (const key of [A, NOBODY]) {
        await expectError(await patch(key, { title: 'x' }), 404, 'not_found')
      }
    })

    it('refuses to change the top note, stored or not', async () => {
      await expectError(await patch('root', { title: 'Mine' }), 400, 'invalid_request')
      await savedOf(await put('root', { content: 'Hello', baseRevision: 0 }))

      await expectError(await patch('root', { title: 'Mine' }), 400, 'invalid_request')
    })
  })

  describe('writing', () => {
    it('stores the text of the top note when it is first written, as Notes', async () => {
      await expectError(await send('GET', '/notes/note/root'), 404, 'not_found')

      const { note } = await savedOf(
        await put('root', { content: 'Hello', baseRevision: 0, title: 'Mine', parentKey: 'root' }),
      )

      expect(note).toMatchObject({ content: 'Hello', title: 'Notes', parentKey: null, revision: 1 })
      expect(await read('root')).toEqual(note)
    })

    it('ignores a title and a place sent for a note that is there', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps')

      const { note } = await savedOf(
        await put(A, { content: 'text', baseRevision: 1, title: 'Old title', parentKey: B }),
      )

      expect(note).toMatchObject({ content: 'text', title: 'Ideas', parentKey: 'root' })
    })

    it('ignores a title and a place sent for a day', async () => {
      const res = await send('PUT', '/notes/day/2026-10-26', {
        content: 'text',
        baseRevision: 0,
        title: 'Monday',
        parentKey: 'root',
      })

      expect((await savedOf(res)).note).toMatchObject({ title: null, parentKey: null })
    })

    it('reports a conflict as for pages, saving nothing', async () => {
      await make(A, 'Ideas')
      await savedOf(await put(A, { content: 'line', baseRevision: 1 }))
      await savedOf(await put(A, { content: 'line theirs', baseRevision: 2 }))

      const res = await put(A, { content: 'line mine', baseRevision: 2 })

      expect(res.status).toBe(409)
      expect(NoteConflict.parse(await res.json()).current).toEqual(await read(A))
      expect(await read(A)).toMatchObject({ content: 'line theirs', title: 'Ideas', revision: 3 })
    })

    it('refuses text for a note that is not there without a title and a place', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      for (const key of [A, NOBODY]) {
        for (const place of [{}, { title: 'Ideas' }, { parentKey: 'root' }]) {
          await expectError(
            await put(key, { content: 'x', baseRevision: 0, ...place }),
            404,
            'not_found',
          )
        }
      }
      expect(await tree()).toEqual([])
    })

    it('makes a note that was never there from its text, title and place', async () => {
      const { note } = await savedOf(
        await put(A, { content: 'x', baseRevision: 0, title: 'Ideas', parentKey: 'root' }),
      )

      expect(note).toMatchObject({ content: 'x', title: 'Ideas', parentKey: 'root', revision: 1 })
    })

    it('refuses a template revision', async () => {
      await make(A, 'Ideas')

      await expectError(
        await put(A, { content: 'x', baseRevision: 1, templateRevision: 1 }),
        400,
        'invalid_template_revision',
      )
    })

    it.each(['ideas', A.toUpperCase(), '2026-10-26'])('refuses the key %j', async (key) => {
      await expectError(
        await put(key, { content: 'x', baseRevision: 0, title: 'x', parentKey: 'root' }),
        400,
        'invalid_request',
      )
    })
  })

  describe('bringing a deleted note back', () => {
    it('text saved on a deleted note brings it back with its title and place, reachable in the tree', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await savedOf(await put(B, { content: 'v1', baseRevision: 1 }))
      await remove(A, 2)

      const { note } = await savedOf(
        await put(B, { content: 'v1 edited', baseRevision: 2, title: 'Apps', parentKey: A }),
      )

      expect(note).toMatchObject({
        content: 'v1 edited',
        title: 'Apps',
        parentKey: A,
        revision: 4,
      })
      const notes = await tree()
      expect(notes).toEqual([
        expect.objectContaining({ key: B, title: 'Apps', createdAt: '2026-10-26T10:01:00.000Z' }),
      ])
      expect(buildNoteTree(notes).parentOf(B)).toBe('root')
      expect(await children('root')).toEqual([note])
    })

    it('also when its text is empty', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      const { note } = await savedOf(
        await put(A, { content: '', baseRevision: 1, title: 'Ideas', parentKey: 'root' }),
      )

      expect(note).toMatchObject({ content: '', title: 'Ideas', revision: 3 })
      expect(await read(A)).toEqual(note)
    })

    it('asks, instead of doubling a line, when its title came back first with the old text', async () => {
      await make(A, 'Ideas')
      await savedOf(await put(A, { content: 'milk', baseRevision: 1 }))
      await remove(A, 1)
      // Renamed and written in on another device meanwhile: that sends the title first.
      const place = { title: 'Shopping', parentKey: 'root' }
      const { note } = await savedOf(await put(A, { content: 'milk', baseRevision: 2, ...place }))

      const res = await put(A, { content: 'milk\n\neggs', baseRevision: 2, ...place })

      expect(res.status).toBe(409)
      expect(NoteConflict.parse(await res.json()).current).toEqual(note)
      expect(await read(A)).toMatchObject({ content: 'milk', title: 'Shopping' })
    })

    it('never puts it inside itself', async () => {
      await make(A, 'A')
      await make(B, 'B', A)
      await remove(A, 2)
      await savedOf(await put(B, { content: 'b', baseRevision: 1, title: 'B', parentKey: A }))

      const { note } = await savedOf(
        await put(A, { content: 'a', baseRevision: 1, title: 'A', parentKey: B }),
      )

      expect(note.parentKey).toBe('root')
      expect(titles(await children('root'))).toEqual(['A'])
      expect(titles(await children(A))).toEqual(['B'])
    })
  })

  describe('deleting', () => {
    it('deletes the note and everything inside it, keeping only tombstones', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await make(C, 'Agendina', B)
      await make(D, 'Stays')
      await savedOf(await put(C, { content: 'secret', baseRevision: 1 }))

      const res = await remove(A, 3)

      expect(res.status).toBe(204)
      expect(titles(await tree())).toEqual(['Stays'])
      const rows = await t.handle.db
        .selectFrom('notes')
        .select(['key', 'content', 'title', 'parent_key', 'revision', 'deleted_at'])
        .where('key', '!=', D)
        .orderBy('key')
        .execute()
      const deleted_at = '2026-10-26T10:05:00.000Z'
      expect(rows).toEqual([
        { key: A, content: '', title: null, parent_key: 'root', revision: 2, deleted_at },
        { key: B, content: '', title: null, parent_key: A, revision: 2, deleted_at },
        { key: C, content: '', title: null, parent_key: B, revision: 3, deleted_at },
      ])
      expect(await history(C)).toEqual([{ revision: 3, content: '' }])
    })

    it('deleting a tree read one change at a time shows every deletion', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await make(C, 'Agendina', B)
      let since = await cursor()
      await remove(A, 3)

      const seen: string[] = []
      for (let more = true; more;) {
        const feed = await changes(`since=${String(since)}&limit=1&notes=true`)
        expect(feed.changes).toHaveLength(1)
        for (const change of feed.changes) {
          expect(change).toMatchObject({ kind: 'note', deleted: true, title: null, content: '' })
          seen.push(change.key)
        }
        since = feed.cursor
        more = feed.hasMore
      }

      expect(seen.sort()).toEqual([A, B, C])
      expect(since).toBe(await cursor())
    })

    it('deletes nothing when there are more or fewer notes than agreed', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      const before = await cursor()

      for (const count of [1, 3]) await expectError(await remove(A, count), 409, 'count_changed')

      expect(await tree()).toHaveLength(2)
      expect(await cursor()).toBe(before)
    })

    describe('when one was moved out and another in: as many, but not the same', () => {
      const removeThese = (key: string, keys: readonly string[]) =>
        send('DELETE', `/notes/note/${key}?count=${String(keys.length)}&notes=${noteSetId(keys)}`)

      beforeEach(async () => {
        await make(A, 'Apps')
        await make(B, 'Old', A)
        await make(C, 'Recipes')
        await noteOf(await patch(B, { parentKey: 'root' }))
        await noteOf(await patch(C, { parentKey: A }))
      })

      it('deletes nothing for the notes that were there before', async () => {
        const before = await cursor()

        await expectError(await removeThese(A, [A, B]), 409, 'count_changed')

        expect(titles(await tree())).toEqual(['Apps', 'Old', 'Recipes'])
        expect(await cursor()).toBe(before)
      })

      it('deletes the notes that are there now, in whatever order they are named', async () => {
        expect((await removeThese(A, [C, A])).status).toBe(204)

        expect(titles(await tree())).toEqual(['Old'])
      })

      it('still goes by the number for a client of the previous release', async () => {
        expect((await remove(A, 2)).status).toBe(204)
      })
    })

    it('deletes a large tree in few statements, each note with its own change number', async () => {
      await make(A, 'Ideas')
      const { user_id } = await t.handle.db
        .selectFrom('notes')
        .select('user_id')
        .executeTakeFirstOrThrow()
      const start = await cursor()
      const size = 1100
      const rows = Array.from({ length: size }, (_, i) => ({
        id: `row-${String(i)}`,
        user_id,
        kind: 'note' as const,
        key: `inside-${String(i)}`,
        content: 'secret',
        revision: 1 + (i % 3),
        template_id: null,
        template_revision: null,
        change_seq: start + 1 + i,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        title: 'Inside',
        parent_key: A,
      }))
      await t.handle.db.insertInto('notes').values(rows).execute()
      const before = start + size
      await t.handle.db.updateTable('users').set({ change_seq: before }).execute()
      let statements = 0
      const db = t.handle.db.withPlugin({
        transformQuery: ({ node }) => {
          statements++
          return node
        },
        transformResult: ({ result }) => Promise.resolve(result),
      })
      const counted = createTestServer({ ...t.handle, db }, { now: () => NOW })

      const res = await counted.request(`/api/notes/note/${A}?count=${String(size + 1)}`, {
        method: 'DELETE',
        cookie: t.cookie,
      })

      expect(res.status).toBe(204)
      expect(statements).toBeLessThan(30)
      const gone = await t.handle.db
        .selectFrom('notes')
        .innerJoin('note_revisions', 'note_revisions.note_id', 'notes.id')
        .select(['id', 'notes.content', 'title', 'deleted_at', 'change_seq'])
        .select(['notes.revision', 'note_revisions.revision as kept'])
        .orderBy('change_seq')
        .execute()
      expect(gone.map((note) => note.change_seq)).toEqual(
        Array.from({ length: size + 1 }, (_, i) => before + 1 + i),
      )
      expect(await cursor()).toBe(before + size + 1)
      const revisions = new Map(rows.map((row) => [row.id, row.revision]))
      for (const note of gone) {
        const revision = (revisions.get(note.id) ?? 1) + 1
        expect(note).toMatchObject({ content: '', title: null, revision, kept: revision })
        expect(note.deleted_at).not.toBeNull()
      }
    })

    it('racing with a new note inside it, never leaves that note without its parent', async () => {
      await Promise.all([1, 2].map(() => sql`select 1`.execute(t.handle.db)))

      for (const [parent, inside, deleteFirst] of [
        [A, B, true],
        [C, D, false],
      ] as const) {
        await make(parent, 'Ideas')
        const early = deleteFirst ? remove(parent, 1) : undefined
        const creating = post(inside, 'Apps', parent)
        const [deleted, created] = await Promise.all([early ?? remove(parent, 1), creating])

        expect([
          { deleted: 409, created: 201 },
          { deleted: 204, created: 400 },
        ]).toContainEqual({ deleted: deleted.status, created: created.status })
        const keys = (await tree()).map((note) => note.key)
        expect(keys.includes(inside)).toBe(keys.includes(parent))
      }
    })

    it('does not count notes inside it that were deleted before', async () => {
      await make(A, 'Ideas')
      await make(B, 'Apps', A)
      await remove(B, 1)

      expect((await remove(A, 1)).status).toBe(204)
    })

    it('answers 404 for a note that does not exist or was deleted', async () => {
      await make(A, 'Ideas')
      await remove(A, 1)

      for (const key of [A, NOBODY]) await expectError(await remove(key, 1), 404, 'not_found')
    })

    it('refuses to delete the top note', async () => {
      await savedOf(await put('root', { content: 'Hello', baseRevision: 0 }))

      await expectError(await remove('root', 1), 400, 'invalid_request')
      expect(await read('root')).toMatchObject({ content: 'Hello' })
    })

    it.each(['', '?count=0', '?count=all', '?baseRevision=1'])(
      'rejects the number of notes %j',
      async (query) => {
        await make(A, 'Ideas')

        await expectError(await send('DELETE', `/notes/note/${A}${query}`), 400, 'invalid_request')
      },
    )
  })

  describe('another account', () => {
    it('a note created in another account cannot be read, changed, moved into, listed or deleted', async () => {
      const note = await make(A, 'Private')
      await savedOf(await put('root', { content: 'Private too', baseRevision: 0 }))
      const other = await otherAccount()
      await make(B, 'Theirs', 'root', other)

      await expectError(await send('GET', `/notes/note/${A}`, undefined, other), 404, 'not_found')
      await expectError(await send('GET', '/notes/note/root', undefined, other), 404, 'not_found')
      await expectError(
        await send('GET', `/notes/note/${A}/children`, undefined, other),
        404,
        'not_found',
      )
      await expectError(await patch(A, { title: 'Stolen' }, other), 404, 'not_found')
      await expectError(await put(A, { content: 'x', baseRevision: 1 }, other), 404, 'not_found')
      await expectError(await remove(A, 1, other), 404, 'not_found')
      await expectError(await post(C, 'In it', A, other), 400, 'invalid_parent')
      await expectError(await patch(B, { parentKey: A }, other), 400, 'invalid_parent')

      expect(titles(await tree(other))).toEqual(['Theirs'])
      expect(titles(await children('root', other))).toEqual(['Theirs'])
      expect((await changes('since=0&notes=true', other)).changes.map((c) => c.key)).toEqual([B])
      expect(await read(A)).toEqual(note)
    })

    it('the same key in two accounts is two notes', async () => {
      await make(A, 'Mine')
      await make(C, 'Inside mine', A)
      const other = await otherAccount()
      await make(A, 'Theirs', 'root', other)

      expect(titles(await children('root'))).toEqual(['Mine'])
      expect(titles(await children('root', other))).toEqual(['Theirs'])
      expect(await children(A, other)).toEqual([])
      expect(await noteOf(await patch(A, { title: 'Renamed' }, other))).toMatchObject({
        title: 'Renamed',
      })
      expect((await remove(A, 1, other)).status).toBe(204)

      expect(await tree(other)).toEqual([])
      expect(titles(await tree())).toEqual(['Mine', 'Inside mine'])
      expect(await history(C)).toHaveLength(1)
      expect(await read(A)).toMatchObject({ title: 'Mine', revision: 1 })
    })
  })
})
