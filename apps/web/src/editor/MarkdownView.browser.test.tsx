import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { MarkdownView } from './MarkdownView.tsx'

const root = () => {
  const element = document.querySelector<HTMLElement>('.markdown-view')
  if (element === null) throw new Error('no view')
  return element
}

const lineTexts = () => [...root().querySelectorAll('.cm-line')].map((line) => line.textContent)

/** What carries the mark, as the reader sees it: a checkbox is shown by its name. */
const marked = () =>
  [...root().querySelectorAll('.cm-differs')].map((element) => {
    const box = element.querySelector('input')
    return box === null
      ? element.textContent
      : `[${box.getAttribute('aria-label') ?? ''}]${element.textContent}`
  })

/** The range of the first `part` of `text`, after `after`. */
function range(text: string, part: string, after = '') {
  const from = text.indexOf(part, text.indexOf(after))
  if (from === -1) throw new Error(`no ${part}`)
  return { from, to: from + part.length }
}

const find = (selector: string) => {
  const element = root().querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element
}

const PAGE = [
  '## Today',
  '- [ ] Call the **plumber**',
  '- [x] Pick up the [parcel](https://example.com)',
  '',
  '| Exercise | Mo |',
  '|---|---|',
  '| Squat | [ ] |',
  '',
  'Dinner at eight.',
].join('\n')

describe('a read-only view of a page', () => {
  it('shows formatted text with no syntax and nothing to focus', async () => {
    await render(
      <>
        <button type="button">before</button>
        <MarkdownView text={PAGE} />
        <button type="button">after</button>
      </>,
    )

    await expect.poll(lineTexts).toContain('Today')
    expect(root().textContent).not.toMatch(/##|\*\*|\]\(|https|---/)
    expect(find('.cm-content').getAttribute('contenteditable')).toBe('false')
    expect(root().querySelector('[data-editor]')).toBeNull()

    const [before, after] = [...document.querySelectorAll('button')]
    before?.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
  })

  it('is no tab stop when a wide table makes it scroll', async () => {
    const cell = 'unbreakable'.repeat(8)
    await render(
      <div style={{ width: 200 }}>
        <style>{'td, th { white-space: nowrap }'}</style>
        <button type="button">before</button>
        <MarkdownView text={`| ${cell} |\n|---|\n| ${cell} |`} />
        <button type="button">after</button>
      </div>,
    )

    const scroller = find('.cm-scroller')
    await expect.poll(() => scroller.scrollWidth - scroller.clientWidth).toBeGreaterThan(0)

    const [before, after] = [...document.querySelectorAll('button')]
    before?.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(after)
  })

  it('shows no syntax on a line that is clicked, and takes no focus', async () => {
    await render(<MarkdownView text={PAGE} />)

    await userEvent.click(find('.cm-line.cm-h2'))
    await userEvent.click(find('td'))

    expect(lineTexts()).toContain('Today')
    expect(root().querySelector('.cm-table-widget')).not.toBeNull()
    expect(root().contains(document.activeElement)).toBe(false)
  })

  it('does not tick a checkbox that is clicked', async () => {
    await render(<MarkdownView text={PAGE} />)
    const boxes = () => [...root().querySelectorAll('input')]
    await expect.poll(() => boxes().length).toBe(3)
    const view = EditorView.findFromDOM(root())

    for (const box of boxes()) await userEvent.click(box)

    expect(boxes().map((box) => box.checked)).toEqual([false, true, false])
    expect(view?.state.doc.toString()).toBe(PAGE)
  })

  it('lets its text be selected', async () => {
    await render(<MarkdownView text="eight" />)

    await userEvent.dblClick(find('.cm-line'))

    expect(window.getSelection()?.toString()).toBe('eight')
    expect(lineTexts()).toEqual(['eight'])
  })

  it('marks the given ranges', async () => {
    await render(
      <MarkdownView text={PAGE} marks={[range(PAGE, 'eight'), range(PAGE, 'Call the')]} />,
    )

    await expect.poll(marked).toEqual(['Call the', 'eight'])
  })

  it.each([
    ['the stars of bold text', '**nine** o’clock', '**', '', ['nine']],
    ['the level of a heading', '## Today', '##', '', ['Today']],
    ['the address of a link', 'the [map](https://a.example) here', 'a.example', '', ['map']],
    ['the mark of a quote', '> said', '>', '', ['said']],
    ['a bullet', '- milk', '-', '', ['•']],
    ['the state of a to-do', '- [x] milk', 'x', '', ['[milk]']],
    ['the text of a table cell', '| a |\n|---|\n| nine |', 'nine', '', ['nine']],
    ['part of a table cell', '| a |\n|---|\n| at nine |', 'nine', '', ['nine']],
    ['a checkbox in a table', '| a | b |\n|---|---|\n| c | [x] |', 'x', '', ['[c, b]']],
  ])('shows a mark on %s', async (_, text, part, after, expected) => {
    await render(<MarkdownView text={text} marks={[range(text, part, after)]} />)

    await expect.poll(marked).toEqual(expected)
  })

  it('marks the whole table when what differs is in no cell', async () => {
    const text = '| a |\n|:--|\n| b |'

    await render(<MarkdownView text={text} marks={[range(text, ':--')]} />)

    await expect.poll(() => root().querySelector('table.cm-differs')).not.toBeNull()
  })

  it('marks whole lines, an empty one beside a heading included', async () => {
    const text = 'one\n\n## Two\nthree'

    await render(<MarkdownView text={text} marks={[{ from: 0, to: text.indexOf('three') }]} />)

    await expect.poll(() => marked().join('|')).toContain('one')
    expect(marked().join('|')).toContain('Two')
    const blank = find('.cm-line.cm-blank')
    expect(blank.querySelector('.cm-differs')).not.toBeNull()
    expect(blank.classList).toContain('cm-blank-open')
  })

  it('ignores a mark that is empty, reversed or out of the text', async () => {
    await render(
      <MarkdownView
        text="eight"
        marks={[
          { from: 2, to: 2 },
          { from: 4, to: 1 },
          { from: -1, to: 3 },
          { from: 3, to: 99 },
          { from: 50, to: 60 },
          { from: 0.5, to: 2 },
        ]}
      />,
    )

    await expect.poll(lineTexts).toEqual(['eight'])
    expect(marked()).toEqual([])
  })

  it('marks with <mark>, in a table cell and around a checkbox too', async () => {
    const text = '- [x] milk\n\n| a |\n|---|\n| nine |\n\nsaid'

    await render(
      <MarkdownView
        text={text}
        marks={[range(text, 'x'), range(text, 'nine'), range(text, 'said')]}
      />,
    )

    await expect.poll(() => marked().length).toBe(3)
    const tags = [...root().querySelectorAll('.cm-differs')].map((element) => element.tagName)
    expect(tags).toEqual(['MARK', 'MARK', 'MARK'])
  })

  it.each([
    ['the first half', 3, 4],
    ['the second half', 4, 5],
  ])('marks the whole emoji when a mark has %s of it', async (_, from, to) => {
    await render(<MarkdownView text={'go \u{1F389} now'} marks={[{ from, to }]} />)

    await expect.poll(marked).toEqual(['\u{1F389}'])
    expect(lineTexts()).toEqual(['go \u{1F389} now'])
  })

  it('marks a whole emoji in a table cell', async () => {
    const text = '| a |\n|---|\n| go \u{1F389} |'
    const at = text.indexOf('\u{1F389}')

    await render(<MarkdownView text={text} marks={[{ from: at + 1, to: at + 2 }]} />)

    await expect.poll(marked).toEqual(['\u{1F389}'])
    expect(find('td').textContent).toBe('go \u{1F389}')
  })

  it('counts a Windows line ending as the two characters it is in the text', async () => {
    const text = 'one\r\ntwo\r\nnine'

    await render(<MarkdownView text={text} marks={[range(text, 'nine')]} />)

    await expect.poll(marked).toEqual(['nine'])
  })

  it('follows new marks and new text in the same view', async () => {
    const text = 'eight and nine'
    const screen = await render(<MarkdownView text={text} marks={[range(text, 'eight')]} />)
    await expect.poll(marked).toEqual(['eight'])
    const editor = find('.cm-editor')

    await screen.rerender(<MarkdownView text={text} marks={[range(text, 'nine')]} />)
    await expect.poll(marked).toEqual(['nine'])

    await screen.rerender(<MarkdownView text="## ten" marks={[{ from: 3, to: 6 }]} />)
    await expect.poll(lineTexts).toEqual(['ten'])
    expect(marked()).toEqual(['ten'])

    await screen.rerender(<MarkdownView text="## ten" />)
    await expect.poll(marked).toEqual([])
    expect(find('.cm-editor')).toBe(editor)
  })

  it('draws only the part of a very long text that is near the screen', async () => {
    await render(<MarkdownView text={'a line\n'.repeat(20_000)} />)

    await expect.poll(() => lineTexts().length).toBeGreaterThan(0)
    expect(lineTexts().length).toBeLessThan(500)
  })
})
