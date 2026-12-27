import { ISO_WEEK, ROOT_NOTE, buildNoteTree } from '@agendina/core'
import { isolateHistory, redo, undo } from '@codemirror/commands'
import {
  ChangeSet,
  EditorState,
  type EditorSelection,
  type StateCommand,
  type Transaction,
} from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { useEffect, useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { Session } from '../auth/session.ts'
import { LinkedNotes } from '../notes/linkedNotes.ts'
import { chooseRow, linkMenu, type Linking } from './linkMenu.ts'
import { PageEditor } from './PageEditor.tsx'
import { pageDocumentOf, type PageDocument } from './pageDocument.ts'
import { linkRemovals, type WrittenLink } from './pageLinks.ts'

const HOME = '3f2a0000-0000-4000-8000-000000000001'
const TREE = buildNoteTree([{ key: HOME, title: 'Home', parentKey: ROOT_NOTE, createdAt: '' }])

const anyStep = fc.record({
  do: fc.constantFrom(
    ...(['type', 'type', 'create', 'create', 'link', 'change', 'cut'] as const),
    ...(['fail', 'make', 'undo', 'undo', 'redo', 'select', 'select'] as const),
  ),
  n: fc.nat({ max: 20 }),
})
type Step = typeof anyStep extends fc.Arbitrary<infer T> ? T : never

const LINK = /\[[^[\]]*\]\(\/note\/([\da-f-]+)\)/g
/** What was typed, each unlike any other: words, and titles, whether linked or not. */
const wordsIn = (text: string) => new Set(text.match(/\b(?:word|title|more)\d+\b/g))
const missing = (from: Set<string>, now: Set<string>) => [...from].filter((word) => !now.has(word))

/** The text and what is selected in it. */
interface Shown {
  text: string
  selection: EditorSelection
}

/** Where `command`, again and again from `state` on, leads: the state it ends in, and each stop. */
function walk(command: StateCommand, state: EditorState) {
  const stops: Shown[] = []
  const dispatch = (tr: Transaction) => {
    state = tr.state
    stops.push({ text: state.doc.toString(), selection: state.selection })
  }
  while (command({ state, dispatch }));
  return { state, stops }
}

/** All that undo, redo and undo again show, and what each began with. */
function tour(start: EditorState) {
  const legs: Shown[][] = []
  let state = start
  for (const command of [undo, redo, undo]) {
    const from = { text: state.doc.toString(), selection: state.selection }
    const { stops, state: end } = walk(command, state)
    legs.push([from, ...stops])
    state = end
  }
  return legs
}

/** A page in the editor, with the notes made for its links in the hands of the test. */
class World {
  private readonly session = new Session()
  /** The requests to make a note that wait for an answer. */
  private readonly waiting = new Map<string, (made: boolean) => void>()
  private readonly lost = new Set<string>()
  private readonly page: PageDocument
  private words = 0
  private readonly written: WrittenLink[] = []

  constructor() {
    const api = new Api((_input, init) => {
      if (init?.method !== 'POST') return Promise.reject(new TypeError('Failed to fetch'))
      const note = JSON.parse(init.body as string) as { key: string; title: string }
      return new Promise((resolve) => {
        this.waiting.set(note.key, (made) => {
          const answer = {
            ...{ kind: 'note', content: '', revision: 1, templateId: null, templateRevision: null },
            ...{ ...note, updatedAt: '2026-12-26T10:00:00.000Z' },
          }
          resolve(
            made
              ? Response.json({ note: answer })
              : Response.json({ error: 'parent_not_found' }, { status: 400 }),
          )
        })
      })
    })
    const desk = { api, session: this.session, queryClient: new QueryClient() }
    const notes = new LinkedNotes(desk)
    this.page = pageDocumentOf('day', '2026-12-26', {
      ...{ ...desk, unresolved: this.session.unresolved },
    })
    this.page.take({ note: null, template: null })
    const { page } = this
    const linking: Linking = {
      ...{ today: '2026-12-26', weekRule: ISO_WEEK, locale: 'en-US', parentKey: ROOT_NOTE },
      make: (note, typed) => {
        const link = notes.make(note, page, typed)
        this.written.push({ link, typed })
        return link
      },
      linked: ({ key }, link) => {
        notes.linked(key, page, link)
      },
      whenNotMade: (listener) => notes.whenNotMade(page, listener),
    }
    function Page() {
      const { text, merged } = useSyncExternalStore(page.subscribe, page.get)
      useEffect(() => page.open(), [])
      return (
        <PageEditor
          label="Today"
          value={text}
          mergedValue={merged}
          onChange={page.edit}
          noteTree={TREE}
          linking={linking}
        />
      )
    }
    render(
      <AppProviders
        api={api}
        now={() => new Date('2026-12-26T10:00:00')}
        locale="en-US"
        platform="mac"
        screen="desktop"
        currentPath={() => '/'}
        currentState={() => null}
        onNavigation={() => () => undefined}
      >
        <Page />
      </AppProviders>,
    )
  }

  private get view(): EditorView {
    const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Today' }))
    if (view === null) throw new Error('No editor')
    return view
  }

  get isWaiting(): boolean {
    return this.waiting.size > 0
  }

  get text(): string {
    return this.view.state.doc.toString()
  }

  /** One step to undo: `insert` in place of `from` to `to`. */
  private write(insert: string, from: number, to = from) {
    act(() => {
      this.view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        annotations: isolateHistory.of('full'),
        userEvent: 'input.type',
      })
    })
  }

  private get links() {
    return [...this.text.matchAll(LINK)]
  }

  async run({ do: what, n }: Step) {
    // Between words, but not within a link or what is typed for one.
    const places = [0, ...[...this.text.matchAll(/ (?=word|\[)/g)].map(({ index }) => index + 1)]
    const at = places[n % places.length] ?? 0
    const word = ++this.words
    if (what === 'type') this.write(`word${String(word)} `, at)
    else if (what === 'create') {
      this.write(' ', at)
      this.write(`[[title${String(word)}`, at)
      act(() => {
        const rows = this.view.state.field(linkMenu)?.rows ?? []
        chooseRow(this.view, rows.length - 2)
      })
    } else if (what === 'link') {
      this.write(' ', at)
      this.write('[[Ho', at)
      act(() => {
        chooseRow(this.view, 0)
      })
    } else if (what === 'change' || what === 'cut') {
      const link = this.links[n % this.links.length]
      if (link === undefined) return
      if (what === 'change') this.write(`more${String(word)} `, link.index + 1)
      else this.write('', link.index, link.index + link[0].length)
    } else if (what === 'select') {
      const other = places[(n * 7) % places.length] ?? 0
      act(() => {
        this.view.dispatch({ selection: { anchor: at, head: other }, userEvent: 'select' })
      })
    } else if (what === 'undo' || what === 'redo') {
      act(() => {
        ;(what === 'undo' ? undo : redo)(this.view)
      })
    } else {
      const waiting = [...this.waiting]
      const [key, answer] = waiting[n % waiting.length] ?? []
      if (key === undefined || answer === undefined) return
      this.waiting.delete(key)
      if (what === 'fail') this.lost.add(key)
      const before = tour(this.view.state)
      await act(async () => {
        answer(what === 'make')
        await new Promise((resolve) => setTimeout(resolve, 5))
      })
      if (what === 'fail') this.checkCursors(before, key)
    }
  }

  check() {
    expect(this.links.filter(([, key = '']) => this.lost.has(key))).toEqual([])
    expect(this.page.get().text).toBe(this.text)
  }

  /** Undo and redo show what they did `before`, but without note `key`, and stop nowhere twice. */
  private checkCursors(before: Shown[][], key: string) {
    const without = ({ text, selection }: Shown): Shown => {
      const changes = ChangeSet.of(linkRemovals(text, key, this.written), text.length)
      const { doc } = EditorState.create({ doc: text })
      return { text: changes.apply(doc).toString(), selection: selection.map(changes) }
    }
    const shown = (stops: Shown[]) =>
      stops.map(({ text, selection: { main } }) => [text, main.anchor, main.head])
    const expected = before.map((leg) => {
      const [first, ...stops] = leg.map(without)
      return stops.filter(({ text }, i) => text !== (i === 0 ? first : stops[i - 1])?.text)
    })
    const [now, ...after] = [this.view.state.selection.main, ...tour(this.view.state)]
    const [start] = before[0]?.map(without) ?? []
    expect([now.anchor, now.head]).toEqual([
      ...[start?.selection.main.anchor, start?.selection.main.head],
    ])
    expect(after.map(([, ...stops]) => shown(stops))).toEqual(expected.map(shown))
  }

  /** Undoes all there is, one by one, and as many times redoes: each step alone, nothing is gone. */
  checkHistory() {
    const texts = [this.text]
    const once = (command: typeof undo) => {
      let done = false
      act(() => {
        done = command(this.view)
      })
      this.check()
      return done
    }
    while (once(undo)) {
      const [before = '', now] = [texts.at(-1), this.text]
      expect(now).not.toBe(before)
      expect(missing(wordsIn(before), wordsIn(now)).length).toBeLessThanOrEqual(1)
      texts.push(now)
    }
    for (const text of texts.reverse().slice(1)) {
      expect(once(redo)).toBe(true)
      expect(this.text).toBe(text)
    }
  }

  end() {
    cleanup()
    this.session.end()
  }
}

describe('undo and redo around links to notes that are not made', () => {
  it('take one step at a time, lose nothing, and never show such a link', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(anyStep, { maxLength: 25 }), async (steps) => {
        const world = new World()
        try {
          for (const step of steps) {
            await world.run(step)
            world.check()
          }
          while (world.isWaiting) await world.run({ do: 'fail', n: 0 })
          world.checkHistory()
        } finally {
          world.end()
        }
      }),
      { numRuns: 100 },
    )
  }, 60_000)
})
