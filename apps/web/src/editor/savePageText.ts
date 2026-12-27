import type { Note, PageKind } from '@agendina/contract'
import { ApiError, type Api } from '../api/client.ts'
import { retryDelay } from './autosave.ts'
import { pageTargets } from './pageLinks.ts'

type Options = Omit<NonNullable<Parameters<Api['saveNote']>[4]>, 'links' | 'onlyLinks'>

/**
 * Saves the text of a page with the list of the pages it links to (ADR 0017). Everything that
 * saves one goes through here.
 *
 * The list is not that of a text the server merged: it keeps the links of both sides then, and the
 * right list follows by itself. That is no part of the save, whose text is safe: nobody waits for
 * it or hears that it failed.
 */
export async function savePageText(
  api: Api,
  kind: PageKind,
  key: string,
  content: string,
  baseRevision: number,
  options: Options = {},
): ReturnType<Api['saveNote']> {
  const links = pageTargets(content)
  const result = await api.saveNote(kind, key, content, baseRevision, { ...options, links })
  if (result.status === 'saved' && result.merged) {
    void sendLinks(api, { kind, key }, result.note, options.keepalive)
  }
  return result
}

/** The server will not take it later either. That a note is gone shows when it is read again. */
const isFinal = (error: unknown) => error instanceof ApiError && error.status === 400

/**
 * Sends the list for `merged`, the text as the server has it, until it is answered. Between tries
 * no text is kept: the page is read again, which may have a newer one by then.
 */
async function sendLinks(
  api: Api,
  { kind, key }: { kind: PageKind; key: string },
  merged: Note | null | undefined,
  keepalive = false,
): Promise<void> {
  for (let tries = 0; !api.ended; tries++) {
    try {
      merged ??= await api.getNote(kind, key)
      if (merged === null) return
      // Never changes the page or brings it back. If there is another text by then, the server
      // ignores the list: who saved that has sent its own.
      const links = pageTargets(merged.content)
      await api.saveNote(kind, key, merged.content, merged.revision, {
        keepalive,
        links,
        onlyLinks: true,
      })
      return
    } catch (error) {
      if (isFinal(error)) return
      merged = undefined
      await new Promise((resolve) => setTimeout(resolve, retryDelay(tries)))
    }
  }
}
