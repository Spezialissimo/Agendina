import { randomUUID } from 'node:crypto'
import { buildNoteTree } from '@agendina/core'
import type {
  CreateNoteRequest,
  Note,
  NoteTreeResponse,
  UpdateNoteRequest,
} from '@agendina/contract'
import type { DB, Database } from '@agendina/db'
import type { Transaction } from 'kysely'
import { ApiError } from '../http.ts'
import {
  NoWrite,
  addRevision,
  changeNotes,
  findRow,
  leaveTombstone,
  listTreeNotes,
  makesLoop,
  nextChangeSeq,
  toNote,
  type NoteRow,
} from './repository.ts'

/** Every living note, without its text; the top one only when it is stored. */
export async function listTree(db: Database, userId: string): Promise<NoteTreeResponse['notes']> {
  const notes = await listTreeNotes(db, userId)
  return notes.map(({ key, title, parentKey, createdAt, revision }) => ({
    key,
    title,
    parentKey,
    createdAt,
    revision,
  }))
}

/** The notes that show directly inside `key`, in tree order, with their text. */
export async function listChildren(db: Database, userId: string, key: string): Promise<Note[]> {
  const tree = buildNoteTree(await listTreeNotes(db, userId))
  if (!tree.has(key)) throw new ApiError(404, 'not_found')
  const keys = tree.childrenOf(key).map((child) => child.key)
  if (keys.length === 0) return []

  const rows = await db
    .selectFrom('notes')
    .selectAll()
    .where('user_id', '=', userId)
    .where('kind', '=', 'note')
    .where('key', 'in', keys)
    .where('deleted_at', 'is', null)
    .execute()
  const byKey = new Map(rows.map((row) => [row.key, toNote(row)]))
  // One deleted since the tree was read is left out.
  return keys.flatMap((child) => byKey.get(child) ?? [])
}

/** Makes an empty note. Sent again after a lost answer, it returns the note as it is by now. */
export async function createNote(
  db: Database,
  userId: string,
  { key, title, parentKey }: CreateNoteRequest,
  now: Date,
): Promise<{ note: Note; created: boolean }> {
  return changeNotes(db, userId, async (trx, changeSeq) => {
    const current = await findRow(trx, userId, 'note', key, { includeDeleted: true })
    if (current !== undefined) {
      if (current.deleted_at !== null) throw new ApiError(409, 'note_deleted')
      throw new NoWrite({ note: toNote(current), created: false })
    }
    await checkParent(trx, userId, key, parentKey)

    const row: NoteRow = {
      id: randomUUID(),
      user_id: userId,
      kind: 'note',
      key,
      content: '',
      revision: 1,
      template_id: null,
      template_revision: null,
      change_seq: changeSeq,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      deleted_at: null,
      title,
      parent_key: parentKey,
    }
    await trx.insertInto('notes').values(row).execute()
    await addRevision(trx, row.id, 1, '', now)
    return { note: toNote(row), created: true }
  })
}

/**
 * Changes a note's title, place or both; the last change wins. It is a new revision with the same
 * text, so that other tabs see it and a text saved meanwhile still merges.
 */
export async function updateNote(
  db: Database,
  userId: string,
  key: string,
  { title, parentKey }: UpdateNoteRequest,
  now: Date,
): Promise<Note> {
  return changeNotes(db, userId, async (trx, changeSeq) => {
    const current = await findRow(trx, userId, 'note', key)
    if (current === undefined) throw new ApiError(404, 'not_found')
    if (parentKey !== undefined) await checkParent(trx, userId, key, parentKey)

    const place = {
      title: title ?? current.title,
      parent_key: parentKey ?? current.parent_key,
    }
    if (place.title === current.title && place.parent_key === current.parent_key) {
      throw new NoWrite(toNote(current))
    }
    const changes = {
      ...place,
      revision: current.revision + 1,
      change_seq: changeSeq,
      updated_at: now.toISOString(),
    }
    await trx.updateTable('notes').set(changes).where('id', '=', current.id).execute()
    await addRevision(trx, current.id, changes.revision, current.content, now)
    return toNote({ ...current, ...changes })
  })
}

/**
 * Deletes a note and everything inside it, if that is still the number of notes the user agreed
 * to. Each gets its own change number, because the changes feed pages by it.
 */
export async function deleteNotes(
  db: Database,
  userId: string,
  key: string,
  count: number,
  now: Date,
): Promise<void> {
  await changeNotes(db, userId, async (trx, firstChangeSeq) => {
    const notes = await listTreeNotes(trx, userId)
    const inside = new Set(buildNoteTree(notes).within(key))
    if (inside.size === 0) throw new ApiError(404, 'not_found')
    if (inside.size !== count) throw new ApiError(409, 'count_changed')

    const going = notes.filter((note) => inside.has(note.key))
    for (const [i, note] of going.entries()) {
      const changeSeq = i === 0 ? firstChangeSeq : await nextChangeSeq(trx, userId)
      await leaveTombstone(trx, note, changeSeq, now)
    }
  })
}

async function checkParent(
  trx: Transaction<DB>,
  userId: string,
  key: string,
  parentKey: string,
): Promise<void> {
  const notes = await listTreeNotes(trx, userId)
  if (!buildNoteTree(notes).has(parentKey) || makesLoop(notes, key, parentKey)) {
    throw new ApiError(400, 'invalid_parent')
  }
}
