import { sql } from 'kysely'
import { NO_MIGRATIONS } from 'kysely/migration'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, migrateToLatest, type DatabaseHandle } from './index.ts'
import { createMigrator } from './migrate.ts'
import { testDatabases } from './testing.ts'

describe('createDatabase', () => {
  it.each(['mysql://localhost/db', 'agendina.db', ''])('rejects the unsupported URL %j', (url) => {
    expect(() => createDatabase(url)).toThrow(/Unsupported database URL/)
  })

  it('opens an in-memory SQLite database', async () => {
    const handle = createDatabase('sqlite::memory:')
    expect(handle.kind).toBe('sqlite')
    await handle.close()
  })
})

describe.each(testDatabases())('$kind database', ({ create }) => {
  let handle: DatabaseHandle

  beforeEach(async () => {
    handle = await create()
  })

  afterEach(async () => {
    await handle.close()
  })

  const insertUser = (id: string, email = `${id}@example.com`) =>
    handle.db
      .insertInto('users')
      .values({
        id,
        email,
        password_hash: 'hash',
        role: 'member',
        created_at: '2026-10-26T10:00:00.000Z',
      })
      .execute()

  const insertNote = (id: string, userId: string, key = '2026-10-26') =>
    handle.db
      .insertInto('notes')
      .values({
        id,
        user_id: userId,
        kind: 'day',
        key,
        content: '',
        revision: 1,
        change_seq: 1,
        created_at: '2026-10-26T10:00:00.000Z',
        updated_at: '2026-10-26T10:00:00.000Z',
      })
      .execute()

  it('is fully migrated, and migrating again changes nothing', async () => {
    await migrateToLatest(handle.db)

    const tables = [
      'users',
      'sessions',
      'instance_settings',
      'notes',
      'note_revisions',
      'user_settings',
      'note_links',
    ] as const
    for (const table of tables) {
      await expect(handle.db.selectFrom(table).selectAll().execute()).resolves.toEqual([])
    }
  })

  it('round-trips text, integers and nulls exactly', async () => {
    await insertUser('u1')
    const content =
      '## Settimana 43 🏋️\n- [x] Città, perché, naïve\n\ttab and "quotes" \\ backslash\n'
    await handle.db
      .insertInto('notes')
      .values({
        id: 'n1',
        user_id: 'u1',
        kind: 'week',
        key: '2026-10-19',
        content,
        revision: 41,
        template_id: null,
        template_revision: null,
        change_seq: 7,
        created_at: '2026-10-26T10:00:00.000Z',
        updated_at: '2026-10-26T10:00:00.000Z',
      })
      .execute()

    const note = await handle.db
      .selectFrom('notes')
      .selectAll()
      .where('id', '=', 'n1')
      .executeTakeFirstOrThrow()

    expect(note).toMatchObject({
      content,
      revision: 41,
      change_seq: 7,
      template_id: null,
      deleted_at: null,
    })
  })

  it('returns rows from INSERT … RETURNING', async () => {
    const row = await handle.db
      .insertInto('users')
      .values({
        id: 'u1',
        email: 'a@example.com',
        password_hash: 'h',
        role: 'admin',
        created_at: '2026-10-26T10:00:00.000Z',
      })
      .returning(['id', 'change_seq'])
      .executeTakeFirstOrThrow()

    expect(row).toEqual({ id: 'u1', change_seq: 0 })
  })

  it('reports affected rows for updates', async () => {
    await insertUser('u1')

    const result = await handle.db
      .updateTable('users')
      .set({ role: 'admin' })
      .where('id', '=', 'u1')
      .executeTakeFirst()

    expect(Number(result.numUpdatedRows)).toBe(1)
  })

  it('keeps emails unique', async () => {
    await insertUser('u1', 'same@example.com')
    await expect(insertUser('u2', 'same@example.com')).rejects.toThrow()
  })

  it('allows one note per user, kind and key', async () => {
    await insertUser('u1')
    await insertUser('u2')
    await insertNote('n1', 'u1')

    await expect(insertNote('n2', 'u1')).rejects.toThrow()
    await expect(insertNote('n3', 'u2')).resolves.toBeDefined()
    await expect(insertNote('n4', 'u1', '2026-10-27')).resolves.toBeDefined()
  })

  it('deletes a user’s notes, revisions and sessions with the user', async () => {
    await insertUser('u1')
    await insertNote('n1', 'u1')
    await handle.db
      .insertInto('note_revisions')
      .values({ note_id: 'n1', revision: 1, content: '', created_at: '2026-10-26T10:00:00.000Z' })
      .execute()
    await handle.db
      .insertInto('sessions')
      .values({
        id: 's1',
        user_id: 'u1',
        created_at: '2026-10-26T10:00:00.000Z',
        expires_at: '2026-11-26T10:00:00.000Z',
      })
      .execute()

    await handle.db.deleteFrom('users').where('id', '=', 'u1').execute()

    await expect(handle.db.selectFrom('notes').selectAll().execute()).resolves.toEqual([])
    await expect(handle.db.selectFrom('note_revisions').selectAll().execute()).resolves.toEqual([])
    await expect(handle.db.selectFrom('sessions').selectAll().execute()).resolves.toEqual([])
  })

  it('rolls back a failed transaction', async () => {
    await insertUser('u1')

    await expect(
      handle.db.transaction().execute(async (trx) => {
        await trx.updateTable('users').set({ role: 'admin' }).where('id', '=', 'u1').execute()
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const user = await handle.db.selectFrom('users').select('role').executeTakeFirstOrThrow()
    expect(user.role).toBe('member')
  })

  it('keeps the title and the place of a note, and has none for a page', async () => {
    await insertUser('u1')
    await insertNote('n1', 'u1')
    await handle.db
      .insertInto('notes')
      .values({
        id: 'n2',
        user_id: 'u1',
        kind: 'note',
        key: '3f2b8c1e-5d4a-4b6f-9a7c-0e1d2c3b4a59',
        title: 'Città 🏡',
        parent_key: 'root',
        content: '',
        revision: 1,
        change_seq: 2,
        created_at: '2026-12-26T10:00:00.000Z',
        updated_at: '2026-12-26T10:00:00.000Z',
      })
      .execute()

    const notes = await handle.db
      .selectFrom('notes')
      .select(['id', 'title', 'parent_key'])
      .orderBy('id')
      .execute()

    expect(notes).toEqual([
      { id: 'n1', title: null, parent_key: null },
      { id: 'n2', title: 'Città 🏡', parent_key: 'root' },
    ])
  })

  describe('note links', () => {
    const link = (noteId: string, targetKey = '2026-12-26') =>
      handle.db
        .insertInto('note_links')
        .values({ note_id: noteId, target_kind: 'day', target_key: targetKey })
        .execute()

    beforeEach(async () => {
      await insertUser('u1')
      await insertNote('n1', 'u1')
      await insertNote('n2', 'u1', '2026-10-27')
    })

    it('holds each target of a note once', async () => {
      await link('n1')

      await expect(link('n1')).rejects.toThrow()
      await expect(link('n1', '2026-12-27')).resolves.toBeDefined()
      await expect(link('n2')).resolves.toBeDefined()
    })

    it('loses the links of a note with the note, and only those', async () => {
      await link('n1')
      await link('n2')

      await handle.db.deleteFrom('notes').where('id', '=', 'n1').execute()

      await expect(handle.db.selectFrom('note_links').select('note_id').execute()).resolves.toEqual(
        [{ note_id: 'n2' }],
      )
    })

    it('belongs to a note that exists', async () => {
      await expect(link('n9')).rejects.toThrow()
    })

    it('has an index to find the pages that link to a target', async () => {
      const { rows } = await (
        handle.kind === 'sqlite'
          ? sql<{ definition: string }>`
              select sql as definition from sqlite_master
              where type = 'index' and tbl_name = 'note_links' and sql is not null`
          : sql<{ definition: string }>`
              select indexdef as definition from pg_indexes
              where tablename = 'note_links' and indexname <> 'note_links_pk'`
      ).execute(handle.db)

      expect(rows).toHaveLength(1)
      expect(rows[0]?.definition.replaceAll('"', '')).toMatch(/\(target_kind, target_key\)$/)
    })
  })

  describe('the notes and links migration', () => {
    const BEFORE = '0002-template-applies-from'

    /** Goes to a migration (forwards or back) as a release would, failing like one. */
    const migrateTo = async (target: string | typeof NO_MIGRATIONS) => {
      const { error } = await createMigrator(handle.db).migrateTo(target)
      expect(error).toBeUndefined()
    }

    const page = {
      id: 'n1',
      user_id: 'u1',
      kind: 'week',
      key: '2026-10-19',
      content: '## Settimana 43 🏋️\n',
      revision: 41,
      template_id: 't1',
      template_revision: 3,
      change_seq: 7,
      created_at: '2026-10-26T10:00:00.000Z',
      updated_at: '2026-10-27T10:00:00.000Z',
      deleted_at: '2026-10-28T10:00:00.000Z',
    } as const
    const revision = {
      note_id: 'n1',
      revision: 41,
      content: page.content,
      created_at: page.updated_at,
      applies_from: '2026-10-19',
    }

    const pages = () => handle.db.selectFrom('notes').selectAll().execute()
    const revisions = () => handle.db.selectFrom('note_revisions').selectAll().execute()

    beforeEach(async () => {
      await migrateTo(NO_MIGRATIONS)
      await migrateTo(BEFORE)
      await insertUser('u1')
      await handle.db.insertInto('notes').values(page).execute()
      await handle.db.insertInto('note_revisions').values(revision).execute()
    })

    it('keeps every column of the pages written before it', async () => {
      expect(await pages()).toEqual([page])

      await migrateToLatest(handle.db)

      expect(await pages()).toEqual([{ ...page, title: null, parent_key: null }])
      expect(await revisions()).toEqual([revision])
    })

    it('can be undone, and done again', async () => {
      await migrateToLatest(handle.db)
      await handle.db
        .insertInto('note_links')
        .values({ note_id: 'n1', target_kind: 'note', target_key: 'root' })
        .execute()

      await migrateTo(BEFORE)

      expect(await pages()).toEqual([page])
      expect(await revisions()).toEqual([revision])
      await expect(handle.db.selectFrom('note_links').selectAll().execute()).rejects.toThrow()

      await migrateToLatest(handle.db)

      await expect(handle.db.selectFrom('note_links').selectAll().execute()).resolves.toEqual([])
    })
  })
})
