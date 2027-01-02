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
 * The pages that link to `target`, itself left out: notes by title, then weeks and days, newest
 * first. For a week, its first day is a setting (ADR 0005), so any of the seven days from its key
 * stands for it, in a link and as the key of the week page itself.
 */
export async function listBacklinks(
  db: Database,
  userId: string,
  { kind, key }: PageTarget,
): Promise<NoteRow[]> {
  const keys = kind === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(key, i)) : [key]
  const rows = await db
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
    .execute()
  return rows.sort(notesThenNewest)
}

// A fixed language, so that the order does not depend on the machine the server runs on.
const byTitle = new Intl.Collator('en')

function notesThenNewest(a: NoteRow, b: NoteRow): number {
  const isNote = (row: NoteRow) => row.kind === 'note'
  if (isNote(a) !== isNote(b)) return isNote(a) ? -1 : 1
  const order = isNote(a) ? byTitle.compare(a.title ?? '', b.title ?? '') : compare(b.key, a.key)
  // Same title: by key. A week and its first day have the same key: the week first.
  return order || compare(a.key, b.key) || compare(b.kind, a.kind)
}

function compare(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1
}
