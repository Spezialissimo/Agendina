import type { PageKind } from '@agendina/contract'
import { ROOT_NOTE, addDays } from '@agendina/core'
import { QueryClient } from '@tanstack/react-query'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Api, type FetchFn } from '../api/client.ts'
import { Session } from '../auth/session.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { pageDocumentOf } from './pageDocument.ts'
import { noteQuery } from './useNoteDocument.ts'

type Step = { do: (typeof STEPS)[number]; n: number; m: number }
const STEPS = [
  ...(['type', 'type', 'type', 'wait', 'wait', 'arrive', 'answer', 'answer', 'lose'] as const),
  ...(['elsewhere', 'leave', 'return', 'read', 'decide'] as const),
]
const WAITS = [100, 700, 1000, 3000, 30_000]

const anyStep = fc.record({
  do: fc.constantFrom(...STEPS),
  n: fc.nat({ max: 20 }),
  m: fc.nat({ max: 20 }),
})
const anyStart = fc.record({
  kind: fc.constantFrom<PageKind>('day', 'week', 'note'),
  /** The page before, or, where nobody wrote it, its template. */
  lines: fc.array(fc.constantFrom('new', 'new', 'new', '', '- '), { maxLength: 5 }),
  isWritten: fc.boolean(),
})
type Start = typeof anyStart extends fc.Arbitrary<infer T> ? T : never

/** A request of this device: nothing happens to it by itself. */
interface Request {
  arrive: () => Promise<void>
  answer: () => Promise<void>
  lose: () => void
}

/**
 * The text of one page and its saver against the real server, with the network, the other device
 * and the time in the hands of the test. Every line written is unlike any other.
 */
class World {
  private readonly requests: Request[] = []
  private readonly queries = new QueryClient()
  private readonly session = new Session()
  private readonly written = new Set<string>()
  private readonly deleted = new Set<string>()
  private readonly template: { content: string; revision: number } | null
  private readonly device: Api
  readonly document: ReturnType<typeof pageDocumentOf>
  private close: (() => void) | undefined
  private lines = 0
  /** How often a decision was asked for. */
  asked = 0
  /** The text as this device left it. */
  typed: string

  static async start(server: TestServer, { kind, lines, isWritten }: Start, nth: number) {
    const key =
      kind === 'note'
        ? `3f2a0000-0000-4000-8000-${String(nth).padStart(12, '0')}`
        : addDays('2026-10-26', nth * 7)
    const other = new Api(server.fetch)
    if (kind === 'note') await other.createNote({ key, title: 'Plan', parentKey: ROOT_NOTE })
    return new World(server.fetch, other, kind, key, lines, isWritten).begin()
  }

  private constructor(
    real: FetchFn,
    private readonly other: Api,
    private readonly kind: PageKind,
    private readonly key: string,
    lines: readonly string[],
    private readonly isWritten: boolean,
  ) {
    this.typed = lines.map((line) => (line === 'new' ? this.newLine() : line)).join('\n')
    this.template = kind === 'note' || isWritten ? null : { content: this.typed, revision: 1 }
    this.device = new Api((input, init) => this.hold(() => real(input, init)))
    this.document = pageDocumentOf(kind, key, {
      api: this.device,
      queryClient: this.queries,
      session: this.session,
      unresolved: this.session.unresolved,
    })
  }

  private async begin() {
    if (this.isWritten || this.kind === 'note') {
      await this.other.saveNote(this.kind, this.key, this.typed, this.kind === 'note' ? 1 : 0)
    }
    this.open()
    this.read()
    await this.answerAll()
    return this
  }

  private hold(send: () => Promise<Response>): Promise<Response> {
    return new Promise((resolve, reject) => {
      let arrived: Promise<Response> | undefined
      const over = () => {
        this.requests.splice(this.requests.indexOf(request), 1)
      }
      const request: Request = {
        arrive: async () => {
          await (arrived ??= send())
        },
        answer: async () => {
          over()
          resolve(await (arrived ??= send()))
        },
        lose: () => {
          over()
          reject(new TypeError('Failed to fetch'))
        },
      }
      this.requests.push(request)
    })
  }

  private newLine(): string {
    const line = `line ${String(++this.lines)}`
    this.written.add(line)
    return line
  }

  /** `text` with a line added, changed or taken out, as its writer sees it. */
  private change(text: string, { n, m }: Step): string {
    const lines = text === '' ? [] : text.split('\n')
    const at = n % (lines.length + 1)
    const isThere = at < lines.length
    const what = m % 7
    if (isThere && what > 2) this.deleted.add(lines[at] ?? '')
    if (isThere && what > 4) lines.splice(at, 1)
    else if (isThere && what > 2) lines.splice(at, 1, this.newLine())
    else lines.splice(at, 0, what === 2 ? '' : this.newLine())
    return lines.join('\n')
  }

  private open() {
    if (this.close !== undefined) return
    this.close = this.document.open()
    this.take()
    this.renew()
  }

  private get query() {
    return noteQuery(this.device, this.kind, this.key)
  }

  /** What an editor gives the document of what is cached. */
  private take() {
    if (this.close === undefined) return
    const note = this.queries.getQueryData<Parameters<typeof this.document.renew>[0]>(
      this.query.queryKey,
    )
    this.document.take({ note, template: this.template })
  }

  private renew() {
    if (this.close === undefined || !this.document.get().waits) return
    this.document.renew(this.queries.getQueryData(this.query.queryKey))
  }

  private read() {
    const { queryKey, queryFn } = this.query
    void this.queries.query({ queryKey, queryFn, retry: false }).then(
      () => {
        this.take()
      },
      () => undefined,
    )
  }

  private canType(): boolean {
    const { status, conflict } = this.document.get()
    return this.close !== undefined && status !== 'loading' && conflict === undefined
  }

  /** Keeps every line of both. */
  private decide() {
    this.renew()
    const { conflict } = this.document.get()
    if (this.close === undefined || conflict === undefined) return
    this.asked += 1
    const lines = conflict.chunks.flatMap((chunk) =>
      chunk.type === 'ok' ? chunk.lines : [...chunk.mine, ...chunk.theirs],
    )
    this.document.resolve(lines.join('\n'))
  }

  async step(step: Step): Promise<void> {
    const request = this.requests[step.n % Math.max(this.requests.length, 1)]
    switch (step.do) {
      case 'type':
        if (!this.canType()) return
        this.typed = this.change(this.document.get().text, step)
        this.document.edit(this.typed)
        // An editor takes in what is merged even over newer typing, so this must not be.
        expect(this.document.get().merged).toBeUndefined()
        break
      case 'wait':
        await vi.advanceTimersByTimeAsync(WAITS[step.n % WAITS.length] ?? 0)
        break
      case 'arrive':
        await request?.arrive()
        break
      case 'answer':
        await request?.answer()
        break
      case 'lose':
        request?.lose()
        break
      case 'elsewhere': {
        const note = await this.other.getNote(this.kind, this.key)
        const text = this.change(note?.content ?? this.template?.content ?? '', step)
        const { template } = this
        await this.other.saveNote(this.kind, this.key, text, note?.revision ?? 0, {
          ...(note === null && template !== null && { templateRevision: template.revision }),
        })
        break
      }
      case 'leave':
        this.close?.()
        this.close = undefined
        break
      case 'return':
        this.open()
        break
      case 'read':
        this.read()
        break
      case 'decide':
        this.decide()
        break
    }
    await this.rest()
  }

  /** Lets go on what waits for nothing but its turn. */
  private async rest() {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve))
  }

  private async answerAll() {
    while (this.requests.length > 0) {
      await this.requests[0]?.answer()
      await this.rest()
    }
  }

  /** All arrives and is answered from here on, until nothing is left to be saved or decided. */
  async end(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      this.open()
      await this.answerAll()
      this.decide()
      await vi.advanceTimersByTimeAsync(30_000)
      await this.answerAll()
      if (!this.document.unsaved() && this.document.get().conflict === undefined) break
    }
    expect(this.document.unsaved()).toBe(false)
    this.read()
    await this.answerAll()
  }

  stored = async () => (await this.other.getNote(this.kind, this.key))?.content

  /** The lines that somebody wrote, nobody took out, and `text` does not have. */
  missingIn(text: string): string[] {
    const there = new Set(text.split('\n'))
    return [...this.written].filter((line) => !this.deleted.has(line) && !there.has(line))
  }

  over() {
    this.document.forget()
    this.queries.clear()
  }
}

/**
 * Rarely hit by chance: a save of a page that still showed its template arrives unanswered, and the
 * server merges the next one into it from an empty text, as it had none.
 */
const ON_A_TEMPLATE: [Start, Step[]] = [
  { kind: 'day', lines: ['', 'new', 'new'], isWritten: false },
  [
    { do: 'type', n: 5, m: 19 },
    { do: 'wait', n: 1, m: 0 },
    { do: 'type', n: 0, m: 19 },
    { do: 'arrive', n: 0, m: 0 },
    { do: 'lose', n: 0, m: 0 },
  ],
]

describe('the text of a page, in any order of typing, saves, answers and leaving', () => {
  let server: TestServer
  let worlds = 0

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    server = await startTestServer()
    await server.signup()
    // The server only checks that there is one: the text of it differs from page to page here.
    for (const kind of ['day', 'week'] as const) {
      await new Api(server.fetch).saveTemplate(kind, 'template', 0, '2026-10-26')
    }
  })
  afterAll(async () => {
    vi.useRealTimers()
    await server.close()
  })

  const run = async (start: Start, steps: readonly Step[], check: (world: World) => void) => {
    const world = await World.start(server, start, ++worlds)
    try {
      for (const step of steps) {
        await world.step(step)
        check(world)
      }
      await world.end()
      // Where nobody wrote, what shows is all there is.
      return { world, text: (await world.stored()) ?? world.document.get().text }
    } finally {
      world.over()
    }
  }

  it('loses no line that somebody wrote and nobody took out', { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        anyStart,
        fc.array(anyStep, { maxLength: 30, size: 'max' }),
        async (start, steps) => {
          const { world, text } = await run(start, steps, () => undefined)
          expect(world.missingIn(text)).toEqual([])
        },
      ),
      { numRuns: 400 },
    )
  })

  it(
    'is what was typed, without a question, if nobody else writes',
    { timeout: 120_000 },
    async () => {
      const alone = anyStep.filter((step) => step.do !== 'elsewhere')
      await fc.assert(
        fc.asyncProperty(
          anyStart,
          fc.array(alone, { maxLength: 30, size: 'max' }),
          async (start, steps) => {
            const { world, text } = await run(start, steps, ({ document, typed }) => {
              const { status, text, conflict } = document.get()
              expect(conflict).toBeUndefined()
              if (status !== 'loading') expect(text).toBe(typed)
            })
            expect(world.asked).toBe(0)
            expect(text).toBe(world.typed)
          },
        ),
        { numRuns: 400, examples: [ON_A_TEMPLATE] },
      )
    },
  )

  it('is nowhere any more once its account is gone, also what was sent without an answer', async () => {
    const world = await World.start(
      server,
      { kind: 'day', lines: ['new'], isWritten: true },
      ++worlds,
    )
    const texts = () =>
      JSON.stringify(
        Object.values(world.document).filter((v) => typeof v === 'string' || Array.isArray(v)),
      )
    for (const step of ['type', 'wait', 'lose'] as const) await world.step({ do: step, n: 1, m: 0 })
    expect(texts()).toContain('line 2')

    world.over()

    expect(texts()).not.toContain('line')
    expect(world.document.get().text).toBe('')
  })
})
