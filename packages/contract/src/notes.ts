import { ROOT_NOTE, isDayKey, type MergeChunk as CoreMergeChunk } from '@agendina/core'
import { z } from 'zod'

export const NoteKind = z.enum(['day', 'week'])
export type NoteKind = z.infer<typeof NoteKind>

/** Everything that is a page with text: a day, a week, or a note without a date (ADR 0016). */
export const PageKind = z.enum([...NoteKind.options, 'note'])
export type PageKind = z.infer<typeof PageKind>

/** A day (`YYYY-MM-DD`); for week notes, the first day of the week. */
export const NoteKey = z.string().refine(isDayKey, 'Expected a day as YYYY-MM-DD')

/** Lower case only: a key is compared as text, so each note must have one way to write it. */
const NoteUuid = z.uuid().lowercase()

/** The key of a note without a date; `root` is the top of the tree. */
export const NoteId = z.union([z.literal(ROOT_NOTE), NoteUuid])
export type NoteId = z.infer<typeof NoteId>

/**
 * One line, also for whatever else reads U+2028 and U+2029 as line breaks. No control characters:
 * Postgres cannot store NUL. May be empty.
 */
export const NoteTitle = z
  .string()
  .max(200)
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'Expected one line without control characters')
export type NoteTitle = z.infer<typeof NoteTitle>

/** A page that a text links to (ADR 0017). For a week, any of its days. */
export const PageTarget = z.discriminatedUnion('kind', [
  z.object({ kind: NoteKind, key: NoteKey }),
  z.object({ kind: z.literal('note'), key: NoteId }),
])
export type PageTarget = z.infer<typeof PageTarget>

const MAX_LINKS = 1000

/** Notes are journal pages; 1 MB of markdown is far beyond any real page. */
const MAX_NOTE_LENGTH = 1_000_000

export const Note = z.object({
  kind: PageKind,
  key: z.string(),
  content: z.string(),
  revision: z.number().int().positive(),
  templateId: z.string().nullable(),
  templateRevision: z.number().int().nullable(),
  // The defaults are for a new tab answered by the previous release during a deploy (ADR 0012).
  /** Null for days and weeks. */
  title: z.string().nullable().default(null),
  /** The note it is in; null for days, weeks and the top note. */
  parentKey: z.string().nullable().default(null),
  updatedAt: z.string(),
})
export type Note = z.infer<typeof Note>

export const NoteResponse = z.object({ note: Note })
export type NoteResponse = z.infer<typeof NoteResponse>

export const NotesQuery = z.object({ kind: NoteKind, from: NoteKey, to: NoteKey })
export type NotesQuery = z.infer<typeof NotesQuery>

export const NotesResponse = z.object({ notes: z.array(Note) })
export type NotesResponse = z.infer<typeof NotesResponse>

export const SaveNoteRequest = z.object({
  content: z.string().max(MAX_NOTE_LENGTH),
  /** The revision the edit started from; 0 for a note that did not exist yet. */
  baseRevision: z.number().int().nonnegative(),
  /**
   * The template revision the page is based on: sent when a page is created from the template,
   * or brought up to a newer template.
   */
  templateRevision: z.number().int().positive().optional(),
  /** The pages the text links to. Without it, the stored list stays. */
  links: z.array(PageTarget).max(MAX_LINKS).optional(),
  /**
   * Sends only `links`, for a text that is saved: no page is made, brought back or changed. The list
   * is ignored unless `content` and `baseRevision` are what the page has now.
   */
  onlyLinks: z.boolean().optional(),
  /** With `parentKey`, only for a note that is not there: what it is made or brought back with. */
  title: NoteTitle.optional(),
  parentKey: NoteId.optional(),
})
export type SaveNoteRequest = z.infer<typeof SaveNoteRequest>

export const CreateNoteRequest = z.object({
  /** Made by the client, so that a link to the note can be written before the answer. */
  key: NoteUuid,
  title: NoteTitle,
  parentKey: NoteId,
})
export type CreateNoteRequest = z.infer<typeof CreateNoteRequest>

export const UpdateNoteRequest = z
  .object({ title: NoteTitle.optional(), parentKey: NoteId.optional() })
  .refine(
    ({ title, parentKey }) => title !== undefined || parentKey !== undefined,
    'Expected a title or a parent',
  )
export type UpdateNoteRequest = z.infer<typeof UpdateNoteRequest>

/** Every note, without its text. */
export const NoteTreeResponse = z.object({
  notes: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      parentKey: z.string().nullable(),
      createdAt: z.string(),
      revision: z.number().int().positive(),
    }),
  ),
})
export type NoteTreeResponse = z.infer<typeof NoteTreeResponse>

/** The pages that link to a page. */
export const BacklinksResponse = z.object({ pages: z.array(Note) })
export type BacklinksResponse = z.infer<typeof BacklinksResponse>

export const SaveNoteResponse = z.object({
  note: Note,
  /** True when the edit was combined with changes saved meanwhile (three-way merge). */
  merged: z.boolean(),
})
export type SaveNoteResponse = z.infer<typeof SaveNoteResponse>

export const MergeChunk: z.ZodType<CoreMergeChunk> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ok'), lines: z.array(z.string()) }),
  z.object({
    type: z.literal('conflict'),
    base: z.array(z.string()),
    mine: z.array(z.string()),
    theirs: z.array(z.string()),
  }),
])

/** 409 body: the edit overlaps changes saved meanwhile; nothing was saved. */
export const NoteConflict = z.object({
  error: z.literal('conflict'),
  current: Note,
  chunks: z.array(MergeChunk),
})
export type NoteConflict = z.infer<typeof NoteConflict>

export const DeleteNoteQuery = z.object({ baseRevision: z.coerce.number().int().positive() })
export type DeleteNoteQuery = z.infer<typeof DeleteNoteQuery>

/** For notes: those the user agreed to delete, the note and everything inside it. */
export const DeleteNotesQuery = z.object({
  /** How many. */
  count: z.coerce.number().int().positive(),
  /** Which, by their `noteSetId`: as many can be others. The previous release does not send it. */
  notes: z.string().max(100).optional(),
})
export type DeleteNotesQuery = z.infer<typeof DeleteNotesQuery>

/**
 * A note's latest state in the changes feed. Deleted notes have `deleted: true` and no content.
 * Templates appear with kind `template` and the kind of page they are for as key.
 */
export const NoteChange = Note.extend({
  kind: z.enum([...PageKind.options, 'template']),
  deleted: z.boolean(),
})
export type NoteChange = z.infer<typeof NoteChange>

export const ChangesQuery = z.object({
  /** Omitted: no changes, only the current cursor, to follow the feed from now on. */
  // Digits only: a blank `since=` must not read as 0, which would send the whole feed.
  since: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
  /** Without it, notes are left out: the previous release stops at a kind it does not know. */
  notes: z.literal('true').optional(),
})
export type ChangesQuery = z.infer<typeof ChangesQuery>

export const ChangesResponse = z.object({
  changes: z.array(NoteChange),
  /** Pass as `since` next time. */
  cursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})
export type ChangesResponse = z.infer<typeof ChangesResponse>
