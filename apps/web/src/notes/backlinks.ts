import type { Note, NoteChange } from '@agendina/contract'
import { addDays, compareDays, type PageRef } from '@agendina/core'
import { queryOptions, type QueryClient, type QueryKey } from '@tanstack/react-query'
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
      return pages.flatMap((page) => {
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

export const nameOf = ({ kind, key }: Pick<NoteChange, 'kind' | 'key'>) => `${kind}/${key}`

/** Reads the lists on screen again that `changes` can matter to: a page is not in its own. */
export function refreshBacklinks(queryClient: QueryClient, changes: readonly NoteChange[]): void {
  const pages = new Set(changes.filter(({ kind }) => kind !== 'template').map(nameOf))
  const predicate = ({ queryKey: [name, kind, key] }: { queryKey: QueryKey }) =>
    name === BACKLINKS && pages.size > (pages.has(`${String(kind)}/${String(key)}`) ? 1 : 0)
  // A list being read for the first time would otherwise go on with an answer from before.
  void queryClient.cancelQueries({ predicate })
  void queryClient.invalidateQueries({ predicate })
}

/** Takes the notes `gone`, which are deleted, out of every list. */
export function dropBacklinksFrom(queryClient: QueryClient, gone: ReadonlySet<string>): void {
  queryClient.setQueriesData<Backlink[]>({ queryKey: [BACKLINKS] }, (pages) =>
    pages?.filter(({ kind, key }) => kind !== 'note' || !gone.has(key)),
  )
}
