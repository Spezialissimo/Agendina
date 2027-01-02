import { randomUUID } from 'node:crypto'
import {
  ROOT_NOTE,
  ROOT_TITLE,
  buildNoteTree,
  merge3,
  type DayKey,
  type MergeChunk,
  type TreeNote,
} from '@agendina/core'
import type { Note, NoteChange, NoteKind, PageKind, PageTarget } from '@agendina/contract'
import type { DB, Database, NotesTable } from '@agendina/db'
import { sql, type Selectable, type Transaction } from 'kysely'
import { ApiError } from '../http.ts'
import { addLinks, removeLinks, replaceLinks } from './links.ts'

export type NoteRow = Selectable<NotesTable>
/** What a row stores: a page, or the template (keyed by the kind of page it is for). */
type StoredKind = NotesTable['kind']

export type SaveResult =
  | { status: 'saved'; note: Note; merged: boolean }
  | { status: 'conflict'; current: Note; chunks: MergeChunk[] }

interface SaveOptions {
  /** For pages: the template revision the text is now based on (see SaveNoteRequest). */
  templateRevision?: number | undefined
  /** For templates: the first page the new revision applies to (see SaveTemplateRequest). */
  appliesFrom?: string | undefined
  /** The pages the text links to (see SaveNoteRequest). The text is never read to check them. */
  links?: readonly PageTarget[] | undefined
  /** The page is left as it is (see SaveNoteRequest). */
  onlyLinks?: boolean | undefined
  /** For notes, with `parentKey`: used only when the note is not there (see SaveNoteRequest). */
  title?: string | undefined
  parentKey?: string | undefined
}

/**
 * Runs `change` in one transaction that first locks the user's change counter: on Postgres that
 * row lock queues concurrent changes of the same user, and SQLite runs transactions one at a time,
 * so every change reads the latest state. What it writes to `notes` takes its number from
 * `nextChangeSeq`.
 */
export function changeNotes<T>(
  db: Database,
  userId: string,
  change: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    // An update that changes nothing: SQLite has no `select … for update`.
    await trx
      .updateTable('users')
      .set((eb) => ({ change_seq: eb.ref('change_seq') }))
      .where('id', '=', userId)
      .execute()
    return change(trx)
  })
}

export async function getNote(
  db: Database,
  userId: string,
  kind: PageKind,
  key: string,
): Promise<Note | undefined> {
  const row = await findRow(db, userId, kind, key)
  return row === undefined ? undefined : toNote(row)
}

export async function listNotes(
  db: Database,
  userId: string,
  kind: NoteKind,
  from: DayKey,
  to: DayKey,
): Promise<Note[]> {
  const rows = await db
    .selectFrom('notes')
    .selectAll()
    .where('user_id', '=', userId)
    .where('kind', '=', kind)
    .where('key', '>=', from)
    .where('key', '<=', to)
    .where('deleted_at', 'is', null)
    .orderBy('key')
    .execute()
  return rows.map(toNote)
}

/**
 * Saves `content` written on top of `baseRevision`. If the note changed since, the edit is merged
 * with a three-way merge, or reported as a conflict without saving anything.
 */
export async function saveNote(
  db: Database,
  userId: string,
  kind: StoredKind,
  key: string,
  content: string,
  baseRevision: number,
  now: Date,
  { templateRevision, appliesFrom, links, onlyLinks, title, parentKey }: SaveOptions = {},
): Promise<SaveResult> {
  return changeNotes<SaveResult>(db, userId, async (trx) => {
    const current = await findRow(trx, userId, kind, key, { includeDeleted: true })
    const isThere = current !== undefined && current.deleted_at === null
    if (onlyLinks === true) {
      if (!isThere) throw new ApiError(404, 'not_found')
      // For another revision it is ignored. Who saved a text sent its own list; after a rename or a
      // move the stored one stays, which can have links that a merge took out. No harm: the client
      // shows only those it finds in the text.
      const isCurrent = baseRevision === current.revision && content === current.content
      if (isCurrent && links !== undefined) await replaceLinks(trx, current.id, links)
      return { status: 'saved', note: toNote(current), merged: false }
    }
    const template =
      templateRevision === undefined
        ? undefined
        : await templateOf(trx, userId, kind, templateRevision)
    const place =
      kind === 'note' && !isThere
        ? await placeOfMissing(trx, userId, key, title, parentKey)
        : undefined

    if (current === undefined) {
      if (baseRevision !== 0) throw new ApiError(400, 'invalid_base_revision')
      const row: NoteRow = {
        id: randomUUID(),
        user_id: userId,
        kind,
        key,
        content,
        revision: 1,
        template_id: template?.id ?? null,
        template_revision: templateRevision ?? null,
        change_seq: await nextChangeSeq(trx, userId),
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
        deleted_at: null,
        title: null,
        parent_key: null,
        ...place,
      }
      await trx.insertInto('notes').values(row).execute()
      await addRevision(trx, row.id, 1, content, now, appliesFrom)
      if (links !== undefined) await addLinks(trx, row.id, links)
      return { status: 'saved', note: toNote(row), merged: false }
    }

    if (baseRevision > current.revision) throw new ApiError(400, 'invalid_base_revision')

    let merged = false
    let next = content
    if (baseRevision < current.revision) {
      const result = merge3(
        await revisionContent(trx, current.id, baseRevision),
        content,
        current.content,
      )
      if (result.status === 'conflict') {
        return { status: 'conflict', current: toNote(current), chunks: result.chunks }
      }
      next = result.text
      merged = true
    }
    const templated =
      template === undefined
        ? {}
        : { template_id: template.id, template_revision: templateRevision ?? null }
    const sameTemplate =
      templateRevision === undefined || templateRevision === current.template_revision
    // The same template text applied from another page is a new revision all the same.
    const sameStart =
      appliesFrom === undefined ||
      appliesFrom === (await revisionAppliesFrom(trx, current.id, current.revision))
    const sameText = next === current.content
    // A note that comes back is a change, also with no text.
    const unchanged = sameText && sameTemplate && sameStart && place === undefined

    const staysDeleted = unchanged && !isThere
    if (links !== undefined && !staysDeleted) {
      await saveLinks(trx, current.id, links, { merged, sameText })
    }
    if (unchanged) {
      return { status: 'saved', note: toNote(current), merged }
    }

    const changes = {
      content: next,
      revision: current.revision + 1,
      change_seq: await nextChangeSeq(trx, userId),
      updated_at: now.toISOString(),
      deleted_at: null,
      ...templated,
      ...place,
    }
    await trx.updateTable('notes').set(changes).where('id', '=', current.id).execute()
    await addRevision(trx, current.id, changes.revision, next, now, appliesFrom)
    return { status: 'saved', note: toNote({ ...current, ...changes }), merged }
  })
}

/** Stores the list sent with a save of a page that was there before. */
async function saveLinks(
  trx: Transaction<DB>,
  noteId: string,
  links: readonly PageTarget[],
  { merged, sameText }: { merged: boolean; sameText: boolean },
): Promise<void> {
  if (!merged) return replaceLinks(trx, noteId, links)
  // A merged text may have the links of both, until the client sends the list for it. If the merge
  // changed nothing, the stored list is the right one.
  if (!sameText) await addLinks(trx, noteId, links)
}

/**
 * Deletes a day or week: its text and history are removed, and a tombstone revision remains so the
 * deletion syncs. Refuses if the page changed since `baseRevision`.
 */
export async function deleteNote(
  db: Database,
  userId: string,
  kind: NoteKind,
  key: string,
  baseRevision: number,
  now: Date,
): Promise<void> {
  await changeNotes(db, userId, async (trx) => {
    const current = await findRow(trx, userId, kind, key)
    if (current === undefined) throw new ApiError(404, 'not_found')
    if (baseRevision !== current.revision) throw new ApiError(409, 'stale_revision')
    await leaveTombstones(trx, userId, [current], now)
  })
}

/** Rows changed in one statement: far below the parameters that SQLite and Postgres accept. */
const CHUNK = 500

/**
 * Removes the text, title, links and history of rows of `userId`. Each gets its own change number,
 * in the order given, because the changes feed pages by it. A note keeps its parent, which says
 * nothing.
 */
export async function leaveTombstones(
  trx: Transaction<DB>,
  userId: string,
  rows: readonly Pick<NoteRow, 'id' | 'revision'>[],
  now: Date,
): Promise<void> {
  const firstChangeSeq = await nextChangeSeq(trx, userId, rows.length)
  const at = now.toISOString()
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK)
    const ids = chunk.map((row) => row.id)
    const changeSeqs = chunk.map(
      ({ id }, i) => sql`when ${id} then ${sql.lit(firstChangeSeq + start + i)}`,
    )
    await trx
      .updateTable('notes')
      .set((eb) => ({
        content: '',
        title: null,
        revision: eb('revision', '+', 1),
        change_seq: sql<number>`case id ${sql.join(changeSeqs, sql` `)} end`,
        updated_at: at,
        deleted_at: at,
      }))
      .where('id', 'in', ids)
      .execute()
    await removeLinks(trx, ids)
    await trx.deleteFrom('note_revisions').where('note_id', 'in', ids).execute()
    await trx
      .insertInto('note_revisions')
      .values(
        chunk.map(({ id, revision }) => ({
          note_id: id,
          revision: revision + 1,
          content: '',
          created_at: at,
        })),
      )
      .execute()
  }
}

/**
 * The latest state of everything changed after `since`, in change order. Without `includeNotes`
 * the notes are left out, but still move the cursor: a tab of the previous release does not know
 * them, and must get past them (ADR 0016).
 */
export async function listChanges(
  db: Database,
  userId: string,
  since: number,
  limit: number,
  { includeNotes }: { includeNotes: boolean },
): Promise<{ changes: NoteChange[]; cursor: number; hasMore: boolean }> {
  const rows = await db
    .selectFrom('notes')
    .selectAll()
    .where('user_id', '=', userId)
    .where('change_seq', '>', since)
    .orderBy('change_seq')
    .limit(limit + 1)
    .execute()
  const page = rows.slice(0, limit)
  return {
    changes: page
      .filter((row) => includeNotes || row.kind !== 'note')
      .map((row) => ({ ...toNote(row), kind: row.kind, deleted: row.deleted_at !== null })),
    cursor: page.at(-1)?.change_seq ?? since,
    hasMore: rows.length > limit,
  }
}

/** The user's latest change sequence number: the cursor of a feed that is up to date. */
export async function latestChange(db: Database, userId: string): Promise<number> {
  const row = await db
    .selectFrom('users')
    .select('change_seq')
    .where('id', '=', userId)
    .executeTakeFirstOrThrow()
  return row.change_seq
}

export function findRow(
  db: Database,
  userId: string,
  kind: StoredKind,
  key: string,
  { includeDeleted = false } = {},
): Promise<NoteRow | undefined> {
  return db
    .selectFrom('notes')
    .selectAll()
    .where('user_id', '=', userId)
    .where('kind', '=', kind)
    .where('key', '=', key)
    .$if(!includeDeleted, (qb) => qb.where('deleted_at', 'is', null))
    .executeTakeFirst()
}

type StoredTreeNote = TreeNote & { id: string; revision: number }

/** Every living note, without its text. */
export async function listTreeNotes(db: Database, userId: string): Promise<StoredTreeNote[]> {
  const rows = await db
    .selectFrom('notes')
    .select(['id', 'key', 'title', 'parent_key', 'created_at', 'revision'])
    .where('user_id', '=', userId)
    .where('kind', '=', 'note')
    .where('deleted_at', 'is', null)
    .orderBy('created_at')
    .orderBy('key')
    .execute()
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    title: row.title ?? '',
    parentKey: row.parent_key,
    createdAt: row.created_at,
    revision: row.revision,
  }))
}

/** Whether the note `key`, there already or not, would be inside itself if put in `parentKey`. */
export function makesLoop(notes: readonly TreeNote[], key: string, parentKey: string): boolean {
  // Put at the top first: a note that is in a loop, or not there, would show nothing inside it.
  const atTop: TreeNote = { key, title: '', parentKey: ROOT_NOTE, createdAt: '' }
  const tree = buildNoteTree([...notes.filter((note) => note.key !== key), atTop])
  return tree.within(key).includes(parentKey)
}

/**
 * What a note that is not there, or was deleted, is made or brought back with. Its parent may be
 * gone, as the text matters more than the place; it then shows at the top.
 */
async function placeOfMissing(
  trx: Transaction<DB>,
  userId: string,
  key: string,
  title: string | undefined,
  parentKey: string | undefined,
): Promise<Pick<NoteRow, 'title' | 'parent_key'>> {
  if (key === ROOT_NOTE) return { title: ROOT_TITLE, parent_key: null }
  if (title === undefined || parentKey === undefined) throw new ApiError(404, 'not_found')
  const loop = makesLoop(await listTreeNotes(trx, userId), key, parentKey)
  return { title, parent_key: loop ? ROOT_NOTE : parentKey }
}

async function revisionContent(db: Database, noteId: string, revision: number): Promise<string> {
  if (revision === 0) return ''
  const row = await db
    .selectFrom('note_revisions')
    .select('content')
    .where('note_id', '=', noteId)
    .where('revision', '=', revision)
    .executeTakeFirst()
  // Deleting a note removes its history: an edit based on a revision from before the deletion
  // merges against an empty page, so the edit wins over the deletion.
  return row?.content ?? ''
}

/** The template for `kind` pages, if it has reached `revision`. */
async function templateOf(
  trx: Transaction<DB>,
  userId: string,
  kind: StoredKind,
  revision: number,
): Promise<NoteRow> {
  const template = kind === 'template' ? undefined : await findRow(trx, userId, 'template', kind)
  if (template === undefined || revision > template.revision) {
    throw new ApiError(400, 'invalid_template_revision')
  }
  return template
}

/** Hands out the user's next `count` change sequence numbers, and returns the first. */
export async function nextChangeSeq(
  trx: Transaction<DB>,
  userId: string,
  count = 1,
): Promise<number> {
  const row = await trx
    .updateTable('users')
    .set((eb) => ({ change_seq: eb('change_seq', '+', count) }))
    .where('id', '=', userId)
    .returning('change_seq')
    .executeTakeFirstOrThrow()
  return row.change_seq - count + 1
}

export async function addRevision(
  trx: Transaction<DB>,
  noteId: string,
  revision: number,
  content: string,
  now: Date,
  appliesFrom?: string,
) {
  await trx
    .insertInto('note_revisions')
    .values({
      note_id: noteId,
      revision,
      content,
      created_at: now.toISOString(),
      applies_from: appliesFrom ?? null,
    })
    .execute()
}

async function revisionAppliesFrom(
  trx: Transaction<DB>,
  noteId: string,
  revision: number,
): Promise<string | null> {
  const row = await trx
    .selectFrom('note_revisions')
    .select('applies_from')
    .where('note_id', '=', noteId)
    .where('revision', '=', revision)
    .executeTakeFirst()
  return row?.applies_from ?? null
}

export function toNote(row: NoteRow): Note {
  return {
    kind: row.kind as PageKind,
    key: row.key,
    content: row.content,
    revision: row.revision,
    templateId: row.template_id,
    templateRevision: row.template_revision,
    title: row.title,
    parentKey: row.parent_key,
    updatedAt: row.updated_at,
  }
}
