import type { PageRef, TextRange } from '@agendina/core'
import { linksOf, readLink } from './pageLinks.ts'
import { parse } from './readPage.ts'

/** A line of a text without its markdown, and where in it the words of the links are. */
export interface LinkLine {
  text: string
  words: TextRange[]
}

/** The longest line shown whole, and how much of a longer one shows before its first link. */
const MAX_LENGTH = 300
const BEFORE_LINK = 100

/** What does not show of a line, beside the address of a link. */
const HIDDEN = new Set([
  ...['HeaderMark', 'ListMark', 'TaskMarker', 'QuoteMark'],
  ...['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'HardBreak'],
])

/**
 * The lines of `text` with a link to a page that `isTarget` knows, in order, as they read on the
 * page: what live preview shows as written does here too. A link over two lines is on one.
 */
export function linkLines(text: string, isTarget: (page: PageRef) => boolean): LinkLine[] {
  const tree = parse(text)
  const read = (from: number, to: number) => text.slice(from, to)

  const lines: (TextRange & { links: TextRange[] })[] = []
  for (const { from, to, shown, target } of linksOf(tree, read)) {
    if (target.type !== 'page' || !isTarget(target.page)) continue
    // Without words the page shows the whole link.
    const words = read(shown.from, shown.to).trim() === '' ? { from, to } : shown
    const line = lines.at(-1)
    const end = text.indexOf('\n', to)
    if (line !== undefined && from < line.to) {
      line.links.push(words)
      line.to = Math.max(line.to, end === -1 ? text.length : end)
    } else {
      lines.push({
        from: text.lastIndexOf('\n', from) + 1,
        to: end === -1 ? text.length : end,
        links: [words],
      })
    }
  }

  return lines.map(({ from: start, to: end, links }) => {
    const line = new ShownLine(links)
    let done = start
    const show = (to: number) => {
      if (to > done) line.add(read(done, to), done)
      done = Math.max(done, to)
    }
    const hide = (from: number, to: number) => {
      show(from)
      done = Math.max(done, to)
    }
    tree.iterate({
      from: start,
      to: end,
      enter({ name, node, from, to }) {
        if (HIDDEN.has(name)) hide(from, to)
        else if (name === 'Escape') hide(from, from + 1)
        else if (name === 'TableDelimiter') {
          hide(from, to)
          line.endCell()
        } else if (name === 'TableCell' && /^\[[ x]\]$/i.test(read(from, to))) hide(from, to)
        else if (name === 'Link' || name === 'Autolink') {
          const shown = readLink(node, read)
          if (shown?.target === undefined) return
          if (read(shown.shown.from, shown.shown.to).trim() === '') return false
          hide(from, shown.shown.from)
        }
        return undefined
      },
      leave({ name, node }) {
        if (name !== 'Link' && name !== 'Autolink') return
        const shown = readLink(node, read)
        if (shown?.target === undefined) return
        if (read(shown.shown.from, shown.shown.to).trim() !== '') hide(shown.shown.to, node.to)
      },
    })
    show(end)
    return excerpt(line)
  })
}

/** Puts a line together: blanks count as one, and there are none at its ends. */
class ShownLine implements LinkLine {
  text = ''
  readonly words: TextRange[] = []
  private readonly ofLink: (TextRange | undefined)[]
  private gap = ''

  constructor(private readonly links: readonly TextRange[]) {
    this.ofLink = links.map(() => undefined)
  }

  /** What follows is in another cell of a table. */
  endCell(): void {
    this.gap = ' · '
  }

  /** Adds `part`, which is at `at` in the whole text. */
  add(part: string, at: number): void {
    for (const { 0: piece, index } of part.matchAll(/\s+|\S+/g)) {
      if (piece.trim() === '') this.gap ||= ' '
      else this.addWord(piece, at + index)
    }
  }

  private addWord(word: string, at: number): void {
    if (this.text !== '') this.text += this.gap
    this.gap = ''
    const shift = this.text.length - at
    this.text += word
    for (const [i, { from, to }] of this.links.entries()) {
      const part = { from: Math.max(from, at) + shift, to: Math.min(to, at + word.length) + shift }
      if (part.from >= part.to) continue
      const known = this.ofLink[i]
      if (known !== undefined) known.to = part.to
      else this.words.push((this.ofLink[i] = part))
    }
  }
}

/** A very long line, such as a whole paragraph, only around its first link. */
function excerpt({ text, words }: LinkLine): LinkLine {
  if (text.length <= MAX_LENGTH) return { text, words }
  const first = words[0]?.from ?? 0
  let start = 0
  if (first > BEFORE_LINK) {
    const space = text.indexOf(' ', first - BEFORE_LINK)
    start = space !== -1 && space < first - 1 ? space + 1 : whole(text, first - BEFORE_LINK)
  }
  let end = Math.min(start + MAX_LENGTH, text.length)
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end)
    end = space > first + BEFORE_LINK ? space : whole(text, end)
  }
  const before = start > 0 ? '…' : ''
  const shift = before.length - start
  return {
    text: before + text.slice(start, end) + (end < text.length ? '…' : ''),
    words: words
      .filter(({ from }) => from < end)
      .map(({ from, to }) => ({ from: from + shift, to: Math.min(to, end) + shift })),
  }
}

/** `at`, or right after the character that it would cut in two. */
const whole = (text: string, at: number) =>
  /[\uD800-\uDBFF]/.test(text.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(at))
    ? at + 1
    : at
