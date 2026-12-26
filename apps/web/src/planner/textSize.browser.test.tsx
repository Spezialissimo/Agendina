import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { PageEditor } from '../editor/PageEditor.tsx'
import '../styles.css'

/**
 * The real stylesheet and the real editor, in the markup NotePage produces. The whole app needs a
 * server, which browser mode does not have; what is checked here is only the CSS, which jsdom
 * cannot compute.
 */
function Pages({ size }: { size: 'small' | 'medium' | 'large' }) {
  return (
    <>
      <nav className="week-strip" aria-label="Week">
        <span>Week 44</span>
      </nav>
      <section className="page" data-text-size={size} aria-label="Page">
        <header className="page-header">
          <h2>Monday</h2>
          <p className="page-subtitle">October 26</p>
        </header>
        <PageEditor
          label="Page"
          value={'# Heading\n\nfirst line\nsecond line\nthird line'}
          onChange={() => undefined}
          weekRule={{ firstDay: 1, minimalDays: 4 }}
        />
      </section>
    </>
  )
}

const px = (selector: string) => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return Number.parseFloat(getComputedStyle(element).fontSize)
}

describe('text size styles in a real browser', () => {
  it.each([
    ['small', 0.875],
    ['medium', 1],
    ['large', 1.25],
  ] as const)('scales the page text and titles at %s, and nothing else', async (size, scale) => {
    await render(<Pages size={size} />)

    expect(px('.page .cm-content')).toBeCloseTo(17 * scale)
    expect(px('.page h2')).toBeCloseTo(28 * scale)
    expect(px('.page .page-subtitle')).toBeCloseTo(14 * scale)
    // Outside the pages nothing changes.
    expect(px('.week-strip')).toBe(14)
  })

  it('scales headings with the text', async () => {
    await render(<Pages size="large" />)

    expect(px('.page .cm-h1')).toBeCloseTo(24 * 1.25)
  })

  it('puts the cursor on the clicked line after the size changed', async () => {
    const screen = await render(<Pages size="medium" />)
    await screen.rerender(<Pages size="large" />)

    const line = [...document.querySelectorAll('.cm-line')].find(
      (l) => l.textContent === 'third line',
    )
    if (line === undefined) throw new Error('no line')
    await userEvent.click(line)

    const content = document.querySelector('.cm-content')
    if (!(content instanceof HTMLElement)) throw new Error('no editor')
    const view = EditorView.findFromDOM(content)
    if (view === null) throw new Error('no view')
    expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe('third line')
  })
})

describe('the page header in a real browser', () => {
  const header = (width: number) => (
    <section
      className="page"
      data-text-size="medium"
      style={{ width, flex: 'none', padding: 0, border: 0 }}
    >
      <header className="page-header">
        <div className="page-title">
          <h2>Wednesday</h2>
          <p className="page-subtitle">Dec 23, 2026</p>
        </div>
        <div className="page-tools">
          <div className="page-status">
            <p className="save-status" data-status="saved">
              Saved
            </p>
          </div>
          <button type="button" className="button quiet page-text-size">
            Aa
          </button>
        </div>
      </header>
    </section>
  )

  // Headers of the narrowest pages (two side by side in a 320px window) up to a wide one.
  it.each([90, 134, 270, 330, 640])(
    'keeps the title in one piece in a header %ipx wide',
    async (width) => {
      await render(header(width))
      await document.fonts.ready

      const title = document.querySelector('h2')
      if (title === null) throw new Error('no title')
      const lines = document.createRange()
      lines.selectNodeContents(title)
      expect(lines.getClientRects()).toHaveLength(1)
      expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
    },
  )
})
