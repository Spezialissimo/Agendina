import { randomUUID } from 'node:crypto'
import { buildNoteTree, noteSetId } from '@agendina/core'
import type {
  CreateNoteRequest,
  DeleteNotesQuery,
  Note,
  NoteTreeResponse,
  UpdateNoteRequest,
} from '@agendina/contract'
import type { DB, Database } from '@agendina/db'
import type { Transaction } from 'kysely'
import { ApiError } from '../http.ts'
import {
  addRevision,
  changeNotes,
  findRow,
  leaveTombstones,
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
  return changeNotes(db, userId, async (trx) => {
    const current = await findRow(trx, userId, 'note', key, { includeDeleted: true })
    if (current !== undefined) {
      if (current.deleted_at !== null) throw new ApiError(409, 'note_deleted')
      return { note: toNote(current), created: false }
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
      change_seq: await nextChangeSeq(trx, userId),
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
  return changeNotes(db, userId, async (trx) => {
    const current = await findRow(trx, userId, 'note', key)
    if (current === undefined) throw new ApiError(404, 'not_found')
    if (parentKey !== undefined) await checkParent(trx, userId, key, parentKey)

    const place = {
      title: title ?? current.title,
      parent_key: parentKey ?? current.parent_key,
    }
    if (place.title === current.title && place.parent_key === current.parent_key) {
      return toNote(current)
    }
    const changes = {
      ...place,
      revision: current.revision + 1,
      change_seq: await nextChangeSeq(trx, userId),
      updated_at: now.toISOString(),
    }
    await trx.updateTable('notes').set(changes).where('id', '=', current.id).execute()
    await addRevision(trx, current.id, changes.revision, current.content, now)
    return toNote({ ...current, ...changes })
  })
}

/**
 * Deletes a note and everything inside it, if those are still the notes the user agreed to: as many,
 * and, where the client says which, the same.
 */
export async function deleteNotes(
  db: Database,
  userId: string,
  key: string,
  agreed: DeleteNotesQuery,
  now: Date,
): Promise<void> {
  await changeNotes(db, userId, async (trx) => {
    const notes = await listTreeNotes(trx, userId)
    const inside = new Set(buildNoteTree(notes).within(key))
    if (inside.size === 0) throw new ApiError(404, 'not_found')
    const isAgreed =
      inside.size === agreed.count &&
      (agreed.notes === undefined || agreed.notes === noteSetId([...inside]))
    if (!isAgreed) throw new ApiError(409, 'count_changed')

    const going = notes.filter((note) => inside.has(note.key))
    await leaveTombstones(trx, userId, going, now)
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
