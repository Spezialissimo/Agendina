import { sql, type Kysely } from 'kysely'
import { Migrator, type Migration } from 'kysely/migration'
import * as initial from './migrations/0001-initial.ts'
import * as templateAppliesFrom from './migrations/0002-template-applies-from.ts'
import * as notesAndLinks from './migrations/0003-notes-and-links.ts'
import type { DB } from './schema.ts'

// Migrations are listed in code (not read from a folder) so they survive bundling.
// Never edit a released migration: add a new one.
const MIGRATIONS: Record<string, Migration> = {
  '0001-initial': initial,
  '0002-template-applies-from': templateAppliesFrom,
  '0003-notes-and-links': notesAndLinks,
}

export function createMigrator(db: Kysely<DB>): Migrator {
  return new Migrator({ db, provider: { getMigrations: () => Promise.resolve(MIGRATIONS) } })
}

export async function migrateToLatest(db: Kysely<DB>): Promise<void> {
  const { error } = await createMigrator(db).migrateToLatest()
  if (error !== undefined) {
    // Asked after the refusal, not before the start: a newer release may be migrating meanwhile.
    const newer = await migrationsOfNewerRelease(db)
    if (newer.length > 0) {
      const refusal = error instanceof Error ? error.message : JSON.stringify(error)
      console.warn(
        `The database was migrated by a newer release: ${newer.join(', ')}. Started all the same after: ${refusal}`,
      )
      return
    }
    throw error instanceof Error ? error : new Error(`Migration failed: ${JSON.stringify(error)}`)
  }
}

/**
 * The executed migrations that this release does not know, if they all come after its own and
 * none of its own is missing; otherwise none. Kysely refuses to start on such a database, but there
 * is nothing left to run, and migrations keep the previous release working (ADR 0012).
 */
async function migrationsOfNewerRelease(db: Kysely<DB>): Promise<string[]> {
  const known = Object.keys(MIGRATIONS).sort()
  const executed = await executedMigrations(db)
  const newer = executed.slice(known.length)
  const last = known.at(-1) ?? ''
  const isAhead =
    known.every((name, index) => executed[index] === name) && newer.every((name) => name > last)
  return isAhead ? newer : []
}

async function executedMigrations(db: Kysely<DB>): Promise<string[]> {
  try {
    const { rows } = await sql<{ name: string }>`
      select name from kysely_migration order by timestamp, name`.execute(db)
    return rows.map(({ name }) => name)
  } catch {
    // No table yet, or no connection: the migrator's own error says more.
    return []
  }
}
