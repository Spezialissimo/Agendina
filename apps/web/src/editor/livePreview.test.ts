import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorSelection, EditorState } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { headingBlanks, listMarks, livePreview, type PreviewItem } from './livePreview.ts'

/** A state for `doc` with the cursor at the `‸` marker (removed), or at the very end. */
function state(docWithCursor: string, extraCursors: number[] = []): EditorState {
  const at = docWithCursor.indexOf('‸')
  const doc = at === -1 ? docWithCursor : docWithCursor.slice(0, at) + docWithCursor.slice(at + 1)
  const cursor = at === -1 ? doc.length : at
  return EditorState.create({
    doc,
    selection: EditorSelection.create(
      [cursor, ...extraCursors].map((p) => EditorSelection.cursor(p)),
    ),
    extensions: [
      EditorState.allowMultipleSelections.of(true),
      markdown({ base: markdownLanguage }),
    ],
  })
}

/** What the reader sees on a line: the text with hidden ranges removed and replacements shown. */
/** What the reader sees: hidden ranges removed, widgets shown as symbols (▦ for a table grid). */
function rendered(s: EditorState, items: PreviewItem[]): string {
  const symbol = (item: PreviewItem): string | undefined => {
    switch (item.kind) {
      case 'hide':
        return ''
      case 'bullet':
        return '•'
      case 'rule':
        return '———'
      case 'checkbox':
        return item.checked ? '☑' : '☐'
      case 'table':
        return '▦'
      default:
        return undefined
    }
  }
  let text = s.doc.toString()
  const edits = items
    .filter((i) => symbol(i) !== undefined && 'to' in i)
    .sort((a, b) => b.from - a.from)
  for (const item of edits) {
    if ('to' in item) text = text.slice(0, item.from) + (symbol(item) ?? '') + text.slice(item.to)
  }
  return text
}

const marks = (items: PreviewItem[], s: EditorState) =>
  items
    .filter((i) => i.kind === 'mark')
    .map((i) => `${i.className}:${s.doc.sliceString(i.from, i.to)}`)

const lineClasses = (items: PreviewItem[], s: EditorState) =>
  items
    .filter((i) => i.kind === 'line')
    .map((i) => `${String(s.doc.lineAt(i.from).number)}:${i.className}`)

describe('livePreview', () => {
  it('renders headings away from the cursor', () => {
    const s = state('## Objectives\n# Week 44\nnotes‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('Objectives\nWeek 44\nnotes')
    expect(lineClasses(items, s)).toEqual(['1:cm-h2', '2:cm-h1'])
  })

  it('keeps the syntax of the line being edited, but still styles it', () => {
    const s = state('## Objec‸tives\n# Week 44')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('## Objectives\nWeek 44')
    expect(lineClasses(items, s)).toEqual(['1:cm-h2', '2:cm-h1'])
  })

  it('renders every line when the editor is not focused', () => {
    const s = state('## Objec‸tives\n# Week 44')

    expect(rendered(s, livePreview(s, { focused: false }))).toBe('Objectives\nWeek 44')
  })

  it('renders bold, italic, strikethrough and inline code', () => {
    const s = state('**done** and _soon_ and ~~never~~ and `npm`\n‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('done and soon and never and npm\n')
    expect(marks(items, s)).toEqual([
      'cm-strong:**done**',
      'cm-em:_soon_',
      'cm-strike:~~never~~',
      'cm-code:`npm`',
    ])
  })

  it('shows only the text of links', () => {
    const s = state('See [the plan](https://example.com/plan) today\n‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('See the plan today\n')
    expect(marks(items, s)).toEqual(['cm-link:the plan'])
  })

  it('renders formatting inside link text', () => {
    const s = state('[**Ship** it](https://x.y)\n‸')

    expect(rendered(s, livePreview(s))).toBe('Ship it\n')
  })

  it('turns bullets into dots, but leaves numbers alone', () => {
    const s = state('- milk\n* eggs\n1. first\n‸')

    expect(rendered(s, livePreview(s))).toBe('• milk\n• eggs\n1. first\n')
  })

  it('turns to-dos into checkboxes and strikes done ones through', () => {
    const s = state('- [ ] call dentist\n- [x] buy milk\n‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('☐ call dentist\n☑ buy milk\n')
    expect(lineClasses(items, s)).toEqual(['2:cm-task-done'])
  })

  it('keeps a to-do’s list mark hidden while the cursor is elsewhere on its line', () => {
    const s = state('- [ ] call ‸dentist')

    expect(rendered(s, livePreview(s))).toBe('☐ call dentist')
  })

  it('keeps a to-do’s list mark hidden with the cursor right after the checkbox', () => {
    const s = state('- [ ]‸ call dentist')

    expect(rendered(s, livePreview(s))).toBe('☐ call dentist')
  })

  it('reveals a to-do’s list mark when the cursor is at the start of the line or inside the mark', () => {
    for (const doc of ['‸- [ ] call dentist', '-‸ [ ] call dentist', '- ‸[ ] call dentist']) {
      const s = state(doc)

      expect(rendered(s, livePreview(s))).toBe('- ☐ call dentist')
    }
  })

  it('reveals the list mark of an indented to-do when the cursor touches it', () => {
    const s = state('- parent\n  ‸- [ ] child')

    expect(rendered(s, livePreview(s))).toBe('• parent\n  - ☐ child')
  })

  it('keeps the number of an ordered to-do visible on its cursor line only', () => {
    const on = state('1. [ ] call ‸dentist\n2) [ ] other')
    const off = state('1. [ ] call dentist\n2) [ ] ‸other')

    expect(rendered(on, livePreview(on))).toBe('1. ☐ call dentist\n☐ other')
    expect(rendered(off, livePreview(off))).toBe('☐ call dentist\n2) ☐ other')
  })

  it('hides the list mark of a quoted to-do but keeps the quote mark raw on the cursor line', () => {
    const away = state('> - [ ] call ‸dentist')
    const start = state('> ‸- [ ] call dentist')

    expect(rendered(away, livePreview(away))).toBe('> ☐ call dentist')
    expect(rendered(start, livePreview(start))).toBe('> - ☐ call dentist')
  })

  it('reveals a to-do’s list mark when a selection covers it', () => {
    const s = state('- [ ] call dentist').update({ selection: EditorSelection.range(0, 8) }).state

    expect(rendered(s, livePreview(s))).toBe('- ☐ call dentist')
  })

  it('hides a to-do’s list mark in an unfocused editor', () => {
    const s = state('‸- [ ] call dentist')

    expect(rendered(s, livePreview(s, { focused: false }))).toBe('☐ call dentist')
  })

  it('still keeps a plain bullet raw while the cursor is on its line', () => {
    const s = state('- call ‸dentist')

    expect(rendered(s, livePreview(s))).toBe('- call dentist')
  })

  it('shows the brackets when the cursor is inside them', () => {
    const s = state('- [‸ ] call dentist')

    expect(rendered(s, livePreview(s))).toBe('- [ ] call dentist')
  })

  it('renders a table as a grid when the cursor is elsewhere', () => {
    const s = state('intro\n\n| Exercise | Mo |\n|---|---|\n| **Squat** | [x] |\n\nout‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('intro\n\n▦\n\nout')
    expect(items.filter((i) => i.kind === 'checkbox')).toEqual([])
  })

  it('shows a table as aligned text with checkboxes while the cursor is in it', () => {
    const s = state('| Exercise | Mo |\n|---|---|\n| **Squat**‸ | [x] |')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('| Exercise | Mo |\n|---|---|\n| **Squat** | ☑ |')
    expect(lineClasses(items, s)).toEqual(['1:cm-table-line', '2:cm-table-line', '3:cm-table-line'])
  })

  it('renders every table as a grid in an unfocused editor', () => {
    const s = state('| a |\n|---|\n| [‸ ] |')

    expect(rendered(s, livePreview(s, { focused: false }))).toBe('▦')
  })

  it('renders quotes and horizontal rules', () => {
    const s = state('> stay curious\n\n---\n‸')

    const items = livePreview(s)

    expect(rendered(s, items)).toBe('stay curious\n\n———\n')
    expect(lineClasses(items, s)).toEqual(['1:cm-quote'])
  })

  it('keeps every line with a cursor raw', () => {
    const doc = '# One\n# Two\n# Three'
    const s = state(`# One‸\n# Two\n# Three`, [doc.indexOf('Three')])

    expect(rendered(s, livePreview(s))).toBe('# One\nTwo\n# Three')
  })

  it('never hides overlapping ranges or anything on a line with a cursor', () => {
    const line = fc.constantFrom(
      '# Title',
      '## Sub',
      '**bold** text',
      '_it_ and `code`',
      '[link](http://x.y)',
      '- item',
      '> quote',
      '---',
      '- [ ] task',
      '  - [x] done',
      '1. [ ] task',
      '> - [ ] task',
      'plain words',
      '',
    )
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 8 }), fc.nat(), (lines, seed) => {
        const doc = lines.join('\n')
        const s = state(doc, [])
        const cursor = seed % (doc.length + 1)
        const withCursor = s.update({ selection: EditorSelection.cursor(cursor) }).state
        const hidden = livePreview(withCursor)
          .filter((i) => i.kind !== 'line' && i.kind !== 'mark' && i.kind !== 'checkbox')
          .sort((a, b) => a.from - b.from)
        const cursorLine = withCursor.doc.lineAt(cursor)
        hidden.forEach((item, index) => {
          expect(item.from).toBeLessThan(item.to)
          if (index > 0) expect(item.from).toBeGreaterThanOrEqual(hidden[index - 1]?.to ?? 0)
          // A bullet to-do's list mark (and one space) is the one syntax that stays hidden on the
          // cursor line, while the cursor is past the checkbox's closing bracket.
          const task = /^((?:\s*>)?\s*)([-*+]) \[[ xX]\]/.exec(cursorLine.text)
          const markFrom = cursorLine.from + (task?.[1]?.length ?? 0)
          const todoMark =
            task !== null &&
            item.from === markFrom &&
            item.to <= markFrom + (task[2]?.length ?? 0) + 1 &&
            cursor >= cursorLine.from + task[0].length
          expect(todoMark || item.to <= cursorLine.from || item.from > cursorLine.to).toBe(true)
        })
      }),
      { numRuns: 500 },
    )
  })
})

describe('blank lines around headings', () => {
  /** The numbers of the lines that give up their height, and of those shown for the cursor. */
  const blanks = (doc: string, focused = true) => {
    const s = state(doc)
    return headingBlanks(s, { focused }).map(
      (blank) => `${String(s.doc.lineAt(blank.from).number)}${blank.open ? ' open' : ''}`,
    )
  }

  it('are the one right after a heading and the one right before it', () => {
    expect(blanks('## A\n\ntext\n\n## B\n\nmore‸')).toEqual(['2', '4', '6'])
    expect(blanks('## A\n\n## B\n\ntext‸')).toEqual(['2', '4'])
  })

  it('are only one of several, so that added space stays', () => {
    expect(blanks('## A\n\n\ntext\n\n\n## B‸')).toEqual(['2', '6'])
  })

  it('are not the last line, which is where one writes', () => {
    expect(blanks('## A\n‸')).toEqual([])
    expect(blanks('## A\n\n‸')).toEqual(['2'])
  })

  it('are not the first line, with nothing above the heading', () => {
    expect(blanks('\n## A‸')).toEqual([])
  })

  it('are open while the cursor is on them in a focused editor', () => {
    expect(blanks('## A\n‸\ntext')).toEqual(['2 open'])
    expect(blanks('## A\n‸\ntext', false)).toEqual(['2'])
  })

  it('never change the text', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('', '## H', 'x', '  ', '> q', '```')), (lines) => {
        const s = state(lines.join('\n'))
        for (const blank of headingBlanks(s)) {
          expect(s.doc.lineAt(blank.from).from).toBe(blank.from)
          expect(s.doc.lineAt(blank.from).text.trim()).toBe('')
        }
      }),
    )
  })
})

describe('list marks', () => {
  const marked = (doc: string) => {
    const s = state(doc)
    return listMarks(s).map((m) => {
      const text = JSON.stringify(s.doc.sliceString(m.from, m.to))
      return m.kind === 'indent' ? `indent ${String(m.depth)} ${text}` : `done ${text}`
    })
  }

  it('gives the spaces of nested to-dos and bullets their depth, cursor or not', () => {
    expect(marked('- [ ] a\n  - [ ] b\n    - c‸')).toEqual(['indent 1 "  "', 'indent 2 "    "'])
    expect(marked('- [ ] a\n‸  - [ ] b')).toEqual(['indent 1 "  "'])
  })

  it('leaves alone numbered lists, tabs and lists in quotes', () => {
    expect(marked('1. a\n   1. b‸')).toEqual([])
    expect(marked('- a\n\t- b‸')).toEqual([])
    expect(marked('> - a\n>   - b‸')).toEqual([])
  })

  it('covers a finished task from its first letter', () => {
    expect(marked('- [x]  Gym **today**\n- [ ] not yet\n- [x] ‸')).toEqual(['done "Gym **today**"'])
  })
})
