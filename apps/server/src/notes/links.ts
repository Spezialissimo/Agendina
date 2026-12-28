import { addDays } from '@agendina/core'
import type { PageTarget } from '@agendina/contract'
import type { DB, Database } from '@agendina/db'
import type { Transaction } from 'kysely'
import type { NoteRow } from './repository.ts'

/** Makes `links` the pages a row links to. */
export async function replaceLinks(
  trx: Transaction<DB>,
  noteId: string,
  links: readonly PageTarget[],
): Promise<void> {
  await removeLinks(trx, [noteId])
  await addLinks(trx, noteId, links)
}

/** Adds to the pages a row links to; one that is already there, or is listed twice, counts once. */
export async function addLinks(
  trx: Transaction<DB>,
  noteId: string,
  links: readonly PageTarget[],
): Promise<void> {
  if (links.length === 0) return
  await trx
    .insertInto('note_links')
    .values(links.map(({ kind, key }) => ({ note_id: noteId, target_kind: kind, target_key: key })))
    .onConflict((conflict) => conflict.doNothing())
    .execute()
}

export async function removeLinks(trx: Transaction<DB>, noteIds: readonly string[]): Promise<void> {
  await trx.deleteFrom('note_links').where('note_id', 'in', noteIds).execute()
}

/**
 * The pages that link to `target`, itself left out. The client sorts them by title, which is content
 * that the server does not look at (ADR 0016). For a week, its first day is a setting (ADR 0005), so
 * any of the seven days from its key stands for it, in a link and as the key of the week page itself.
 */
export async function listBacklinks(
  db: Database,
  userId: string,
  { kind, key }: PageTarget,
): Promise<NoteRow[]> {
  const keys = kind === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(key, i)) : [key]
  return db
    .selectFrom('notes')
    .selectAll()
    .where('user_id', '=', userId)
    .where('kind', '!=', 'template')
    .where('deleted_at', 'is', null)
    .where((eb) => eb.not(eb.and([eb('kind', '=', kind), eb('key', 'in', keys)])))
    .where('id', 'in', (eb) =>
      eb
        .selectFrom('note_links')
        .select('note_id')
        .where('target_kind', '=', kind)
        .where('target_key', 'in', keys),
    )
    .orderBy('kind', 'desc')
    .orderBy('key')
    .execute()
}
