import { isolateHistory, redo, undo } from '@codemirror/commands'
import { ChangeSet, EditorSelection, EditorState, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeThroughout, pageHistory } from './pageHistory.ts'
import type { TextChange } from './textChange.ts'

const LINK = '[t](/note/k)'

const RUNS = 2000

/** Takes the links to the note out: as written they are what was typed, changed they are words. */
function removals(text: string): TextChange[] {
  return [...text.matchAll(/\[([^[\]\n]*)\]\(\/note\/k\)/g)].map(
    ({ 0: link, 1: words, index }) => ({
      ...{ from: index, to: index + link.length, insert: link === LINK ? '[[t' : (words ?? '') },
    }),
  )
}

interface Shown {
  text: string
  anchor: number
  head: number
}

const shownBy = ({ doc, selection: { main } }: EditorState): Shown => ({
  ...{ text: doc.toString(), anchor: main.anchor, head: main.head },
})

function without({ text, anchor, head }: Shown): Shown {
  const changes = ChangeSet.of(removals(text), text.length)
  const { main } = EditorSelection.single(anchor, head).map(changes)
  const doc = changes.apply(EditorState.create({ doc: text }).doc)
  return { text: doc.toString(), anchor: main.anchor, head: main.head }
}

/** What undo, then redo, then undo again show, each after the text that it began with. */
function tour(state: EditorState): Shown[][] {
  return [undo, redo, undo].map((command) => {
    const stops = [shownBy(state)]
    const dispatch = (tr: Transaction) => {
      state = tr.state
      stops.push(shownBy(state))
    }
    while (command({ state, dispatch }));
    return stops
  })
}

/** The stops after the first, which is where one begins, that show another text than before. */
const moving = <T extends Shown>(stops: T[]) =>
  stops.filter(({ text }, i) => i > 0 && text !== stops[i - 1]?.text)

/** Whether the cursor was inside a link that is replaced: that place is not in the new text. */
const isWithin = ({ text, anchor, head }: Shown) =>
  removals(text).some(({ from, to }) => [anchor, head].some((at) => from < at && at < to))

const anyAction = fc.record({
  do: fc.constantFrom(
    ...(['word', 'word', 'word', 'typo', 'typo', 'backspace', 'link', 'link', 'move'] as const),
    ...(['select', 'pause', 'undo', 'undo', 'redo', 'outside', 'outside step'] as const),
  ),
  at: fc.nat({ max: 60 }),
  size: fc.integer({ min: 1, max: 4 }),
  /** Whether it follows at once, so that CodeMirror can join it to what was before. */
  quick: fc.boolean(),
})

/** Writes as a person does: a letter at a time, wherever the cursor is, in no regular time. */
class Writer {
  readonly view = new EditorView({ doc: 'top\n\nbottom', extensions: pageHistory() })
  private time = 10_000

  shown = () => shownBy(this.view.state)

  /** Without the first bracket alone, a link would leave another one behind. */
  private whole(from: number, to: number) {
    const cut = removals(this.view.state.doc.toString()).find(
      (link) => from <= link.from && link.from < to && to < link.to,
    )
    return { from, to: cut?.to ?? to }
  }

  private put(insert: string, back = 0, userEvent = 'input.type', isolated = false) {
    const { main } = this.view.state.selection
    const from = Math.max(0, main.empty ? main.from - back : main.from)
    this.time += 50
    this.view.dispatch({
      changes: { ...this.whole(from, main.to), insert },
      selection: { anchor: from + insert.length },
      annotations: [
        Transaction.time.of(this.time),
        ...(isolated ? [isolateHistory.of('full')] : []),
      ],
      userEvent,
    })
  }

  act({ do: what, at, size, quick }: typeof anyAction extends fc.Arbitrary<infer T> ? T : never) {
    if (!quick) this.time += 1000
    const { length } = this.view.state.doc
    const place = at % (length + 1)
    if (what === 'word') for (const letter of 'ab c'.slice(0, size)) this.put(letter)
    else if (what === 'typo') {
      for (let i = 0; i < size; i++) this.put('x')
      for (let i = 0; i < size; i++) this.put('', 1, 'delete.backward')
    } else if (what === 'backspace') {
      for (let i = 0; i < size; i++) this.put('', 1, 'delete.backward')
    } else if (what === 'link') {
      for (const letter of '[[t') this.put(letter)
      this.put(LINK, 3, 'input.complete', true)
    } else if (what === 'move' || what === 'select') {
      const head = what === 'move' ? place : Math.min(length, place + size)
      this.time += 50
      this.view.dispatch({
        selection: { anchor: place, head },
        annotations: Transaction.time.of(this.time),
        userEvent: 'select',
      })
    } else if (what === 'pause') this.time += 1000
    else if (what === 'undo') undo(this.view)
    else if (what === 'redo') redo(this.view)
    else {
      // Beside links, and of the rest only words: half a link is none, but could become another.
      const text = this.view.state.doc.toString()
      const links = removals(text)
      const from = links.find((link) => link.from < place && place < link.to)?.to ?? place
      const end = Math.min(length, from + (at % 3))
      const to = /^[a-z \n]*$/.test(text.slice(from, end)) ? end : from
      this.view.dispatch({
        changes: { from, to, insert: 'o'.repeat(size) },
        annotations: [
          Transaction.time.of(this.time),
          ...(what === 'outside' ? [Transaction.addToHistory.of(false)] : []),
        ],
      })
    }
  }
}

describe('a change made in every version that undo and redo lead to', () => {
  let view: EditorView

  beforeEach(() => {
    view = new EditorView({
      doc: 'top\n\nbottom',
      extensions: pageHistory(),
      parent: document.body,
    })
  })
  afterEach(() => {
    view.destroy()
  })

  const write = (insert: string, from: number, to = from) => {
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.type',
    })
  }
  const select = (anchor: number, head = anchor) => {
    view.dispatch({ selection: { anchor, head }, userEvent: 'select' })
  }
  const takeOut = () => changeThroughout(view, removals, [])
  /** The text with "|" where the cursor is, or around what is selected. */
  const shown = () => {
    const { from, to, empty } = view.state.selection.main
    const text = view.state.doc.toString()
    return `${text.slice(0, from)}|${text.slice(from, to)}${empty ? '' : '|'}${text.slice(to)}`
  }

  // The places are those where undo and redo leave it by themselves, with `takeOut` left out.
  it('leaves the cursor of each undo and redo where it would have been', () => {
    write(' [[t', 3)
    write(LINK, 4, 7)
    select(view.state.doc.length)
    write(' two', view.state.doc.length)
    select(0)

    takeOut()

    expect(shown()).toBe('|top [[t\n\nbottom two')
    undo(view)
    expect(shown()).toBe('top [[t\n\nbottom|')
    undo(view)
    expect(shown()).toBe('|top\n\nbottom')
    redo(view)
    expect(shown()).toBe('|top [[t\n\nbottom')
    redo(view)
    expect(shown()).toBe('top [[t\n\nbottom two|')
  })

  it('knows which of two spaces was typed', () => {
    write(LINK, 0)
    const at = LINK.length
    write(' ', at)
    select(at)
    write(' ', at)

    takeOut()

    undo(view)
    redo(view)
    undo(view)
    expect(shown()).toBe('[[t| top\n\nbottom')
  })

  it('leaves what was selected so too, also for a step undone before', () => {
    write(LINK, 0)
    select(LINK.length + 5, LINK.length + 11)
    write('end', LINK.length + 5, LINK.length + 11)
    write('!', 0)
    undo(view)

    takeOut()

    expect(shown()).toBe('[[ttop\n\nend|')
    redo(view)
    expect(shown()).toBe('![[ttop\n\nend|')
    undo(view)
    undo(view)
    expect(shown()).toBe('[[ttop\n\n|bottom|')
  })

  describe('with a letter typed and taken back at once, which undo has as a step and redo has not', () => {
    const typo = (at: number) => {
      const time = Transaction.time.of(1000)
      view.dispatch({
        ...{ changes: { from: at, insert: 'x' }, selection: { anchor: at + 1 } },
        ...{ annotations: [time, isolateHistory.of('before')], userEvent: 'input.type' },
      })
      view.dispatch({
        ...{ changes: { from: at, to: at + 1 }, selection: { anchor: at } },
        ...{ annotations: [time, isolateHistory.of('after')], userEvent: 'delete.backward' },
      })
    }

    it.each([
      ['before the link', true],
      ['after the link', false],
    ])('%s', (_, isBefore) => {
      write('one ', 0)
      if (isBefore) typo(4)
      write(LINK, 4)
      if (!isBefore) typo(4 + LINK.length)
      write('two ', 0)
      write('three ', 0)
      undo(view)

      expect(takeOut()).toBe(true)

      const texts = ['two one [[ttop\n\nbottom', 'one [[ttop\n\nbottom', 'one top\n\nbottom']
      expect(view.state.doc.toString()).toBe(texts[0])
      for (const text of [...texts.slice(1), 'top\n\nbottom']) {
        expect(undo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(text)
      }
      expect(undo(view)).toBe(false)
      for (const text of [...texts.toReversed(), `three ${texts[0] ?? ''}`]) {
        expect(redo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(text)
      }
    })
  })

  describe('that cannot be made in all of them', () => {
    it.each([
      [
        'as it fails in one',
        () => {
          throw new Error('Not this one')
        },
      ],
      ['as it does not fit one', () => [{ from: 0, to: 1000, insert: '' }]],
      ['as it leaves the link in one', () => [{ from: 0, to: 0, insert: 'x' }]],
    ])('is made in the present text, and undo begins anew: %s', (_, inEarlier) => {
      write(LINK, 0)
      write(' two', LINK.length)
      write('!', 0)
      undo(view)
      const present = view.state.doc.toString()

      const isKept = changeThroughout(
        view,
        (text) => (text === present || !text.includes(LINK) ? removals(text) : inEarlier()),
        [],
      )

      expect(isKept).toBe(false)
      expect(shown()).toBe('[[t two|top\n\nbottom')
      expect([undo(view), redo(view)]).toEqual([false, false])
      write('?', 0)
      expect(undo(view)).toBe(true)
      expect(view.state.doc.toString()).toBe('[[t twotop\n\nbottom')
      expect(undo(view)).toBe(false)
    })

    it('as the steps lead to another text than the present one', () => {
      write(LINK, 0)
      let asked = 0
      const isKept = changeThroughout(
        view,
        (text) => removals(text).map((each) => (asked++ === 0 ? each : { ...each, insert: '[[u' })),
        [],
      )
      expect(isKept).toBe(false)
      expect(view.state.doc.toString()).toBe('[[ttop\n\nbottom')
      expect(undo(view)).toBe(false)
    })
  })

  it('is right whatever one writes, with steps that join, typos and changes from outside', () => {
    const count = { rewritten: 0, emptied: 0 }
    fc.assert(
      fc.property(fc.array(anyAction, { maxLength: 30 }), (actions) => {
        const writer = new Writer()
        try {
          for (const action of actions) writer.act(action)
          const before = tour(writer.view.state)
          const present = writer.shown()
          const kept = changeThroughout(writer.view, removals, [])
          if (before.flat().some(({ text }) => removals(text).length > 0)) count.rewritten += 1
          if (!kept) count.emptied += 1
          expect(writer.shown()).toEqual(without(present))
          const after = tour(writer.view.state).map(moving)
          const expected = before.map((stops) =>
            moving(stops.map((stop) => ({ ...without(stop), isLost: isWithin(stop) }))),
          )
          expect(after.map((stops) => stops.map(({ text }) => text))).toEqual(
            expected.map((stops) => stops.map(({ text }) => text)),
          )
          // CodeMirror works out the cursor of the last leg from the steps, and those at the link are
          // others now; `linkUndo.test.tsx` has it for steps beside the link.
          expected.slice(0, 2).forEach((stops, leg) => {
            stops.forEach(({ isLost, ...stop }, i) => {
              if (!isLost) expect(after[leg]?.[i]).toEqual(stop)
            })
          })
        } finally {
          writer.view.destroy()
        }
      }),
      { numRuns: RUNS },
    )
    expect(count.emptied).toBe(0)
    expect(count.rewritten).toBeGreaterThan(RUNS / 4)
  }, 200_000)
})
