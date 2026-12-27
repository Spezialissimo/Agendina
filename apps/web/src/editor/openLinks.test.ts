import { linkTarget, type LinkTarget } from '@agendina/core'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { livePreviewExtension } from './livePreview.ts'
import { linkOpener } from './openLinks.ts'
import { linksIn } from './pageLinks.ts'

let view: EditorView | undefined

afterEach(() => {
  view?.destroy()
  view = undefined
})

function show(doc: string, open: (target: LinkTarget) => void): HTMLElement {
  view?.destroy()
  const extensions = [
    markdown({ base: markdownLanguage }),
    livePreviewExtension,
    linkOpener.of(open),
  ]
  view = new EditorView({ state: EditorState.create({ doc, extensions }), parent: document.body })
  return view.contentDOM
}

const press = (on: Node, type: string) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })
  on.dispatchEvent(event)
  return event
}

describe('a click on a link', () => {
  const day = fc.integer({ min: 1, max: 28 }).map((n) => `2026-02-${String(n).padStart(2, '0')}`)
  const host = fc.integer({ min: 0, max: 99 }).map((n) => `https://h${String(n)}.example`)
  const address = fc.oneof(
    day.map((key) => `/day/${key}`),
    host,
    fc.constantFrom('javascript:x', 'https://a.example/?&quot;&amp;', '&#106;avascript:x', 'a.md'),
  )
  const piece = fc.oneof(
    fc
      .tuple(fc.constantFrom('a', '**b**', 'c *d* e', 'f\ng', '\\*'), address)
      .map(([words, to]) => `[${words}](${to})`),
    host.map((to) => `<${to}>`),
    host,
    fc.constantFrom('', ' ', ' and ', '\n', '\n\n', '**', ')', '- [ ] '),
  )
  const text = fc.array(piece, { minLength: 2, maxLength: 8 }).map((pieces) => pieces.join(''))

  it.each([
    ['text', (some: string) => some],
    [
      'a table',
      (some: string) =>
        `| a | b |\n|---|---|\n| ${some.replaceAll('\n', ' ')} | ${some.replaceAll('\n', '')} |`,
    ],
  ])('opens what its href says, anywhere on it, in %s', (_where, write) => {
    fc.assert(
      fc.property(text, (some) => {
        const doc = write(some)
        const opened: LinkTarget[] = []
        const content = show(doc, (target) => opened.push(target))
        const drawn: LinkTarget[] = []
        for (const anchor of content.querySelectorAll('a.cm-link')) {
          const target = linkTarget(anchor.getAttribute('href') ?? '')
          if (target === undefined) throw new Error('an unsafe address is drawn as a link')
          drawn.push(target)
          const parts: Node[] = [anchor, ...anchor.querySelectorAll('*')]
          for (const part of parts) {
            opened.length = 0
            press(part, 'mousedown')
            press(part, 'click')
            expect(opened).toEqual([target])
          }
        }
        // One link can be drawn in parts, but none is missing, and none is added.
        const written = linksIn(doc).map(({ target }) => target)
        expect(new Set(drawn.map((t) => JSON.stringify(t)))).toEqual(
          new Set(written.map((t) => JSON.stringify(t))),
        )
      }),
      { numRuns: 300 },
    )
  })

  it('finds a link in a table also when its words begin or end with an escape', () => {
    const content = show(
      '| a | b |\n|---|---|\n| [\\*x](/day/2026-02-01) | [x\\*](/day/2026-02-02) |',
      () => undefined,
    )

    expect([...content.querySelectorAll('td a')].map((a) => a.textContent)).toEqual(['*x', 'x*'])
  })

  it('never lets the browser open it too, also when opening fails', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failed = (event: ErrorEvent) => {
      event.preventDefault()
    }
    window.addEventListener('error', failed)
    const content = show('first\n\n[a](/day/2026-02-01)', () => {
      throw new Error('blocked')
    })
    const anchor = content.querySelector('a') as HTMLElement

    press(anchor, 'mousedown')
    expect(press(anchor, 'click').defaultPrevented).toBe(true)

    window.removeEventListener('error', failed)
    logged.mockRestore()
  })
})
