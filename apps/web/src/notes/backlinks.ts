import type { Note, NoteChange } from '@agendina/contract'
import { addDays, compareDays, type PageRef } from '@agendina/core'
import { queryOptions, type Query, type QueryClient } from '@tanstack/react-query'
import type { Api } from '../api/client.ts'
import { linkLines, type LinkLine } from '../editor/linkLines.ts'

const BACKLINKS = 'backlinks'
/** How soon a list that could not be read is asked for again. */
const RETRY_MS = 5000

/** A page that links to another, with the lines that do; without the rest of its text. */
export interface Backlink extends Pick<Note, 'kind' | 'key' | 'title' | 'revision'> {
  lines: LinkLine[]
}

/** The pages whose saved text links to `page`; for a week, `key` is its first day as shown. */
export const backlinksQuery = (api: Api, { kind, key }: PageRef) => {
  const queryKey = [BACKLINKS, kind, key]
  return queryOptions({
    queryKey,
    queryFn: async ({ client }): Promise<Backlink[]> => {
      const pages = await api.backlinks(kind, key)
      const known = new Map(
        client.getQueryData<Backlink[]>(queryKey)?.map((page) => [nameOf(page), page]),
      )
      return pages.sort(notesThenNewest).flatMap((page) => {
        const { kind, key, title, revision } = page
        const before = known.get(nameOf(page))
        // Reading a text takes time, and with many of them most are as they were.
        const lines =
          before?.revision === revision ? before.lines : linkLines(page.content, isTarget)
        // The server's list can have a link that the text no longer has.
        return lines.length === 0 ? [] : [{ kind, key, title, revision, lines }]
      })
    },
    refetchInterval: ({ state }) => (state.status === 'error' ? RETRY_MS : false),
  })

  function isTarget(page: PageRef): boolean {
    if (page.kind !== kind) return false
    if (page.kind !== 'week') return page.key === key
    return compareDays(page.key, key) >= 0 && compareDays(page.key, addDays(key, 6)) <= 0
  }
}

// A fixed language, so that the order is the same on every device.
const byTitle = new Intl.Collator('en')

/** Notes by title, then weeks and days, newest first. */
function notesThenNewest(a: Note, b: Note): number {
  const isNote = (page: Note) => page.kind === 'note'
  if (isNote(a) !== isNote(b)) return isNote(a) ? -1 : 1
  const order = isNote(a) ? byTitle.compare(a.title ?? '', b.title ?? '') : compare(b.key, a.key)
  // Same title: by key. A week and its first day have the same key: the week first.
  return order || compare(a.key, b.key) || compare(b.kind, a.kind)
}

function compare(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1
}

export const nameOf = ({ kind, key }: Pick<NoteChange, 'kind' | 'key'>) => `${kind}/${key}`

/** Reads the lists on screen again that `changes` can matter to: a page is not in its own. */
export function refreshBacklinks(queryClient: QueryClient, changes: readonly NoteChange[]): void {
  const pages = new Set(changes.filter(({ kind }) => kind !== 'template').map(nameOf))
  const lists = queryClient.getQueryCache().findAll({
    queryKey: [BACKLINKS],
    predicate: ({ queryKey: [, kind, key] }) =>
      pages.size > (pages.has(`${String(kind)}/${String(key)}`) ? 1 : 0),
  })
  for (const list of lists) void readAgain(queryClient, list)
}

/**
 * A read that is under way may have an answer from before the change, but is not dropped for it: on
 * a slow connection none would ever be done while somebody types. It is followed by one more,
 * however many changes there were.
 */
async function readAgain(queryClient: QueryClient, list: Query): Promise<void> {
  const { queryKey } = list
  const read = () =>
    queryClient.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false })
  // Resolves with the read that is under way, however it ends.
  if (list.state.fetchStatus === 'fetching') await read()
  await read()
}

/** Takes the notes `gone`, which are deleted, out of every list. */
export function dropBacklinksFrom(queryClient: QueryClient, gone: ReadonlySet<string>): void {
  queryClient.setQueriesData<Backlink[]>({ queryKey: [BACKLINKS] }, (pages) =>
    pages?.filter(({ kind, key }) => kind !== 'note' || !gone.has(key)),
  )
}
