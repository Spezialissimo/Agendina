import { buildNoteTree, noteFiles } from '@agendina/core'
import { Hono } from 'hono'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { requireUser, type AppEnv } from '../http.ts'

/**
 * Marked as made on Unix, readable by all: names of files made on DOS, the default, are converted
 * by macOS' `unzip`, which then cannot write those with accents.
 */
const MADE_ON_UNIX = { os: 3, attrs: 0o644 << 16 }

const FOLDERS = { day: 'days', week: 'weeks', template: 'templates', note: 'notes' } as const

/**
 * `GET /api/export`: every page, note and template as a markdown file in a zip, for backups and
 * leaving. `notes/index.json` says which note, by the key that links use, is in which file.
 */
export function exportRoutes() {
  const routes = new Hono<AppEnv>()

  routes.get('/export', async (c) => {
    const user = requireUser(c)
    const notes = await c
      .get('db')
      .selectFrom('notes')
      .select(['kind', 'key', 'title', 'parent_key', 'content', 'created_at', 'updated_at'])
      .where('user_id', '=', user.id)
      .where('deleted_at', 'is', null)
      .orderBy('kind')
      .orderBy('key')
      .execute()

    const treeNotes = notes
      .filter((note) => note.kind === 'note')
      .map((note) => ({
        key: note.key,
        title: note.title ?? '',
        parentKey: note.parent_key,
        createdAt: note.created_at,
      }))
    const paths = noteFiles(buildNoteTree(treeNotes))
    // `noteFiles` names every note of the tree. Should it ever miss one, that note is still
    // exported, named by its key: a backup must neither fail nor leave a note out.
    const noteFile = (key: string) => paths.get(key) ?? `${key}.md`

    const now = c.get('now')()
    const files: Zippable = {}
    const index: Record<string, string> = {}
    for (const { kind, key, content, updated_at } of notes) {
      const name = kind === 'note' ? noteFile(key) : `${key}.md`
      if (kind === 'note') index[key] = name
      files[`${FOLDERS[kind]}/${name}`] = [strToU8(content), { mtime: new Date(updated_at) }]
    }
    if (treeNotes.length > 0) {
      const json = `${JSON.stringify(index, null, 2)}\n`
      files['notes/index.json'] = [strToU8(json), { mtime: now }]
    }

    const date = now.toISOString().slice(0, 10)
    return c.body(zipSync(files, MADE_ON_UNIX), 200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="agendina-export-${date}.zip"`,
    })
  })

  return routes
}
