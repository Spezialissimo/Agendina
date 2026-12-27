import { buildNoteTree, type LinkTarget, type NoteTree } from '@agendina/core'
import { EditorView } from '@codemirror/view'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { MarkdownView } from './MarkdownView.tsx'
import { PageEditor } from './PageEditor.tsx'
import '../styles.css'
import '../test/fonts.ts'

const NOTE = '3f2a0000-0000-4000-8000-000000000001'
const HOME = { type: 'page', page: { kind: 'note', key: NOTE } }
const WEB = { type: 'web', url: 'https://a.example/x' }
const DOC = [
  'first line',
  `Pick one from [Home](/note/${NOTE}) today`,
  'See [the plan](https://a.example/x) too',
  '',
  '| Place | Done |',
  '|---|---|',
  `| [Home](/note/${NOTE}) \\| shed | [ ] |`,
  '',
  '[bad](javascript:alert(1))',
].join('\n')

const opened = vi.fn<(target: LinkTarget, how: { newTab: boolean }) => void>()
const changed = vi.fn<(text: string) => void>()

/** The clicks that the browser would act on, opening a link by itself. */
let left: MouseEvent[] = []
const watch = (event: MouseEvent) => {
  if (!(event.target instanceof Element) || event.target.closest('a') === null) return
  if (!event.defaultPrevented) left.push(event)
  event.preventDefault()
}

beforeEach(() => {
  opened.mockClear()
  changed.mockClear()
  left = []
  window.addEventListener('click', watch)
  window.addEventListener('auxclick', watch)
})

afterEach(() => {
  window.removeEventListener('click', watch)
  window.removeEventListener('auxclick', watch)
  expect(left).toEqual([])
})

function Harness({ initial = DOC, tree }: { initial?: string; tree?: NoteTree }) {
  const [value, setValue] = useState(initial)
  return (
    <section className="page" data-text-size="medium" style={{ width: 600 }}>
      <PageEditor
        label="Day"
        value={value}
        onChange={(text) => {
          changed(text)
          setValue(text)
        }}
        onOpenLink={opened}
        noteTree={tree}
      />
    </section>
  )
}

const content = () => document.querySelector<HTMLElement>('.cm-content') as HTMLElement
const view = () => EditorView.findFromDOM(content()) as EditorView
const link = (words: string, among = '.cm-line') => {
  const all = [...document.querySelectorAll<HTMLElement>(`${among} a.cm-link`)]
  const found = all.find((each) => each.textContent === words)
  if (found === undefined) throw new Error(`no link ${words}`)
  return found
}
const lineTexts = () => [...document.querySelectorAll('.cm-line')].map((line) => line.textContent)
const placeCursor = (at: number) => {
  view().focus()
  view().dispatch({ selection: { anchor: at } })
}
/** Presses at `from`, moves in steps, and lets go at `to`, as a mouse does. */
function drag(from: Element, x: number, y: number) {
  const box = from.getBoundingClientRect()
  const start = { x: box.left + 2, y: box.top + box.height / 2 }
  const fire = (on: Element, type: string, at: { x: number; y: number }, buttons: number) =>
    on.dispatchEvent(
      new MouseEvent(type, {
        ...{ bubbles: true, cancelable: true, view: window, detail: 1 },
        ...{ clientX: at.x, clientY: at.y, button: 0, buttons },
      }),
    )
  fire(from, 'mousedown', start, 1)
  for (const step of [0.25, 0.5, 0.75, 1]) {
    const at = { x: start.x + x * step, y: start.y + y * step }
    fire(document.elementFromPoint(at.x, at.y) ?? content(), 'mousemove', at, 1)
  }
  const end = { x: start.x + x, y: start.y + y }
  const on = document.elementFromPoint(end.x, end.y) ?? content()
  fire(on, 'mouseup', end, 0)
  // Within one element, a browser reports a click as well.
  if (from.contains(on)) fire(from, 'click', end, 0)
}

describe('links in a page', () => {
  it('are drawn as links, with safe addresses only', async () => {
    await render(<Harness />)

    expect(link('Home').getAttribute('href')).toBe(`/note/${NOTE}`)
    const web = link('the plan')
    expect(web.getAttribute('href')).toBe('https://a.example/x')
    expect(web.getAttribute('rel')).toBe('noopener noreferrer')
    expect(web.getAttribute('target')).toBe('_blank')
    expect(document.querySelectorAll('.cm-link-arrow')).toHaveLength(1)
    const [words, arrow] = [web, document.querySelector('.cm-link-arrow') as HTMLElement].map(
      (each) => each.getBoundingClientRect(),
    )
    expect((arrow?.left ?? 0) - (words?.right ?? 0)).toBeCloseTo(3, 0)
    expect(link('Home', 'td').parentElement?.textContent).toBe('Home | shed')
    expect(lineTexts().at(-1)).toBe('[bad](javascript:alert(1))')
    expect(content().querySelectorAll('[href]')).toHaveLength(3)
  })

  it.each([
    ['a page', () => link('Home'), HOME],
    ['the web', () => link('the plan'), WEB],
    ['the web, on its arrow', () => document.querySelector('.cm-link-arrow') as HTMLElement, WEB],
    ['a page, in a table', () => link('Home', 'td'), HOME],
  ])('open by a click: to %s', async (_where, element, target) => {
    await render(<Harness />)
    placeCursor(3)

    await userEvent.click(element())

    expect(opened.mock.calls).toEqual([[target, { newTab: false }]])
    expect(view().state.selection.main.head).toBe(3)
    // The table is not being edited.
    expect(document.querySelector('.cm-table-widget')).not.toBeNull()
  })

  it('open once by a double click', async () => {
    await render(<Harness />)

    await userEvent.dblClick(link('the plan'))

    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('leave the focus where it is when they are clicked', async () => {
    await render(<Harness />)

    await userEvent.click(link('Home'))

    expect(opened).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(document.body)
  })

  it.each([
    ['the middle button', { button: 'middle' as const }],
    ['the key', { modifiers: ['ControlOrMeta' as const] }],
  ])('open in a new tab by a click with %s', async (_what, options) => {
    await render(<Harness />)

    await userEvent.click(link('Home'), options)
    await userEvent.click(link('Home', 'td'), options)

    expect(opened.mock.calls).toEqual([
      [HOME, { newTab: true }],
      [HOME, { newTab: true }],
    ])
    expect(document.activeElement).toBe(document.body)
  })

  it('show their markdown on the line being edited, where a click places the cursor', async () => {
    await render(<Harness />)
    const at = DOC.indexOf('Home')
    placeCursor(at)
    await expect.poll(() => lineTexts()[1]).toBe(`Pick one from [Home](/note/${NOTE}) today`)
    const words = document.querySelector('.cm-line span.cm-link') as HTMLElement

    await userEvent.click(words)
    expect(opened).not.toHaveBeenCalled()
    expect(view().state.selection.main.head).toBeGreaterThanOrEqual(at)

    // Also on the address.
    const box = words.getBoundingClientRect()
    const line = words.closest('.cm-line') as HTMLElement
    const lineBox = line.getBoundingClientRect()
    for (const x of [box.left + 4, box.right + 30]) {
      await userEvent.click(line, {
        modifiers: ['ControlOrMeta'],
        position: { x: x - lineBox.left, y: box.top + 8 - lineBox.top },
      })
    }

    expect(opened.mock.calls).toEqual([
      [HOME, { newTab: false }],
      [HOME, { newTab: false }],
    ])
  })

  it('are selected by dragging over them, and do not open then', async () => {
    await render(<Harness />)

    drag(link('Home'), 60, 0)

    expect(opened).not.toHaveBeenCalled()
    const { from, to } = view().state.selection.main
    expect(view().state.sliceDoc(from, to)).not.toBe('')
    expect(from).toBeGreaterThanOrEqual(DOC.indexOf('[Home]'))

    placeCursor(0)
    drag(link('the plan'), 30, 0)

    expect(opened).not.toHaveBeenCalled()
    expect(view().state.selection.main.empty).toBe(false)
  })

  it('extend the selection by a click with Shift, and do not open then', async () => {
    await render(<Harness />)
    placeCursor(3)

    await userEvent.click(link('Home'), { modifiers: ['Shift'] })

    expect(opened).not.toHaveBeenCalled()
    expect(view().state.selection.main.anchor).toBe(3)
    expect(view().state.selection.main.head).toBeGreaterThan(DOC.indexOf('Home') - 2)
  })

  it('open by a click that trembles', async () => {
    await render(<Harness />)

    drag(link('Home'), 2, 1)

    expect(opened).toHaveBeenCalledTimes(1)
    expect(view().state.selection.main.empty).toBe(true)
  })

  it('are redrawn when a note is deleted or back, and nothing else changes', async () => {
    const long = `${Array.from({ length: 80 }, (_, i) => `line ${String(i)}`).join('\n')}\n${DOC}`
    const home = { key: NOTE, title: 'Home', parentKey: 'root', createdAt: '' }
    const there = buildNoteTree([home])
    const { rerender } = await render(<Harness initial={long} />)
    const page = document.querySelector('.page') as HTMLElement
    page.style.height = '300px'
    page.style.overflow = 'auto'
    page.style.display = 'block'
    placeCursor(long.length - 3)
    // Until what comes into view has been measured, and the page is at its end.
    await expect
      .poll(() => {
        const top = page.scrollTop
        page.scrollTop = page.scrollHeight
        return page.scrollTop === top && top > 500 && link('Home').className
      })
      .toBe('cm-link')
    const where = () => {
      const { anchor, head } = view().state.selection.main
      return { top: page.scrollTop, anchor, head }
    }
    const before = where()

    await rerender(<Harness initial={long} tree={there} />)
    expect(link('Home').className).toBe('cm-link')
    await rerender(<Harness initial={long} tree={buildNoteTree([])} />)
    expect(link('Home').className).toBe('cm-link cm-link-gone')
    expect(link('Home', 'td').className).toBe('cm-link cm-link-gone')
    expect(getComputedStyle(link('Home')).textDecorationStyle).toBe('dotted')
    expect(where()).toEqual(before)
    await rerender(<Harness initial={long} tree={there} />)
    expect(link('Home').className).toBe('cm-link')

    expect(changed).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(content())
  })
})

describe('links in a view to read', () => {
  it('open by a click, also by keyboard, and can be selected', async () => {
    await render(<MarkdownView text={DOC} onOpenLink={opened} />)

    await userEvent.click(link('Home'))
    link('the plan').focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(link('Home', 'td'), { modifiers: ['ControlOrMeta'] })

    expect(opened.mock.calls).toEqual([
      [HOME, { newTab: false }],
      [WEB, { newTab: false }],
      [HOME, { newTab: true }],
    ])
  })

  it('tell one to a deleted note', async () => {
    await render(<MarkdownView text={DOC} noteTree={buildNoteTree([])} onOpenLink={opened} />)

    expect(link('Home').className).toBe('cm-link cm-link-gone')
  })

  it('lead nowhere without something to open them', async () => {
    await render(<MarkdownView text={DOC} />)

    expect(document.querySelector('.markdown-view :is(a, [href])')).toBeNull()
    expect(document.querySelectorAll('.cm-link')).toHaveLength(3)
    await userEvent.click(document.querySelector('.cm-link') as HTMLElement)
    expect(opened).not.toHaveBeenCalled()
  })
})
