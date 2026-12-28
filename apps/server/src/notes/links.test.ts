import {
  BacklinksResponse,
  ChangesResponse,
  NoteResponse,
  SaveNoteResponse,
  type PageTarget,
} from '@agendina/contract'
import { addDays } from '@agendina/core'
import { testDatabases } from '@agendina/db/testing'
import { describe, expect, it } from 'vitest'
import { useSignedInServer } from '../testing.ts'

const id = (letter: string) => `${letter.repeat(8)}-0000-4000-8000-000000000000`
const [A, B, C, D] = [id('a'), id('b'), id('c'), id('d')]

const day = (key: string): PageTarget => ({ kind: 'day', key })
const week = (key: string): PageTarget => ({ kind: 'week', key })
const note = (key: string): PageTarget => ({ kind: 'note', key })

const MONDAY = '2026-12-21'
const SATURDAY = '2026-12-26'
/** The page most tests write in, and its text: lines far enough apart to merge. */
const PAGE = day('2026-10-26')
const TEXT = 'one\ntwo\nthree\nfour\nfive'

interface Body {
  content: string
  baseRevision: number
  links?: PageTarget[]
  title?: string
  parentKey?: string
  onlyLinks?: boolean
}

describe.each(testDatabases())('page links on $kind', ({ create }) => {
  const t = useSignedInServer(create)

  const send = (method: string, path: string, body?: unknown, as = t.cookie) =>
    t.server.request(`/api${path}`, { method, cookie: as, body })
  const put = ({ kind, key }: PageTarget, body: Body, as = t.cookie) =>
    send('PUT', `/notes/${kind}/${key}`, body, as)
  const save = async (page: PageTarget, body: Body, as = t.cookie) => {
    const res = await put(page, body, as)
    expect(res.status).toBe(200)
    return SaveNoteResponse.parse(await res.json())
  }
  /** Makes a page with these links. */
  const write = (page: PageTarget, links: PageTarget[], title = 'Untitled', as = t.cookie) =>
    save(
      page,
      {
        content: 'text',
        baseRevision: 0,
        links,
        ...(page.kind === 'note' ? { title, parentKey: 'root' } : {}),
      },
      as,
    )
  const backlinks = async ({ kind, key }: PageTarget, as = t.cookie) => {
    const res = await send('GET', `/notes/${kind}/${key}/backlinks`, undefined, as)
    expect(res.status).toBe(200)
    return BacklinksResponse.parse(await res.json()).pages
  }
  const linking = async (page: PageTarget, as = t.cookie) =>
    (await backlinks(page, as)).map(({ kind, key }) => ({ kind, key }))
  const feed = async (query = '') =>
    ChangesResponse.parse(await (await send('GET', `/changes?${query}`)).json())
  const remove = async ({ kind, key }: PageTarget, query: string) => {
    expect((await send('DELETE', `/notes/${kind}/${key}?${query}`)).status).toBe(204)
  }

  it('requires a signed-in user', async () => {
    const res = await t.server.request(`/api/notes/note/${A}/backlinks`)

    expect(res.status).toBe(401)
  })

  it.each(['/notes/template/day/backlinks', '/notes/day/monday/backlinks'])(
    'refuses %s',
    async (path) => {
      expect((await send('GET', path)).status).toBe(400)
    },
  )

  describe('saving', () => {
    it('a save stores its links, and the next save replaces them', async () => {
      const { note: saved } = await save(PAGE, {
        content: TEXT,
        baseRevision: 0,
        links: [note(A), day(SATURDAY)],
      })
      expect(await backlinks(note(A))).toEqual([saved])
      expect(await linking(day(SATURDAY))).toEqual([PAGE])

      await save(PAGE, { content: 'new', baseRevision: 1, links: [note(B), day(SATURDAY)] })

      expect(await linking(note(A))).toEqual([])
      expect(await linking(note(B))).toEqual([PAGE])
      expect(await linking(day(SATURDAY))).toEqual([PAGE])

      await save(PAGE, { content: 'none', baseRevision: 2, links: [] })

      expect(await linking(day(SATURDAY))).toEqual([])
    })

    it('counts a page listed twice once', async () => {
      await write(PAGE, [note(A), note(A)])

      expect(await linking(note(A))).toEqual([PAGE])
    })

    it('stores as many links as may be sent', async () => {
      const links = Array.from({ length: 1000 }, (_, i) => day(addDays(MONDAY, i)))

      await write(PAGE, links)

      expect(await linking(day(addDays(MONDAY, 999)))).toEqual([PAGE])
    })

    it('a save without a list leaves the stored one', async () => {
      await write(PAGE, [note(A)])

      await save(PAGE, { content: 'new', baseRevision: 1 })

      expect(await linking(note(A))).toEqual([PAGE])
    })

    it('a new title or place leaves the stored list', async () => {
      await write(note(A), [note(B)])

      expect((await send('PATCH', `/notes/note/${A}`, { title: 'New' })).status).toBe(200)

      expect(await linking(note(B))).toEqual([note(A)])
    })

    it('the text is never compared with the list', async () => {
      await save(PAGE, { content: 'no link here', baseRevision: 0, links: [note(A)] })
      expect(await linking(note(A))).toEqual([PAGE])

      await save(PAGE, { content: `[B](/note/${B})`, baseRevision: 1, links: [] })
      expect(await linking(note(B))).toEqual([])
    })

    it('a list for the current revision with the same text replaces the stored one, as no change', async () => {
      await write(PAGE, [note(A)])
      const { cursor } = await feed()

      const saved = await save(PAGE, { content: 'text', baseRevision: 1, links: [note(B)] })

      expect(saved).toMatchObject({ merged: false, note: { revision: 1 } })
      expect(await linking(note(A))).toEqual([])
      expect(await linking(note(B))).toEqual([PAGE])
      expect((await feed()).cursor).toBe(cursor)
    })

    it('a template brought in with a list stores both', async () => {
      const template = { content: 'text', baseRevision: 0 }
      expect((await send('PUT', '/templates/day', template)).status).toBe(200)
      await write(PAGE, [note(A)])

      const res = await send('PUT', `/notes/day/${PAGE.key}`, {
        content: 'text',
        baseRevision: 1,
        templateRevision: 1,
        links: [note(B)],
      })

      expect(SaveNoteResponse.parse(await res.json()).note.revision).toBe(2)
      expect(await linking(note(A))).toEqual([])
      expect(await linking(note(B))).toEqual([PAGE])
    })
  })

  describe('saving on an older revision', () => {
    /** Revision 2 changed the first line and links to B and D; revision 1 linked to A and D. */
    const changedElsewhere = async () => {
      await save(PAGE, { content: TEXT, baseRevision: 0, links: [note(A), note(D)] })
      const content = TEXT.replace('one', 'ONE')
      await save(PAGE, { content, baseRevision: 1, links: [note(B), note(D)] })
      return content
    }

    it('after a merge the stored and the sent links are both kept, until the list for that revision comes', async () => {
      await changedElsewhere()

      const merged = await save(PAGE, {
        content: TEXT.replace('five', 'FIVE'),
        baseRevision: 1,
        links: [note(A), note(C), note(D)],
      })

      expect(merged).toMatchObject({ merged: true, note: { revision: 3 } })
      for (const key of [A, B, C, D]) expect(await linking(note(key))).toEqual([PAGE])

      const { cursor } = await feed()
      const again = await save(PAGE, {
        content: merged.note.content,
        baseRevision: 3,
        links: [note(B), note(C)],
      })

      expect(again).toEqual({ merged: false, note: merged.note })
      for (const key of [A, D]) expect(await linking(note(key))).toEqual([])
      for (const key of [B, C]) expect(await linking(note(key))).toEqual([PAGE])
      expect(await feed(`since=${String(cursor)}&notes=true`)).toEqual({
        changes: [],
        cursor,
        hasMore: false,
      })
    })

    it('the list for a merged text is ignored when it comes after a newer save', async () => {
      await changedElsewhere()
      const merged = await save(PAGE, {
        content: TEXT.replace('five', 'FIVE'),
        baseRevision: 1,
        links: [note(A)],
      })
      const third = await save(PAGE, {
        content: merged.note.content.replace('three', 'THREE'),
        baseRevision: 3,
        links: [note(C)],
      })

      const late = await save(PAGE, {
        content: merged.note.content,
        baseRevision: 3,
        links: [note(A), note(B)],
      })

      expect(late.note).toEqual(third.note)
      for (const key of [A, B, D]) expect(await linking(note(key))).toEqual([])
      expect(await linking(note(C))).toEqual([PAGE])
    })

    it('a merge without a list leaves the stored one', async () => {
      await changedElsewhere()

      await save(PAGE, { content: TEXT.replace('five', 'FIVE'), baseRevision: 1 })

      expect(await linking(note(B))).toEqual([PAGE])
    })

    it('a merge keeps all links, also when they are more than may be sent', async () => {
      const links = (from: number) =>
        Array.from({ length: 1000 }, (_, i) => day(addDays(MONDAY, from + i)))
      await save(PAGE, { content: TEXT, baseRevision: 0 })
      const content = TEXT.replace('one', 'ONE')
      await save(PAGE, { content, baseRevision: 1, links: links(0) })

      await save(PAGE, {
        content: TEXT.replace('five', 'FIVE'),
        baseRevision: 1,
        links: links(1000),
      })

      for (const i of [0, 999, 1000, 1999]) {
        expect(await linking(day(addDays(MONDAY, i)))).toEqual([PAGE])
      }
    })

    it.each([
      ['its own text', TEXT],
      ['the text of the newer one', TEXT.replace('one', 'ONE')],
    ])('a list on an older revision with unchanged text is ignored: %s', async (_, content) => {
      const current = await changedElsewhere()

      const saved = await save(PAGE, { content, baseRevision: 1, links: [note(C)] })

      expect(saved.note).toMatchObject({ content: current, revision: 2 })
      expect(await linking(note(B))).toEqual([PAGE])
      expect(await linking(note(C))).toEqual([])
    })

    it('a conflict stores no links', async () => {
      await changedElsewhere()

      const res = await put(PAGE, {
        content: TEXT.replace('one', 'mine'),
        baseRevision: 1,
        links: [note(C)],
      })

      expect(res.status).toBe(409)
      expect(await linking(note(B))).toEqual([PAGE])
      expect(await linking(note(C))).toEqual([])
    })
  })

  describe('deleting', () => {
    it.each([
      ['day', PAGE, 'baseRevision=1'],
      ['note', note(D), 'count=1'],
    ])('a deleted %s links to nothing, and links to it stay', async (_, page, query) => {
      await write(page, [note(A)])
      await write(note(B), [page])

      await remove(page, query)

      expect(await linking(note(A))).toEqual([])
      expect(await linking(page)).toEqual([note(B)])
      expect(await t.handle.db.selectFrom('note_links').select('target_key').execute()).toEqual([
        { target_key: page.key },
      ])
    })

    it.each([
      ['day', PAGE, 'baseRevision=1'],
      ['note', note(D), 'count=1'],
    ])('a %s brought back links to what its new list says', async (_, page, query) => {
      await write(page, [note(A)])
      await remove(page, query)

      await save(page, {
        content: 'text edited',
        baseRevision: 1,
        links: [note(C)],
        title: 'Back',
        parentKey: 'root',
      })

      expect(await linking(note(A))).toEqual([])
      expect(await linking(note(C))).toEqual([page])
    })

    it('a page deleted by the previous release, which leaves its list, does not show', async () => {
      await write(PAGE, [note(A)])
      await t.handle.db
        .updateTable('notes')
        .set({ content: '', deleted_at: '2026-10-26T10:00:00.000Z' })
        .execute()

      expect(await linking(note(A))).toEqual([])
    })

    it('a list for a page that stays deleted is not stored', async () => {
      await write(PAGE, [])
      await remove(PAGE, 'baseRevision=1')

      await put(PAGE, { content: '', baseRevision: 2, links: [note(A)] })
      await save(PAGE, { content: 'back', baseRevision: 2 })

      expect(await linking(note(A))).toEqual([])
    })
  })

  describe('a list alone, for the text that it says', () => {
    it.each([PAGE, week(SATURDAY)])('is stored, and never brings back the page', async (page) => {
      await write(page, [])
      await put(page, { content: 'text', baseRevision: 1, links: [note(A)], onlyLinks: true })
      expect(await linking(note(A))).toEqual([page])
      await remove(page, 'baseRevision=1')

      const res = await put(page, {
        content: 'text',
        baseRevision: 1,
        links: [note(A)],
        onlyLinks: true,
      })

      expect(res.status).toBe(404)
      expect(await linking(note(A))).toEqual([])
      // A text brings it back, as before.
      expect((await put(page, { content: 'text', baseRevision: 1 })).status).toBe(200)
    })

    it.each([PAGE, week(MONDAY), note(D)])(
      'leaves a page alone that was deleted and written anew: %j',
      async (page) => {
        await write(page, [])
        await remove(page, page.kind === 'note' ? 'count=1' : 'baseRevision=1')
        const { note: anew } = await save(page, {
          content: 'new\n',
          baseRevision: 2,
          links: [note(B)],
          title: 'Anew',
          parentKey: 'root',
        })
        const { cursor } = await feed()

        for (const list of [
          { content: 'text', baseRevision: 1 },
          { content: 'text', baseRevision: 0 },
          { content: 'text', baseRevision: anew.revision },
          { content: 'new\n', baseRevision: 1 },
        ]) {
          const body = { ...list, links: [note(A)], onlyLinks: true }
          expect(await save(page, body)).toEqual({ note: anew, merged: false })
        }

        expect(await linking(note(A))).toEqual([])
        expect(await linking(note(B))).toEqual([page])
        expect((await feed()).cursor).toBe(cursor)
      },
    )

    it('makes no page either', async () => {
      const res = await put(PAGE, { content: '', baseRevision: 0, links: [], onlyLinks: true })

      expect(res.status).toBe(404)
    })
  })

  describe('what links to a page', () => {
    it('answers also for a page that is not there', async () => {
      expect(await backlinks(note(A))).toEqual([])
      expect(await backlinks(day(SATURDAY))).toEqual([])
    })

    it('lists each page, in an order that does not depend on the titles', async () => {
      const target = note('root')
      await write(day('2026-12-22'), [target])
      await write(note(A), [target], 'banana')
      await write(week(MONDAY), [target])
      await write(note(B), [target], 'Cherry')
      await write(day(MONDAY), [target])
      await write(note(C), [target], 'Apple')
      await write(day('2025-12-31'), [target])

      const pages = await backlinks(target)

      expect(pages.map(({ kind, key, title }) => title ?? `${kind} ${key}`)).toEqual([
        `week ${MONDAY}`,
        'banana',
        'Cherry',
        'Apple',
        'day 2025-12-31',
        `day ${MONDAY}`,
        'day 2026-12-22',
      ])
      expect(pages[3]).toEqual(
        NoteResponse.parse(await (await send('GET', `/notes/note/${C}`)).json()).note,
      )
    })

    it('a day and a week with the same key are two pages', async () => {
      await write(note(A), [day(MONDAY)])
      await write(note(B), [week(MONDAY)])

      expect(await linking(day(MONDAY))).toEqual([note(A)])
      expect(await linking(week(MONDAY))).toEqual([note(B)])
    })

    it('a week is linked to by any of its seven days, and not by the eighth', async () => {
      await write(note(A), [week(MONDAY)], 'first')
      await write(note(B), [week(addDays(MONDAY, 6))], 'last')
      await write(note(C), [week(addDays(MONDAY, 7))], 'after')
      await write(note(D), [week(addDays(MONDAY, -1))], 'before')

      expect(await linking(week(MONDAY))).toEqual([note(A), note(B)])
    })

    it('a page that links to two days of a week is listed once', async () => {
      await write(note(A), [week(MONDAY), week(SATURDAY)])

      expect(await linking(week(MONDAY))).toEqual([note(A)])
    })

    it('a page does not list itself', async () => {
      await write(PAGE, [PAGE])
      await write(note(A), [note(A)])
      await write(week(MONDAY), [week(SATURDAY)])

      expect(await linking(PAGE)).toEqual([])
      expect(await linking(note(A))).toEqual([])
      expect(await linking(week(MONDAY))).toEqual([])
    })

    it('a week does not list itself when it is keyed on another of its days', async () => {
      // Written while weeks began on Monday, asked for now that they begin on Sunday.
      const sunday = addDays(MONDAY, -1)
      await write(week(MONDAY), [week(MONDAY)])
      await write(day(MONDAY), [week(MONDAY)])
      await write(week(addDays(sunday, 7)), [week(MONDAY)])

      expect(await linking(week(sunday))).toEqual([week(addDays(sunday, 7)), day(MONDAY)])
    })

    it('templates never show in backlinks', async () => {
      const template = { content: `[A](/note/${A})`, baseRevision: 0, links: [note(A)] }
      expect((await send('PUT', '/templates/day', template)).status).toBe(200)
      expect(await linking(note(A))).toEqual([])

      const { id: note_id } = await t.handle.db
        .selectFrom('notes')
        .select('id')
        .where('kind', '=', 'template')
        .executeTakeFirstOrThrow()
      await t.handle.db
        .insertInto('note_links')
        .values({ note_id, target_kind: 'note', target_key: A })
        .execute()

      expect(await linking(note(A))).toEqual([])
    })
  })

  it('links and backlinks of one account never show in another', async () => {
    await write(PAGE, [note(A), week(MONDAY)])
    await send('PUT', '/admin/settings', { signupOpen: true })
    const other = await t.server.signup('other@example.com')

    expect(await linking(note(A), other)).toEqual([])
    expect(await linking(week(MONDAY), other)).toEqual([])

    await write(PAGE, [note(A)], undefined, other)
    await save(PAGE, { content: 'theirs', baseRevision: 1, links: [note(A), note(B)] }, other)

    expect((await backlinks(note(A), other)).map((page) => page.content)).toEqual(['theirs'])
    expect((await backlinks(note(A))).map((page) => page.content)).toEqual(['text'])
    expect(await linking(note(B))).toEqual([])

    const gone = await send('DELETE', `/notes/day/${PAGE.key}?baseRevision=2`, undefined, other)

    expect(gone.status).toBe(204)
    expect(await linking(note(A), other)).toEqual([])
    expect(await linking(note(A))).toEqual([PAGE])
    expect(await linking(week(MONDAY))).toEqual([PAGE])
  })
})
