import { buildNoteTree, noteFiles } from '@agendina/core'
import { Hono } from 'hono'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { requireUser, type AppEnv } from '../http.ts'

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

    const now = c.get('now')()
    const files: Zippable = {}
    const index: Record<string, string> = {}
    for (const { kind, key, content, updated_at } of notes) {
      let name = `${key}.md`
      if (kind === 'note') {
        // Every note is in the tree, so it has a path.
        name = paths.get(key) ?? name
        index[key] = name
      }
      files[`${FOLDERS[kind]}/${name}`] = [strToU8(content), { mtime: new Date(updated_at) }]
    }
    if (treeNotes.length > 0) {
      const json = `${JSON.stringify(index, null, 2)}\n`
      files['notes/index.json'] = [strToU8(json), { mtime: now }]
    }

    const date = now.toISOString().slice(0, 10)
    return c.body(zipSync(files), 200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="agendina-export-${date}.zip"`,
    })
  })

  return routes
}
