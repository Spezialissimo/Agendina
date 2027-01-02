import { ROOT_NOTE, compareDays } from '@agendina/core'
import {
  ChangesQuery,
  CreateNoteRequest,
  DeleteNoteQuery,
  DeleteNotesQuery,
  NoteId,
  NoteKey,
  NoteKind,
  NotesQuery,
  PageTarget,
  SaveNoteRequest,
  UpdateNoteRequest,
  type BacklinksResponse,
  type ChangesResponse,
  type NoteConflict,
  type NoteResponse,
  type NotesResponse,
  type NoteTreeResponse,
  type SaveNoteResponse,
} from '@agendina/contract'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { ApiError, parse, readJson, requireUser, type AppEnv } from '../http.ts'
import { listBacklinks } from './links.ts'
import {
  deleteNote,
  getNote,
  latestChange,
  listChanges,
  listNotes,
  saveNote,
  toNote,
} from './repository.ts'
import { createNote, deleteNotes, listChildren, listTree, updateNote } from './tree.ts'

/** The week strip and a year view are the largest ranges the app needs. */
const MAX_RANGE_DAYS = 366

const DatedPath = z.object({ kind: NoteKind, key: NoteKey })
const NoteIdPath = z.object({ key: NoteId })

export function notesRoutes() {
  const routes = new Hono<AppEnv>()

  routes.get('/notes', async (c) => {
    const user = requireUser(c)
    const query = parse(NotesQuery, c.req.query())
    const span = compareDays(query.to, query.from)
    if (span < 0 || span > MAX_RANGE_DAYS) throw new ApiError(400, 'invalid_request')
    const notes = await listNotes(c.get('db'), user.id, query.kind, query.from, query.to)
    return c.json({ notes } satisfies NotesResponse)
  })

  routes.get('/notes/tree', async (c) => {
    const user = requireUser(c)
    const notes = await listTree(c.get('db'), user.id)
    return c.json({ notes } satisfies NoteTreeResponse)
  })

  routes.get('/notes/note/:key/children', async (c) => {
    const user = requireUser(c)
    const { key } = parse(NoteIdPath, c.req.param())
    const notes = await listChildren(c.get('db'), user.id, key)
    return c.json({ notes } satisfies NotesResponse)
  })

  routes.post('/notes/note', async (c) => {
    const user = requireUser(c)
    const request = await readJson(c, CreateNoteRequest)
    const { note, created } = await createNote(c.get('db'), user.id, request, c.get('now')())
    return c.json({ note } satisfies NoteResponse, created ? 201 : 200)
  })

  routes.patch('/notes/note/:key', async (c) => {
    const user = requireUser(c)
    const key = changeableKey(c)
    const request = await readJson(c, UpdateNoteRequest)
    const note = await updateNote(c.get('db'), user.id, key, request, c.get('now')())
    return c.json({ note } satisfies NoteResponse)
  })

  routes.delete('/notes/note/:key', async (c) => {
    const user = requireUser(c)
    const key = changeableKey(c)
    const { count } = parse(DeleteNotesQuery, c.req.query())
    await deleteNotes(c.get('db'), user.id, key, count, c.get('now')())
    return c.body(null, 204)
  })

  routes.get('/notes/:kind/:key', async (c) => {
    const user = requireUser(c)
    const { kind, key } = pagePath(c)
    const note = await getNote(c.get('db'), user.id, kind, key)
    if (note === undefined) throw new ApiError(404, 'not_found')
    return c.json({ note } satisfies NoteResponse)
  })

  /** Also for a page that is not there: links to it are kept. */
  routes.get('/notes/:kind/:key/backlinks', async (c) => {
    const user = requireUser(c)
    const pages = await listBacklinks(c.get('db'), user.id, pagePath(c))
    return c.json({ pages: pages.map(toNote) } satisfies BacklinksResponse)
  })

  routes.put('/notes/:kind/:key', async (c) => {
    const user = requireUser(c)
    const { kind, key } = pagePath(c)
    const { content, baseRevision, templateRevision, links, title, parentKey } = await readJson(
      c,
      SaveNoteRequest,
    )
    const result = await saveNote(
      c.get('db'),
      user.id,
      kind,
      key,
      content,
      baseRevision,
      c.get('now')(),
      { templateRevision, links, title, parentKey },
    )
    if (result.status === 'conflict') {
      return c.json(
        {
          error: 'conflict',
          current: result.current,
          chunks: result.chunks,
        } satisfies NoteConflict,
        409,
      )
    }
    return c.json({ note: result.note, merged: result.merged } satisfies SaveNoteResponse)
  })

  routes.delete('/notes/:kind/:key', async (c) => {
    const user = requireUser(c)
    const { kind, key } = parse(DatedPath, c.req.param())
    const { baseRevision } = parse(DeleteNoteQuery, c.req.query())
    await deleteNote(c.get('db'), user.id, kind, key, baseRevision, c.get('now')())
    return c.body(null, 204)
  })

  routes.get('/changes', async (c) => {
    const user = requireUser(c)
    const { since, limit, notes } = parse(ChangesQuery, c.req.query())
    const feed =
      since === undefined
        ? { changes: [], cursor: await latestChange(c.get('db'), user.id), hasMore: false }
        : await listChanges(c.get('db'), user.id, since, limit, { includeNotes: notes === 'true' })
    return c.json(feed satisfies ChangesResponse)
  })

  return routes
}

function pagePath(c: Context<AppEnv>) {
  return parse(PageTarget, c.req.param())
}

/** The top of the tree is always there, titled "Notes": only its text changes. */
function changeableKey(c: Context<AppEnv>): string {
  const { key } = parse(NoteIdPath, c.req.param())
  if (key === ROOT_NOTE) throw new ApiError(400, 'invalid_request')
  return key
}
