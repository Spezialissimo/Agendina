import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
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
