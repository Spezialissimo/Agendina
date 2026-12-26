import { NoteResponse } from '@agendina/contract'
import { testDatabases } from '@agendina/db/testing'
import { unzipSync, strFromU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { useSignedInServer } from '../testing.ts'

describe.each(testDatabases())('export on $kind', ({ create }) => {
  const t = useSignedInServer(create)

  const save = async (kind: string, key: string, content: string, as = t.cookie) => {
    await t.server.saveNote(kind, key, { content, baseRevision: 0 }, as)
  }
  const exportZip = async (as = t.cookie) => {
    const res = await t.server.request('/api/export', { cookie: as })
    expect(res.status).toBe(200)
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    return {
      res,
      files: Object.fromEntries(
        Object.entries(files).map(([name, data]) => [name, strFromU8(data)]),
      ),
    }
  }

  it('downloads a dated zip file', async () => {
    const { res } = await exportZip()

    expect(res.headers.get('content-type')).toBe('application/zip')
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="agendina-export-2026-10-26.zip"',
    )
  })

  it('contains every day and week page as markdown, exactly as written', async () => {
    const day = '- [x] Città 🏋️\r\ntrailing   \n'
    const week = '| Squat | [x] | [ ] |\n'
    await save('day', '2026-10-26', day)
    await save('week', '2026-10-19', week)

    const { files } = await exportZip()

    expect(files).toEqual({ 'days/2026-10-26.md': day, 'weeks/2026-10-19.md': week })
  })

  it('contains the templates, so a backup restores the pre-printed pages too', async () => {
    await t.server.request('/api/templates/week', {
      method: 'PUT',
      cookie: t.cookie,
      body: { content: '## Objectives', baseRevision: 0 },
    })

    const { files } = await exportZip()

    expect(files).toEqual({ 'templates/week.md': '## Objectives' })
  })

  describe('notes', () => {
    const id = (letter: string) => `${letter.repeat(8)}-0000-4000-8000-000000000000`
    const [A, B, C] = [id('a'), id('b'), id('c')]
    const make = async (key: string, title: string, parentKey = 'root', as = t.cookie) => {
      const body = { key, title, parentKey }
      const res = await t.server.request('/api/notes/note', { method: 'POST', cookie: as, body })
      expect(res.status).toBe(201)
    }
    const write = async (key: string, content: string, as = t.cookie) => {
      const { note } = NoteResponse.parse(
        await (await t.server.request(`/api/notes/note/${key}`, { cookie: as })).json(),
      )
      await t.server.saveNote('note', key, { content, baseRevision: note.revision }, as)
    }

    it('contains the notes in folders like the tree, exactly as written, beside the pages', async () => {
      const text = `# Città 🏋️\r\n[Apps](/note/${A})   \n`
      await save('day', '2026-10-26', 'day')
      await save('note', 'root', 'top')
      // Made before the note it is moved into.
      await make(B, 'Agendina: "ideas"')
      await write(B, text)
      await make(A, 'Apps')
      await make(C, 'apps')
      const body = { parentKey: A }
      const path = `/api/notes/note/${B}`
      const moved = await t.server.request(path, { method: 'PATCH', cookie: t.cookie, body })
      expect(moved.status).toBe(200)

      const { files } = await exportZip()

      const { 'notes/index.json': index, ...texts } = files
      expect(texts).toEqual({
        'days/2026-10-26.md': 'day',
        'notes/Notes.md': 'top',
        'notes/Apps.md': '',
        'notes/Apps/Agendina- -ideas-.md': text,
        'notes/apps (2).md': '',
      })
      expect(index).toBe(
        `${JSON.stringify(
          {
            [A]: 'Apps.md',
            [B]: 'Apps/Agendina- -ideas-.md',
            [C]: 'apps (2).md',
            root: 'Notes.md',
          },
          null,
          2,
        )}\n`,
      )
    })

    it('has no file for the top note when nothing was written in it', async () => {
      await make(A, 'Notes')

      const { files } = await exportZip()

      expect(Object.keys(files).sort()).toEqual(['notes/Notes (2).md', 'notes/index.json'])
      expect(JSON.parse(files['notes/index.json'] ?? '')).toEqual({ [A]: 'Notes (2).md' })
    })

    it('leaves out deleted notes', async () => {
      await make(A, 'Apps')
      await make(B, 'Agendina', A)
      await make(C, 'House')
      const deleted = await t.server.request(`/api/notes/note/${A}?count=2`, {
        method: 'DELETE',
        cookie: t.cookie,
      })
      expect(deleted.status).toBe(204)

      const { files } = await exportZip()

      expect(Object.keys(files).sort()).toEqual(['notes/House.md', 'notes/index.json'])
      expect(JSON.parse(files['notes/index.json'] ?? '')).toEqual({ [C]: 'House.md' })
    })

    it('names the notes of one user without regard to those of another', async () => {
      await t.server.request('/api/admin/settings', {
        method: 'PUT',
        cookie: t.cookie,
        body: { signupOpen: true },
      })
      const other = await t.server.signup('other@example.com')
      await make(A, 'Apps')
      await make(B, 'Apps', 'root', other)
      await write(B, 'theirs', other)

      const { files } = await exportZip(other)

      expect(files['notes/Apps.md']).toBe('theirs')
      expect(Object.keys(files).sort()).toEqual(['notes/Apps.md', 'notes/index.json'])
    })
  })

  it('leaves out deleted pages', async () => {
    await save('day', '2026-10-25', 'kept')
    await save('day', '2026-10-26', 'deleted')
    await t.server.request('/api/notes/day/2026-10-26?baseRevision=1', {
      method: 'DELETE',
      cookie: t.cookie,
    })

    const { files } = await exportZip()

    expect(Object.keys(files)).toEqual(['days/2026-10-25.md'])
  })

  it('contains only the signed-in user’s pages', async () => {
    await t.server.request('/api/admin/settings', {
      method: 'PUT',
      cookie: t.cookie,
      body: { signupOpen: true },
    })
    const other = await t.server.signup('other@example.com')
    await save('day', '2026-10-26', 'mine')

    expect((await exportZip(other)).files).toEqual({})
  })

  it('requires a signed-in user', async () => {
    expect((await t.server.request('/api/export')).status).toBe(401)
  })
})
