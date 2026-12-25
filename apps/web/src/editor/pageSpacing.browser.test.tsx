import { EditorSelection } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { PageEditor } from './PageEditor.tsx'
import '../styles.css'

const DOC = 'intro\n\n## Journal\n\nCold and clear.\nlast'

function Harness({ initial = DOC }: { initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <section className="page" data-text-size="medium">
      <PageEditor label="Day" value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </section>
  )
}

async function editor(initial?: string) {
  await render(<Harness {...(initial === undefined ? {} : { initial })} />)
  const element = page.getByRole('textbox', { name: 'Day' }).element() as HTMLElement
  const view = EditorView.findFromDOM(element)
  if (view === null) throw new Error('no editor')
  await document.fonts.ready
  return view
}

const line = (text: string) => {
  const found = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent === text)
  if (found === undefined) throw new Error(`no line ${text}`)
  return found
}
/** The space between the text of the line above `lower` and the text of `lower`. */
const between = (upper: string, lower: string) => {
  const text = (l: Element) => {
    const style = getComputedStyle(l)
    const rect = l.getBoundingClientRect()
    return {
      top: rect.top + Number.parseFloat(style.paddingTop),
      bottom: rect.bottom - Number.parseFloat(style.paddingBottom),
    }
  }
  return text(line(lower)).top - text(line(upper)).bottom
}
const cursorLine = (view: EditorView) =>
  view.state.doc.lineAt(view.state.selection.main.head).number
const blankLines = () => [...document.querySelectorAll<HTMLElement>('.cm-line.cm-blank')]

describe('the writing', () => {
  it('has 22px above a heading and 4px below it, blank lines not adding to that', async () => {
    await editor()

    expect(between('intro', 'Journal')).toBeCloseTo(22, 0)
    expect(between('Journal', 'Cold and clear.')).toBeCloseTo(4, 0)
  })

  it('has the same spacing without blank lines', async () => {
    await editor('intro\n## Journal\nCold and clear.')

    expect(between('intro', 'Journal')).toBeCloseTo(22, 0)
    expect(between('Journal', 'Cold and clear.')).toBeCloseTo(4, 0)
  })

  it('shows a blank line under a heading while the cursor is on it, moving only what is below', async () => {
    const view = await editor()
    const heading = line('## Journal'.slice(3)).getBoundingClientRect().top
    const below = line('Cold and clear.').getBoundingClientRect().top

    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(4).from) })

    const blank = blankLines()[1]
    await expect.poll(() => blank?.getBoundingClientRect().height).toBeCloseTo(27, 0)
    expect(line('Journal').getBoundingClientRect().top).toBeCloseTo(heading, 0)
    expect(line('Cold and clear.').getBoundingClientRect().top - below).toBeCloseTo(23, 0)
    await userEvent.keyboard('x')
    await expect.poll(() => view.state.doc.line(4).text).toBe('x')
  })

  it('is stepped onto with the arrow keys, down and up', async () => {
    const view = await editor()
    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(0) })

    for (const expected of [2, 3, 4, 5]) {
      await userEvent.keyboard('{ArrowDown}')
      expect(cursorLine(view)).toBe(expected)
    }
    for (const expected of [4, 3, 2, 1]) {
      await userEvent.keyboard('{ArrowUp}')
      expect(cursorLine(view)).toBe(expected)
    }
  })

  it('is selected across with shift and the arrows', async () => {
    const view = await editor()
    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(5).from) })

    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}')

    expect(cursorLine(view)).toBe(4)
    expect(view.state.selection.main.anchor).toBe(view.state.doc.line(5).from)
  })

  it('puts the cursor where one clicks below it', async () => {
    const view = await editor()

    await userEvent.click(line('last'))

    expect(cursorLine(view)).toBe(6)
  })
})

/** A table between two headings, with a blank line on each side of it. */
const TABLE = '## Training\n\n| Squat | Mo |\n| --- | --- |\n| Row | [ ] |\n\n## Notes\nend'

/** The lines the cursor visits, pressing `key` until it is on `last`. */
async function walk(view: EditorView, press: () => Promise<void> | void, last: number) {
  const visited = [cursorLine(view)]
  for (let i = 0; i < 12 && cursorLine(view) !== last; i++) {
    await press()
    visited.push(cursorLine(view))
  }
  return visited
}

describe('arrows around a table', () => {
  const key = (keys: string) => () => userEvent.keyboard(keys)

  it.each([
    ['down', '{ArrowDown}', 1, 7],
    ['up', '{ArrowUp}', 7, 1],
    ['down with shift', '{Shift>}{ArrowDown}{/Shift}', 1, 7],
    ['up with shift', '{Shift>}{ArrowUp}{/Shift}', 7, 1],
  ])('stops on the blank lines on both sides going %s', async (_, keys, from, to) => {
    const view = await editor(TABLE)
    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(from).from) })

    const visited = await walk(view, key(keys), to)

    expect(visited.at(-1)).toBe(to)
    expect(visited).toContain(2)
    expect(visited).toContain(6)
  })

  /** Runs the Mac's binding for `name` as the keymap would, on any platform. */
  const run = (view: EditorView, name: string, shift: boolean) => () => {
    const bindings = view.state.facet(keymap).flat()
    for (const binding of bindings.filter((b) => b.mac === name)) {
      if ((shift ? binding.shift : binding.run)?.(view) === true) return
    }
  }

  it.each([
    ['Ctrl-n', false, 1, 7],
    ['Ctrl-p', false, 7, 1],
    ['Ctrl-n', true, 1, 7],
    ['Ctrl-p', true, 7, 1],
  ])('stops on them with %s too (shift: %s)', async (name, shift, from, to) => {
    const view = await editor(TABLE)
    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(from).from) })

    const visited = await walk(view, run(view, name, shift), to)

    expect(visited.at(-1)).toBe(to)
    expect(visited).toContain(2)
    expect(visited).toContain(6)
  })

  // The keys themselves, where the browser is a Mac's.
  it.skipIf(!navigator.platform.startsWith('Mac'))('steps with the Mac keys', async () => {
    const view = await editor()
    view.focus()
    view.dispatch({ selection: EditorSelection.cursor(0) })

    expect(await walk(view, key('{Control>}n{/Control}'), 5)).toEqual([1, 2, 3, 4, 5])
    expect(await walk(view, key('{Control>}p{/Control}'), 1)).toEqual([5, 4, 3, 2, 1])
  })
})

const LIST = [
  '- [ ] Groceries',
  '  - [ ] Chestnuts',
  '    - Peeled',
  '- [x] Call the plumber',
  'last',
].join('\n')

const left = (view: EditorView, line: number, text: string) => {
  const { from, text: whole } = view.state.doc.line(line)
  const at = view.coordsAtPos(from + whole.indexOf(text), 1)
  if (at === null) throw new Error('not drawn')
  return at.left
}

describe('lists', () => {
  it('measures in the writing font', async () => {
    await editor(LIST)
    const loaded = [...document.fonts].filter((face) => face.status === 'loaded')
    expect(loaded.map((face) => face.family)).toContain('Source Serif 4 Variable')
  })

  it.each(['small', 'medium', 'large'])(
    'indents two levels by 26px each at the %s text size',
    async (size) => {
      const view = await editor(LIST)
      document.querySelector('.page')?.setAttribute('data-text-size', size)
      view.requestMeasure()
      const scale = Number(getComputedStyle(view.dom).getPropertyValue('--text-scale'))
      /** Where the box or bullet of a line starts, after `spaces` of indent. */
      const marker = (line: number, spaces: number) =>
        view.coordsAtPos(view.state.doc.line(line).from + spaces, 1)?.left ?? Number.NaN

      await expect.poll(() => marker(2, 2) - marker(1, 0)).toBeCloseTo(26 * scale, 0)
      expect(marker(3, 4) - marker(2, 2)).toBeCloseTo(26 * scale, 0)
    },
  )

  it('puts the cursor where a click lands among the indenting spaces', async () => {
    const view = await editor(LIST)
    view.focus()
    const { from } = view.state.doc.line(2)
    view.dispatch({ selection: EditorSelection.cursor(from) })
    await expect.poll(() => view.coordsAtPos(from + 1, 1)).not.toBeNull()
    const at = view.coordsAtPos(from + 1, 1)
    if (at === null) throw new Error('not drawn')

    const x = at.left + 1
    const y = (at.top + at.bottom) / 2
    expect(view.posAtCoords({ x, y })).toBe(from + 1)
  })

  it.each(['without the cursor', 'with the cursor'])(
    'indents each level by 26px, %s on the line',
    async (where) => {
      const view = await editor(LIST)
      view.focus()
      const line = where === 'with the cursor' ? 2 : 5
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line).to) })
      await expect
        .poll(() => left(view, 2, 'Chestnuts') - left(view, 1, 'Groceries'))
        .toBeCloseTo(26, 0)

      const parent = view.coordsAtPos(view.state.doc.line(1).from + '- [ ] '.length, 1)
      const child = view.coordsAtPos(view.state.doc.line(2).from + '  - [ ] '.length, 1)
      expect((child?.left ?? 0) - (parent?.left ?? 0)).toBeCloseTo(26, 0)
    },
  )

  it('places the cursor among the indenting spaces', async () => {
    const view = await editor(LIST)
    view.focus()
    const { from } = view.state.doc.line(2)
    view.dispatch({ selection: EditorSelection.cursor(from) })
    /** Where the cursor is drawn at each position, coming from the left or from the right. */
    const xs = (side: -1 | 1) =>
      [0, 1, 2].map((n) => view.coordsAtPos(from + n, side)?.left ?? Number.NaN)

    // Two spaces, one level: each takes half of it, and the cursor can stand between them.
    await expect.poll(() => (xs(1)[2] ?? 0) - (xs(1)[0] ?? 0)).toBeCloseTo(26, 0)
    const start = xs(1)[0] ?? 0
    expect((xs(1)[1] ?? 0) - start).toBeCloseTo(13, 0)
    expect((xs(-1)[1] ?? 0) - start).toBeCloseTo(13, 0)
    expect((xs(-1)[2] ?? 0) - start).toBeCloseTo(26, 0)
    expect(view.state.doc.toString()).toBe(LIST)
  })

  it('strikes a finished task from its first letter', async () => {
    await editor(LIST)

    const struck = [...document.querySelectorAll('.cm-line *')].filter(
      (e) => getComputedStyle(e).textDecorationLine === 'line-through',
    )
    expect(struck.map((e) => e.textContent)).toEqual(['Call the plumber'])
    const line = struck[0]?.closest('.cm-line')
    expect(line && getComputedStyle(line).textDecorationLine).toBe('none')
  })
})

describe('line length', () => {
  it('is limited for text, not for tables', async () => {
    const wide = `| ${'A wide heading '.repeat(6)}| B |\n| --- | --- |\n| 1 | 2 |`
    await page.viewport(1000, 600)
    await editor(`${'word '.repeat(60)}\n\n${wide}\n\nend`)

    expect(document.querySelector('.cm-line')?.getBoundingClientRect().width).toBeCloseTo(640, 0)
    expect(
      document.querySelector('.cm-table-widget')?.getBoundingClientRect().width,
    ).toBeGreaterThan(640)
  })
})

describe('a table on a narrow page', () => {
  const table = (days: string[]) =>
    [
      `| Exercise | ${days.join(' | ')} |`,
      `| --- |${' --- |'.repeat(days.length)}`,
      `| Bench press |${' [ ] |'.repeat(days.length)}`,
      '',
      'end',
    ].join('\n')

  const sideways = (selector: string) => {
    const element = document.querySelector(selector)
    return (element?.scrollWidth ?? 0) - (element?.clientWidth ?? 0)
  }

  // 300px leaves the editor about as wide as the narrower of two pages at 700px.
  it('keeps its headings whole and fits', async () => {
    await page.viewport(300, 600)
    await editor(table(['Mo', 'We', 'Fr', 'Sa']))

    const headings = [...document.querySelectorAll('th')].map((th) => th.offsetHeight)
    expect(Math.max(...headings)).toBeLessThan(40)
    expect(sideways('.cm-scroller')).toBe(0)
  })

  it('scrolls within the editor, not the page, when it cannot fit', async () => {
    await page.viewport(300, 600)
    await editor(table(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']))

    expect(sideways('.cm-scroller')).toBeGreaterThan(0)
    expect(sideways('.page')).toBe(0)
  })
})
