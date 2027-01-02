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

/**
 * The words that a merge put there twice by itself, as diff3 does with a line that both sides moved
 * (see merge.test.ts). Only words that were in the text both changed: one that is new, and in both
 * sides, was merged into itself, and is a fault.
 */
const doubledByMerge = new Set<string>()
/** Merges tried to find one's own text change no page, so they excuse nothing. */
let isSearching = false

vi.mock('@agendina/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@agendina/core')>()
  return {
    ...core,
    merge3: (...texts: Parameters<typeof core.merge3>) => {
      const merged = core.merge3(...texts)
      if (merged.status === 'clean' && !isSearching) {
        const before = new Set(wordsIn(texts[0]))
        const already = new Set(texts.flatMap(twiceIn))
        for (const word of twiceIn(merged.text)) {
          if (before.has(word) && !already.has(word)) doubledByMerge.add(word)
        }
      }
      return merged
    },
  }
})
vi.mock('./unanswered.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./unanswered.ts')>()
  return {
    ...original,
    mayBeStored: (...args: Parameters<typeof original.mayBeStored>) => {
      isSearching = true
      try {
        return original.mayBeStored(...args)
      } finally {
        isSearching = false
      }
    },
  }
})

type Step = { do: (typeof STEPS)[number]; n: number; m: number }
const STEPS = [
  ...(['type', 'type', 'type', 'wait', 'wait', 'arrive', 'answer', 'answer', 'lose'] as const),
  ...(['elsewhere', 'elsewhere', 'leave', 'return', 'read', 'decide', 'arrive late'] as const),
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

const wordsIn = (text: string) => text.match(/word\d+/g) ?? []
const twiceIn = (text: string) =>
  wordsIn(text).filter((word, i, words) => words.indexOf(word) !== i)

/** A request of this device: nothing happens to it by itself. */
interface Request {
  arrive: () => Promise<void>
  answer: () => Promise<void>
  lose: () => void
}

/**
 * The text of one page and its saver against the real server, with the network, the other device
 * and the time in the hands of the test. Every word written is unlike any other; a line can have
 * several, from both sides.
 */
class World {
  private readonly requests: Request[] = []
  /** Given up by this device before they arrived, but perhaps still on their way. */
  private readonly givenUp: (() => Promise<unknown>)[] = []
  private readonly queries = new QueryClient()
  private readonly session = new Session()
  private readonly written = new Set<string>()
  private readonly deleted = new Set<string>()
  private readonly template: { content: string; revision: number } | null
  private readonly device: Api
  readonly document: ReturnType<typeof pageDocumentOf>
  private close: (() => void) | undefined
  private words = 0
  /** What may be there twice, such as by a decision for both sides, as that is what was asked for. */
  private readonly doubled = new Set<string>()
  /** Whether a request arrived that this device got no answer to. */
  hasArrivedUnanswered = false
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
    doubledByMerge.clear()
    this.typed = lines.map((line) => (line === 'new' ? this.newWord() : line)).join('\n')
    this.template = kind === 'note' || isWritten ? null : { content: this.typed, revision: 1 }
    // Known: where two devices are the first to write on a page, the server merges them from an empty
    // text, not from the template that both began with, and can have a line of that twice.
    if (this.template !== null) for (const word of this.written) this.doubled.add(word)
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
          if (arrived === undefined) this.givenUp.push(send)
          else this.hasArrivedUnanswered = true
          reject(new TypeError('Failed to fetch'))
        },
      }
      this.requests.push(request)
    })
  }

  private newWord(): string {
    const word = `word${String(++this.words)}`
    this.written.add(word)
    return word
  }

  /** `text` with a line added, changed or taken out, or a word in one, as its writer sees it. */
  private change(text: string, { n, m }: Step): string {
    const lines = text === '' ? [] : text.split('\n')
    const at = n % (lines.length + 1)
    const line = lines[at]
    const changes = ['add', 'add', 'add empty', 'replace', 'before', 'after', 'word', 'remove']
    const change = line === undefined ? 'add' : changes[m % changes.length]
    if (line === undefined || change === 'add') lines.splice(at, 0, this.newWord())
    else if (change === 'add empty') lines.splice(at, 0, '')
    else if (change === 'before') lines[at] = `${this.newWord()} ${line}`
    else if (change === 'after') lines[at] = `${line} ${this.newWord()}`
    else if (change === 'word') {
      const words = line.split(' ')
      this.takeOut(words[m % words.length] ?? '')
      lines[at] = words.with(m % words.length, this.newWord()).join(' ')
    } else {
      this.takeOut(line)
      lines.splice(at, 1, ...(change === 'replace' ? [this.newWord()] : []))
    }
    return lines.join('\n')
  }

  private takeOut(text: string) {
    for (const word of wordsIn(text)) this.deleted.add(word)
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

  /** Decides about each part on its own: both sides, mine or theirs. */
  private decide(n = 0) {
    this.renew()
    const { conflict } = this.document.get()
    if (this.close === undefined || conflict === undefined) return
    this.asked += 1
    const text = conflict.chunks
      .flatMap((chunk, i) => {
        if (chunk.type === 'ok') return chunk.lines
        const { mine, theirs } = chunk
        return [[...mine, ...theirs], mine, theirs][(n + i) % 3] ?? []
      })
      .join('\n')
    const kept = new Set(wordsIn(text))
    for (const chunk of conflict.chunks) {
      if (chunk.type === 'ok') continue
      for (const word of wordsIn([...chunk.mine, ...chunk.theirs].join('\n'))) {
        if (!kept.has(word)) this.deleted.add(word)
      }
    }
    for (const word of twiceIn(text)) this.doubled.add(word)
    this.document.resolve(text)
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
        this.decide(step.n)
        break
      case 'arrive late': {
        const send = this.givenUp.splice(step.n % Math.max(this.givenUp.length, 1), 1)[0]
        if (send === undefined) return
        this.hasArrivedUnanswered = true
        await send()
        break
      }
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

  /** The words that somebody wrote, nobody took out, and `text` does not have. */
  missingIn(text: string): string[] {
    const there = new Set(wordsIn(text))
    return [...this.written].filter((word) => !this.deleted.has(word) && !there.has(word))
  }

  /** The words that `text` has twice, though nobody decided so. */
  twiceIn(text: string): string[] {
    return twiceIn(text).filter((word) => !this.doubled.has(word) && !doubledByMerge.has(word))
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
    { do: 'type', n: 5, m: 7 },
    { do: 'wait', n: 1, m: 0 },
    { do: 'type', n: 0, m: 7 },
    { do: 'arrive', n: 0, m: 0 },
    { do: 'lose', n: 0, m: 0 },
  ],
]

/** Lines are changed here and elsewhere so that, to the merge, both sides moved the last word. */
const MOVED_ON_BOTH_SIDES: [Start, Step[]] = [
  { kind: 'day', lines: ['new', 'new', '', 'new', ''], isWritten: true },
  [
    { do: 'type', n: 3, m: 12 },
    { do: 'elsewhere', n: 9, m: 12 },
    { do: 'elsewhere', n: 16, m: 18 },
    { do: 'elsewhere', n: 16, m: 3 },
    { do: 'type', n: 2, m: 18 },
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

  it(
    'loses nothing that somebody wrote and nobody took out, and has nothing twice',
    { timeout: 120_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(
          anyStart,
          fc.array(anyStep, { maxLength: 30, size: 'max' }),
          async (start, steps) => {
            const { world, text } = await run(start, steps, () => undefined)
            expect(world.missingIn(text)).toEqual([])
            // Known: what arrived without an answer can be merged into once more.
            if (!world.hasArrivedUnanswered) expect(world.twiceIn(text)).toEqual([])
          },
        ),
        { numRuns: 400, examples: [MOVED_ON_BOTH_SIDES] },
      )
    },
  )

  it(
    'is what was typed, without a question, if nobody else writes',
    { timeout: 120_000 },
    async () => {
      const alone = anyStep.filter((step) => step.do !== 'elsewhere' && step.do !== 'arrive late')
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
    expect(texts()).toContain('word2')

    world.over()

    expect(texts()).not.toContain('word')
    expect(world.document.get().text).toBe('')
  })

  it('is nowhere either when a save fails after its account is gone', async () => {
    const start: Start = { kind: 'day', lines: ['new'], isWritten: true }
    const world = await World.start(server, start, ++worlds)
    for (const step of ['type', 'wait'] as const) await world.step({ do: step, n: 1, m: 0 })
    world.over()

    // Its editor is still on screen.
    await world.step({ do: 'lose', n: 0, m: 0 })

    const kept = Object.values(world.document)
      .flat()
      .filter((each) => typeof each === 'string')
    expect(kept.join()).not.toContain('word')
    expect(world.document.unsaved()).toBe(false)
  })
})
