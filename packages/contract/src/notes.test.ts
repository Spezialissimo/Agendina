import { describe, expect, it } from 'vitest'
import {
  ChangesQuery,
  CreateNoteRequest,
  DeleteNotesQuery,
  Note,
  NoteChange,
  NoteId,
  NoteTitle,
  NotesQuery,
  PageTarget,
  SaveNoteRequest,
  UpdateNoteRequest,
} from './notes.ts'
import { SaveTemplateRequest } from './templates.ts'

const KEY = '3f2b8c1e-5d4a-4b6f-9a7c-0e1d2c3b4a59'
const PARENT = '7a6b5c4d-3e2f-4a1b-8c9d-0f1e2d3c4b5a'

const accepts = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success

describe('NoteTitle', () => {
  it.each(['', 'Ideas', 'Città 🏡 "perché"', 'x'.repeat(200)])('accepts %j', (title) => {
    expect(NoteTitle.parse(title)).toBe(title)
  })

  it.each([
    ['of 201 characters', 'x'.repeat(201)],
    ['with a line feed', 'a\nb'],
    ['ending in a line feed', 'a\n'],
    ['with a carriage return', 'a\rb'],
    ['with a line separator', 'a\u2028b'],
    ['with a paragraph separator', 'a\u2029b'],
    ['with a NUL, which Postgres cannot store', 'a\u0000b'],
    ['with a tab', 'a\tb'],
    ['with an escape character', 'a\u001bb'],
    ['with a delete character', 'a\u007fb'],
  ])('refuses a title %s', (_, title) => {
    expect(accepts(NoteTitle, title)).toBe(false)
  })
})

describe('NoteId', () => {
  it.each(['root', KEY])('accepts %j', (key) => {
    expect(NoteId.parse(key)).toBe(key)
  })

  it.each([KEY.toUpperCase(), 'Root', '', '2026-12-26', `${KEY}\n`, `${KEY}0`, '../root'])(
    'refuses %j',
    (key) => {
      expect(accepts(NoteId, key)).toBe(false)
    },
  )
})

describe('PageTarget', () => {
  it.each([
    { kind: 'day', key: '2026-12-26' },
    { kind: 'week', key: '2026-12-21' },
    { kind: 'note', key: KEY },
    { kind: 'note', key: 'root' },
  ])('accepts $kind $key', (target) => {
    expect(PageTarget.parse(target)).toEqual(target)
  })

  it.each([
    { kind: 'day', key: 'root' },
    { kind: 'week', key: KEY },
    { kind: 'day', key: '2026-02-30' },
    { kind: 'note', key: '2026-12-26' },
    { kind: 'template', key: 'day' },
  ])('refuses $kind $key', (target) => {
    expect(accepts(PageTarget, target)).toBe(false)
  })
})

describe('SaveNoteRequest', () => {
  const before = { content: '# Monday\n', baseRevision: 3, templateRevision: 2 }

  it('reads what the previous release sends unchanged', () => {
    expect(SaveNoteRequest.parse(before)).toEqual(before)
  })

  it('takes the links, and the title and place of a note', () => {
    const request = {
      ...before,
      links: [{ kind: 'note', key: KEY }],
      title: 'Ideas',
      parentKey: 'root',
    }

    expect(SaveNoteRequest.parse(request)).toEqual(request)
  })

  it('takes at most 1000 links', () => {
    const links = (length: number) => Array.from({ length }, () => ({ kind: 'note', key: KEY }))

    expect(accepts(SaveNoteRequest, { ...before, links: links(1000) })).toBe(true)
    expect(accepts(SaveNoteRequest, { ...before, links: links(1001) })).toBe(false)
  })

  it('leaves templates without links, title and place', () => {
    const request = { content: '', baseRevision: 0 }

    expect(
      SaveTemplateRequest.parse({ ...request, links: [], title: 'Ideas', parentKey: 'root' }),
    ).toEqual(request)
  })
})

describe('CreateNoteRequest', () => {
  it('takes a key, a title and a parent', () => {
    const request = { key: KEY, title: '', parentKey: PARENT }

    expect(CreateNoteRequest.parse(request)).toEqual(request)
    expect(accepts(CreateNoteRequest, { ...request, parentKey: 'root' })).toBe(true)
  })

  it.each([
    { key: 'root', title: 'Ideas', parentKey: 'root' },
    { key: KEY.toUpperCase(), title: 'Ideas', parentKey: 'root' },
    { key: KEY, title: 'Ideas' },
    { key: KEY, title: 'Ideas', parentKey: null },
    { key: KEY, parentKey: 'root' },
  ])('refuses %j', (request) => {
    expect(accepts(CreateNoteRequest, request)).toBe(false)
  })
})

describe('UpdateNoteRequest', () => {
  it.each([
    { title: 'Ideas' },
    { title: '' },
    { parentKey: 'root' },
    { title: 'A', parentKey: KEY },
  ])('accepts %j', (request) => {
    expect(UpdateNoteRequest.parse(request)).toEqual(request)
  })

  it.each([{}, { content: 'x' }, { title: undefined }, { parentKey: null }])(
    'refuses %j',
    (request) => {
      expect(accepts(UpdateNoteRequest, request)).toBe(false)
    },
  )
})

describe('Note and NoteChange', () => {
  const note = {
    kind: 'note',
    key: KEY,
    content: '',
    revision: 1,
    templateId: null,
    templateRevision: null,
    title: 'Ideas',
    parentKey: 'root',
    updatedAt: '2026-12-26T10:00:00.000Z',
  }

  it('carry a note with its title and place, and a page without them', () => {
    const page = { ...note, kind: 'day', key: '2026-12-26', title: null, parentKey: null }

    for (const value of [note, page]) {
      expect(Note.parse(value)).toEqual(value)
      expect(NoteChange.parse({ ...value, deleted: false })).toEqual({ ...value, deleted: false })
    }
  })
})

describe('Note, answered by the previous release during a deploy', () => {
  it('reads a page without title and parent as having none', () => {
    const page = {
      kind: 'day',
      key: '2026-12-26',
      content: '# Saturday',
      revision: 2,
      templateId: null,
      templateRevision: null,
      updatedAt: '2026-12-26T10:00:00.000Z',
    }

    expect(Note.parse(page)).toEqual({ ...page, title: null, parentKey: null })
    expect(NoteChange.parse({ ...page, deleted: false })).toMatchObject({
      title: null,
      parentKey: null,
    })
  })
})

describe('queries', () => {
  it('asks for notes in the feed only with notes=true', () => {
    expect(ChangesQuery.parse({ notes: 'true' })).toEqual({ notes: 'true', limit: 500 })
    expect(ChangesQuery.parse({})).toEqual({ limit: 500 })
    expect(accepts(ChangesQuery, { notes: 'false' })).toBe(false)
  })

  it('says how many notes to delete', () => {
    expect(DeleteNotesQuery.parse({ count: '3' })).toEqual({ count: 3 })
    for (const count of ['0', '-1', '1.5', 'all', undefined]) {
      expect(accepts(DeleteNotesQuery, { count })).toBe(false)
    }
  })

  it('says which notes to delete, unless the client is of the previous release', () => {
    const query = { count: '3', notes: '0123456789abcd' }
    expect(DeleteNotesQuery.parse(query)).toEqual({ ...query, count: 3 })
    expect(accepts(DeleteNotesQuery, { count: '3', notes: 'x'.repeat(101) })).toBe(false)
  })

  it('lists only days and weeks by date', () => {
    const range = { from: '2026-12-21', to: '2026-12-27' }

    expect(accepts(NotesQuery, { ...range, kind: 'week' })).toBe(true)
    expect(accepts(NotesQuery, { ...range, kind: 'note' })).toBe(false)
  })
})
