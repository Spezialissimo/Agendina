import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, type TestServer } from '../test/server.ts'
import { Api, ApiError } from './client.ts'

describe('Api against the real server', () => {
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

  it('returns null for a page nobody wrote yet', async () => {
    await expect(api.getNote('day', '2026-10-26')).resolves.toBeNull()
  })

  it('returns a conflict as a result, not an error', async () => {
    await api.saveNote('day', '2026-10-26', 'Run 5km', 0)
    await api.saveNote('day', '2026-10-26', 'Run 10km', 1)

    const result = await api.saveNote('day', '2026-10-26', 'Run 8km', 1)

    expect(result).toMatchObject({
      status: 'conflict',
      current: { content: 'Run 10km', revision: 2 },
      chunks: [{ type: 'conflict', base: ['Run 5km'], mine: ['Run 8km'], theirs: ['Run 10km'] }],
    })
  })

  it('reads the changes feed from a cursor', async () => {
    await api.saveNote('day', '2026-10-26', 'Run 5km', 0)
    await api.saveTemplate('week', '## Goals', 0)

    const first = await api.changes(0)
    expect(first.changes.map((c) => [c.kind, c.key, c.revision])).toEqual([
      ['day', '2026-10-26', 1],
      ['template', 'week', 1],
    ])
    expect(first.hasMore).toBe(false)

    await api.saveNote('day', '2026-10-26', 'Run 10km', 1)
    const next = await api.changes(first.cursor)
    expect(next.changes).toMatchObject([{ key: '2026-10-26', revision: 2, content: 'Run 10km' }])
    expect((await api.changes(next.cursor)).changes).toEqual([])
  })

  it('raises the server’s error code', async () => {
    await expect(api.saveNote('day', '2026-10-26', 'x', 7)).rejects.toEqual(
      new ApiError(400, 'invalid_base_revision'),
    )
  })

  describe('notes in the tree', () => {
    const APPS = '3f2a0000-0000-4000-8000-000000000001'
    const PLAN = '3f2a0000-0000-4000-8000-000000000002'

    beforeEach(async () => {
      await api.createNote({ key: APPS, title: 'Apps', parentKey: 'root' })
    })

    it('makes, changes and lists them', async () => {
      const made = await api.createNote({ key: PLAN, title: 'Plan', parentKey: 'root' })
      expect(made).toMatchObject({ kind: 'note', key: PLAN, title: 'Plan', revision: 1 })

      const changed = await api.updateNote(PLAN, { title: 'Plan B', parentKey: APPS })

      expect(changed).toMatchObject({ title: 'Plan B', parentKey: APPS, revision: 2 })
      expect(await api.noteTree()).toMatchObject([
        { key: APPS, title: 'Apps', parentKey: 'root' },
        { key: PLAN, title: 'Plan B', parentKey: APPS },
      ])
      expect(await api.noteChildren(APPS)).toEqual([changed])
    })

    it('deletes a note with what is inside it, if that is as many as agreed to', async () => {
      await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })

      await expect(api.deleteNotes(APPS, 1)).rejects.toEqual(new ApiError(409, 'count_changed'))
      expect(await api.noteTree()).toHaveLength(2)
      await api.deleteNotes(APPS, 2)

      expect(await api.noteTree()).toEqual([])
      expect(await api.getNote('note', APPS)).toBeNull()
    })

    it('brings a note back with the title and place sent with its text', async () => {
      await api.deleteNotes(APPS, 1)

      await expect(api.saveNote('note', APPS, 'text', 1)).rejects.toEqual(
        new ApiError(404, 'not_found'),
      )
      const saved = await api.saveNote('note', APPS, 'text', 1, {
        title: 'Apps',
        parentKey: 'root',
      })

      expect(saved).toMatchObject({ note: { title: 'Apps', parentKey: 'root', content: 'text' } })
    })

    it('reads notes in the changes feed, but nothing of a kind it does not know', async () => {
      const { changes, cursor } = await api.changes(0)
      expect(changes).toMatchObject([{ kind: 'note', key: APPS }])

      const newer = new Api(async (input, init) => {
        const feed = (await (await server.fetch(input, init)).json()) as { changes: object[] }
        return Response.json({ ...feed, changes: [{ kind: 'drawing' }, ...feed.changes] })
      })
      expect(await newer.changes(0)).toEqual({ changes, cursor, hasMore: false })
    })
  })

  describe('for an account that has begun to sign out', () => {
    let open: boolean
    let own: Api
    let sent: string[]

    beforeEach(async () => {
      const { user } = await api.authState()
      open = true
      sent = []
      own = new Api((input, init) => {
        sent.push(`${init?.method ?? 'GET'} ${input}`)
        return server.fetch(input, init)
      }).forAccount(user?.id ?? '', () => open)
    })

    const KEY = '3f2a0000-0000-4000-8000-000000000001'
    it.each<[string, (own: Api) => Promise<unknown>]>([
      ['a page', (own) => own.saveNote('day', '2026-10-26', 'x', 0)],
      ['a new note', (own) => own.createNote({ key: KEY, title: 'x', parentKey: 'root' })],
      ['a changed note', (own) => own.updateNote(KEY, { title: 'x' })],
      ['a deletion', (own) => own.deleteNotes(KEY, 1)],
    ])('sends nothing: %s', async (_, write) => {
      open = false

      await expect(write(own)).rejects.toThrow('Signed out')

      expect(sent).toEqual([])
    })

    it('still signs out', async () => {
      open = false

      await own.logout()

      expect((await api.authState()).user).toBeNull()
    })
  })
})

describe('Api error handling', () => {
  it('copes with error pages that are not JSON, e.g. from a proxy', async () => {
    const api = new Api(() =>
      Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })),
    )

    await expect(api.authState()).rejects.toEqual(new ApiError(502, 'http_error'))
  })

  it('rejects responses that do not match the contract', async () => {
    const api = new Api(() => Promise.resolve(Response.json({ setupRequired: 'maybe' })))

    await expect(api.authState()).rejects.toThrow()
  })
})
