import { sql } from 'kysely'
import { Migrator, type Migration } from 'kysely/migration'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrateToLatest, type DatabaseHandle } from './index.ts'
import { testDatabases } from './testing.ts'

const NEWER = '9001-from-a-newer-release'
const NEXT = '9002-from-the-release-after-it'

const createsTable = (table: string): Migration => ({
  up: (db) => db.schema.createTable(table).addColumn('id', 'text').execute(),
})

describe.each(testDatabases())('migrating a $kind database', ({ create, createUnmigrated }) => {
  let handle: DatabaseHandle
  const warn = vi.spyOn(console, 'warn')

  beforeEach(async () => {
    warn.mockReset()
    handle = await create()
  })

  afterEach(async () => {
    await handle.close()
  })

  const executed = async () => {
    const { rows } = await sql<{ name: string; timestamp: string }>`
      select name, timestamp from kysely_migration order by timestamp, name`.execute(handle.db)
    return rows
  }

  const names = async () => (await executed()).map(({ name }) => name)

  const record = (name: string, timestamp = '2999-01-01T00:00:00.000Z') =>
    sql`insert into kysely_migration (name, timestamp) values (${name}, ${timestamp})`.execute(
      handle.db,
    )

  /** Starts a release that has migrations on top of those of this one. */
  const startNewerRelease = async (added: Record<string, Migration>, known: string[]) => {
    const own = Object.fromEntries(known.map((name) => [name, createsTable('not_run_again')]))
    const migrator = new Migrator({
      db: handle.db,
      provider: { getMigrations: () => Promise.resolve({ ...own, ...added }) },
    })
    const { error } = await migrator.migrateToLatest()
    expect(error).toBeUndefined()
  }

  /** One open connection for each, so that the starts really overlap on Postgres. */
  const warmPool = () =>
    Promise.all([sql`select 1`.execute(handle.db), sql`select 1`.execute(handle.db)])

  describe('that a newer release has migrated', () => {
    let known: string[]

    beforeEach(async () => {
      known = await names()
      await startNewerRelease({ [NEWER]: createsTable('newer') }, known)
    })

    it('starts, and leaves what the newer release did as it is', async () => {
      const before = await executed()

      await migrateToLatest(handle.db)

      expect(await executed()).toEqual(before)
      expect(await names()).toEqual([...known, NEWER])
      await expect(sql`select * from newer`.execute(handle.db)).resolves.toMatchObject({ rows: [] })
    })

    it('says once which migrations it does not know', async () => {
      await record(NEXT)

      await migrateToLatest(handle.db)

      expect(warn).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${NEWER}, ${NEXT}`))
      // With the refusal itself: another error would be hidden otherwise.
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`previously executed migration ${NEWER} is missing`),
      )
    })

    it('lets the next release run its own new migrations afterwards', async () => {
      await migrateToLatest(handle.db)

      await startNewerRelease(
        { [NEWER]: createsTable('newer'), [NEXT]: createsTable('next') },
        known,
      )

      expect(await names()).toEqual([...known, NEWER, NEXT])
      await expect(sql`select * from next`.execute(handle.db)).resolves.toMatchObject({ rows: [] })
    })

    it('starts twice at the same time', async () => {
      await warmPool()

      await Promise.all([migrateToLatest(handle.db), migrateToLatest(handle.db)])

      expect(await names()).toEqual([...known, NEWER])
    })
  })

  it('starts while a newer release is still migrating', async () => {
    const known = await names()
    await warmPool()
    let older: Promise<void> | undefined
    const slow: Migration = {
      up: async (db) => {
        older = migrateToLatest(handle.db)
        // Long enough for the older release to get to the lock that this migration holds.
        await new Promise((resolve) => setTimeout(resolve, 200))
        await createsTable('newer').up(db)
      },
    }

    await startNewerRelease({ [NEWER]: slow }, known)
    await older

    expect(older).toBeDefined()
    expect(await names()).toEqual([...known, NEWER])
  })

  it('refuses an unknown migration that comes before a known one', async () => {
    await record('0001-initial-of-another-app')

    await expect(migrateToLatest(handle.db)).rejects.toThrow(/corrupted migrations/)
  })

  it('refuses an unknown migration that ran before a known one', async () => {
    await record(NEWER, '2000-01-01T00:00:00.000Z')

    await expect(migrateToLatest(handle.db)).rejects.toThrow(/corrupted migrations/)
  })

  it('refuses later migrations when one of its own has not run', async () => {
    const last = (await names()).at(-1)
    await sql`delete from kysely_migration where name = ${last}`.execute(handle.db)
    await record(NEWER)
    await record(NEXT)

    await expect(migrateToLatest(handle.db)).rejects.toThrow(/corrupted migrations/)
    expect(warn).not.toHaveBeenCalled()
  })

  describe('that is new', () => {
    let migrated: string[]

    beforeEach(async () => {
      migrated = await names()
      await handle.close()
      handle = await createUnmigrated()
    })

    it('runs every migration, without a word', async () => {
      await migrateToLatest(handle.db)

      expect(await names()).toEqual(migrated)
      expect(warn).not.toHaveBeenCalled()
    })

    it('runs every migration once when two instances start at the same time', async () => {
      await warmPool()

      await Promise.all([migrateToLatest(handle.db), migrateToLatest(handle.db)])

      expect(await names()).toEqual(migrated)
    })
  })
})
