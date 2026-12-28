import {
  ApiErrorBody,
  AuthState,
  BacklinksResponse,
  ChangesResponse,
  InstanceSettings,
  NoteChange,
  NoteConflict,
  NoteResponse,
  NoteTreeResponse,
  NotesResponse,
  SaveNoteResponse,
  SaveTemplateResponse,
  SettingsResponse,
  TemplateConflict,
  TemplateForPageResponse,
  TemplateResponse,
  TemplateRevisionResponse,
  UserResponse,
  type Credentials,
  type Note,
  type CreateNoteRequest,
  type NoteKind,
  type PageKind,
  type PageTarget,
  type Template,
  type UpdateNoteRequest,
  type UserSettings,
} from '@agendina/contract'
import type { DayKey, MergeChunk } from '@agendina/core'
import { z } from 'zod'

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's error code, e.g. `invalid_credentials`. */
    readonly code: string,
  ) {
    super(`API request failed: ${status} ${code}`)
    this.name = 'ApiError'
  }
}

type SaveResult =
  | { status: 'saved'; note: Note; merged: boolean }
  | { status: 'conflict'; current: Note; chunks: MergeChunk[] }

type SaveTemplateResult =
  | { status: 'saved'; template: Template; merged: boolean }
  | { status: 'conflict'; current: Template; chunks: MergeChunk[] }

/**
 * How long a save of the settings may go unanswered. They are sent one at a time, so one without
 * an answer would hold up all that follow, and signing out.
 */
const SETTINGS_LIMIT_MS = 10_000

/** The feed without changes of a kind this version does not know: they must not stop it. */
const KnownChanges = ChangesResponse.extend({
  changes: z
    .array(z.looseObject({ kind: z.string() }))
    .transform((changes) =>
      changes.filter(({ kind }) => NoteChange.shape.kind.safeParse(kind).success),
    )
    .pipe(ChangesResponse.shape.changes),
})

/** Typed access to the Agendina API. Every response is validated against the shared contract. */
export class Api {
  constructor(
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
    /** Whether nobody may have an answer any more. */
    private readonly hasEnded: () => boolean = () => false,
  ) {}

  /**
   * A client for what one account does. The server refuses it under any other account's session,
   * and nothing is written once `mayWrite` says no. Once it `hasEnded`, what is still answered is
   * dropped. `refused` is told when the server does not take this account for the one signed in.
   */
  forAccount(
    userId: string,
    mayWrite: () => boolean,
    hasEnded = () => false,
    refused: () => void = () => undefined,
  ): Api {
    return new Api(async (input, init = {}) => {
      const method = init.method ?? 'GET'
      // Signing out is itself a POST.
      const isWrite = method !== 'GET' && !input.startsWith('/api/auth/')
      if (isWrite && !mayWrite()) throw new Error('Signed out: not sent')
      const headers = new Headers(init.headers)
      headers.set('x-agendina-user', userId)
      const response = await this.fetchFn(input, { ...init, headers })
      if (response.status === 401) refused()
      return response
    }, hasEnded)
  }

  /** Whether its account signed out for good: nothing is sent or read any more. */
  get ended(): boolean {
    return this.hasEnded()
  }

  authState() {
    return this.call('GET', '/api/auth/state', AuthState)
  }

  signup(credentials: Credentials) {
    return this.call('POST', '/api/auth/signup', UserResponse, credentials)
  }

  login(credentials: Credentials) {
    return this.call('POST', '/api/auth/login', UserResponse, credentials)
  }

  async logout(): Promise<void> {
    await this.send('POST', '/api/auth/logout')
  }

  setInstanceSettings(settings: InstanceSettings) {
    return this.call('PUT', '/api/admin/settings', InstanceSettings, settings)
  }

  /** The note, or null if nobody wrote that page yet. */
  async getNote(kind: PageKind, key: string): Promise<Note | null> {
    const res = await this.send('GET', `/api/notes/${kind}/${key}`, undefined, [404])
    if (res.status === 404) return null
    return (await this.parse(res, NoteResponse)).note
  }

  async listNotes(kind: NoteKind, from: DayKey, to: DayKey): Promise<Note[]> {
    const query = new URLSearchParams({ kind, from, to })
    return (await this.call('GET', `/api/notes?${query.toString()}`, NotesResponse)).notes
  }

  /** Every note without its text, for `buildNoteTree`; the top one only once it is written. */
  async noteTree(): Promise<NoteTreeResponse['notes']> {
    return (await this.call('GET', '/api/notes/tree', NoteTreeResponse)).notes
  }

  /** The notes directly inside note `key`, in tree order, with their text. */
  async noteChildren(key: string): Promise<Note[]> {
    return (await this.call('GET', `/api/notes/note/${key}/children`, NotesResponse)).notes
  }

  /**
   * The pages that link to a page, itself left out, with their text: which lines do is not for the
   * server to read. For a week, `key` and the six days after it stand for it.
   */
  async backlinks(kind: PageKind, key: string): Promise<Note[]> {
    return (await this.call('GET', `/api/notes/${kind}/${key}/backlinks`, BacklinksResponse)).pages
  }

  /**
   * Makes an empty note. May be sent again after a lost answer. `keepalive` as in `saveNote`;
   * `signal` gives the request up.
   */
  async createNote(
    note: CreateNoteRequest,
    { keepalive = false, signal }: { keepalive?: boolean; signal?: AbortSignal } = {},
  ): Promise<Note> {
    const res = await this.send('POST', '/api/notes/note', note, [], keepalive, signal)
    return (await this.parse(res, NoteResponse)).note
  }

  /**
   * Changes a note's title, place or both; the last change wins. `keepalive` as in `saveNote`;
   * `signal` gives the request up.
   */
  async updateNote(
    key: string,
    change: UpdateNoteRequest,
    { keepalive = false, signal }: { keepalive?: boolean; signal?: AbortSignal } = {},
  ): Promise<Note> {
    const res = await this.send('PATCH', `/api/notes/note/${key}`, change, [], keepalive, signal)
    return (await this.parse(res, NoteResponse)).note
  }

  /**
   * Deletes a note and everything inside it: `count` notes, as the user agreed to. Rejects with
   * `count_changed` when it is another number by now, or, with their `noteSetId` as `notes`, when
   * they are others. `signal` gives the request up; one that the server has begun is not taken back.
   */
  async deleteNotes(
    key: string,
    count: number,
    { notes, signal }: { notes?: string; signal?: AbortSignal } = {},
  ): Promise<void> {
    const which = notes === undefined ? '' : `&notes=${encodeURIComponent(notes)}`
    const path = `/api/notes/note/${key}?count=${String(count)}${which}`
    await this.send('DELETE', path, undefined, [], false, signal)
  }

  /**
   * Saves on top of `baseRevision`; a conflict is a normal result, not an error. `keepalive` lets
   * the request finish even if the page is being closed. `templateRevision` records the template
   * revision the page is based on. `title` and `parentKey` are what a note that was deleted comes
   * back with; one that is there keeps its own. `links` are the pages the text links to; pages are
   * saved with `savePageText`, which finds them.
   */
  async saveNote(
    kind: PageKind,
    key: string,
    content: string,
    baseRevision: number,
    {
      keepalive = false,
      ...details
    }: {
      keepalive?: boolean
      templateRevision?: number | undefined
      title?: string | undefined
      parentKey?: string | undefined
      links?: PageTarget[] | undefined
      onlyLinks?: boolean | undefined
    } = {},
  ): Promise<SaveResult> {
    return this.saveOrConflict(
      `/api/notes/${kind}/${key}`,
      { content, baseRevision, ...details },
      SaveNoteResponse,
      NoteConflict,
      keepalive,
    )
  }

  /** The template for `kind` pages, or null if the user has not written one. */
  async template(kind: NoteKind): Promise<Template | null> {
    return (await this.call('GET', `/api/templates/${kind}`, TemplateResponse)).template
  }

  /**
   * Saves the template on top of `baseRevision`, like `saveNote`. The new revision applies to
   * pages nobody wrote yet from `appliesFrom` on (by default, from the start).
   */
  async saveTemplate(
    kind: NoteKind,
    content: string,
    baseRevision: number,
    appliesFrom?: DayKey,
  ): Promise<SaveTemplateResult> {
    return this.saveOrConflict(
      `/api/templates/${kind}`,
      { content, baseRevision, appliesFrom },
      SaveTemplateResponse,
      TemplateConflict,
    )
  }

  /** The template revision page `key` starts from while nobody wrote it; null if none applies. */
  async templateFor(
    kind: NoteKind,
    key: DayKey,
  ): Promise<{ revision: number; content: string } | null> {
    const path = `/api/templates/${kind}/for/${key}`
    return (await this.call('GET', path, TemplateForPageResponse)).template
  }

  async templateRevision(kind: NoteKind, revision: number): Promise<string> {
    const path = `/api/templates/${kind}/revisions/${String(revision)}`
    return (await this.call('GET', path, TemplateRevisionResponse)).content
  }

  /** The pages made from the template, from `from` onwards. */
  async templatedPages(kind: NoteKind, from: DayKey): Promise<Note[]> {
    const query = new URLSearchParams({ from })
    return (
      await this.call('GET', `/api/templates/${kind}/pages?${query.toString()}`, NotesResponse)
    ).notes
  }

  /**
   * What changed after `since`, oldest first. Without `since`, no changes, only the current cursor:
   * where to follow the feed from.
   */
  changes(since?: number): Promise<ChangesResponse> {
    const query = since === undefined ? '' : `?since=${String(since)}&notes=true`
    return this.call('GET', `/api/changes${query}`, KnownChanges)
  }

  async settings(): Promise<UserSettings> {
    return (await this.call('GET', '/api/settings', SettingsResponse)).settings
  }

  /**
   * `keepalive` lets the request finish even if the page is being closed. Rejects when there is no
   * answer within the time limit; the request may still have reached the server.
   */
  async saveSettings(
    settings: UserSettings,
    { keepalive = false }: { keepalive?: boolean } = {},
  ): Promise<UserSettings> {
    // Not AbortSignal.timeout, whose clock tests cannot move.
    const limit = new AbortController()
    const timer = setTimeout(() => {
      limit.abort()
    }, SETTINGS_LIMIT_MS)
    try {
      const { signal } = limit
      const res = await this.send('PUT', '/api/settings', settings, [], keepalive, signal)
      return (await this.parse(res, SettingsResponse)).settings
    } finally {
      clearTimeout(timer)
    }
  }

  private async call<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    return this.parse(await this.send(method, path, body), schema)
  }

  /** PUTs `body`; a 409 conflict is returned as a result rather than thrown. */
  private async saveOrConflict<S extends object, T>(
    path: string,
    body: unknown,
    saved: z.ZodType<S>,
    conflict: z.ZodType<{ current: T; chunks: MergeChunk[] }>,
    keepalive = false,
  ): Promise<({ status: 'saved' } & S) | { status: 'conflict'; current: T; chunks: MergeChunk[] }> {
    const res = await this.send('PUT', path, body, [409], keepalive)
    if (res.status === 409) {
      const { current, chunks } = conflict.parse(await this.read(res))
      return { status: 'conflict', current, chunks }
    }
    return { status: 'saved', ...(await this.parse(res, saved)) }
  }

  private async send(
    method: string,
    path: string,
    body?: unknown,
    allowed: number[] = [],
    keepalive = false,
    signal?: AbortSignal,
  ): Promise<Response> {
    const res = await this.fetchFn(path, {
      method,
      ...(signal === undefined ? {} : { signal }),
      ...(keepalive ? { keepalive } : {}),
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (!res.ok && !allowed.includes(res.status))
      throw new ApiError(res.status, await errorCode(res))
    return res
  }

  private async parse<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
    return schema.parse(await this.read(res))
  }

  private async read(res: Response): Promise<unknown> {
    const body: unknown = await res.json()
    if (this.hasEnded()) throw new Error('Signed out: not read')
    return body
  }
}

async function errorCode(res: Response): Promise<string> {
  try {
    const body = ApiErrorBody.safeParse(await res.json())
    if (body.success) return body.data.error
  } catch {
    // Not JSON (e.g. a proxy error page).
  }
  return 'http_error'
}
