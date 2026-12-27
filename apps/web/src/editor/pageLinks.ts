import type { PageTarget } from '@agendina/contract'
import { linkTarget, pageAddress, type LinkTarget, type TextRange } from '@agendina/core'
import { IterMode, type SyntaxNode, type Tree } from '@lezer/common'
import { parse } from './readPage.ts'
import type { TextChange } from './textChange.ts'

/** A list of links has at most this many (ADR 0017); a text can have more. */
const MAX_TARGETS = 1000

type Read = (from: number, to: number) => string

/** A link of the text that leads somewhere: `from` and `to` are around all of its markdown. */
export interface Link extends TextRange {
  /** What shows of it off the line being edited, in which there can be formatting. */
  shown: TextRange
  /** Where its address is, as written; the same object as `shown` if that is the address. */
  address: TextRange
  target: LinkTarget
}

/** What a link's own node says: `target` is undefined where it leads nowhere. */
type Written = Omit<Link, 'target'> & { target: LinkTarget | undefined }

/** The characters that named entities stand for, as far as they were met; or the entity itself. */
const entities = new Map<string, string>()

function readNamed(entity: string): string {
  let meant = entities.get(entity)
  if (meant === undefined) {
    // The browser knows all of them. In a textarea nothing else is read as HTML.
    const reader = document.createElement('textarea')
    reader.innerHTML = entity
    meant = reader.value
    // HTML also takes the beginning of a name (`&notit;` as `¬it;`), markdown does not. What an
    // entity stands for is never more than two characters, and what is left of that one is.
    if (Array.from(meant).length > 2) meant = entity
    entities.set(entity, meant)
  }
  return meant
}

function readNumeric(code: number): string {
  const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  return String.fromCodePoint(isCharacter ? code : 0xfffd)
}

/** A backslash before punctuation, or an entity by its decimal, hexadecimal or name. */
const WRITTEN = /\\([!-/:-@[-`{-~])|&#(\d{1,7});|&#x([\da-f]{1,6});|&[a-z][a-z\d]*;/gi

/** An address in the text as markdown reads it: without angle brackets, escapes and entities. */
function readAddress(written: string): string {
  return written
    .replace(/^<([^]*)>$/, '$1')
    .replace(WRITTEN, (entity, escaped?: string, decimal?: string, hex?: string) => {
      if (escaped !== undefined) return escaped
      if (decimal !== undefined) return readNumeric(parseInt(decimal, 10))
      if (hex !== undefined) return readNumeric(parseInt(hex, 16))
      return readNamed(entity)
    })
}

/** Whether a node is among the words of an image, or of a link with an address of its own. */
function belongsToAnother(node: SyntaxNode): boolean {
  for (let around = node.parent; around !== null; around = around.parent) {
    if (around.name === 'Image') return true
    if (around.name === 'Link' && ownAddress(around) !== undefined) return true
  }
  return false
}

/** The brackets around the words of an inline link, and its address. */
function ownAddress(link: SyntaxNode) {
  const [open, close] = link.getChildren('LinkMark')
  if (open === undefined || close === undefined) return undefined
  // Words that look like an address are a URL node too.
  const url = link.getChildren('URL').find(({ from }) => from >= close.to)
  return url && { open, close, url }
}

/** What `node` writes as a link; undefined if it is none. */
export function readLink(node: SyntaxNode, read: Read): Written | undefined {
  const { from, to } = node
  if (node.name === 'Link') {
    const own = ownAddress(node)
    if (own === undefined || belongsToAnother(node)) return undefined
    const { open, close, url } = own
    return {
      ...{ from, to },
      shown: { from: open.to, to: close.from },
      address: { from: url.from, to: url.to },
      target: linkTarget(readAddress(read(url.from, url.to))),
    }
  }
  if (node.name === 'Autolink') {
    const url = node.getChild('URL')
    if (url === null || belongsToAnother(node)) return undefined
    const address = { from: url.from, to: url.to }
    const target = linkTarget(read(url.from, url.to))
    return { from, to, shown: address, address, target }
  }
  if (node.name !== 'URL' || !/^https?:/i.test(read(from, Math.min(to, from + 6)))) return undefined
  // The address of a link, an image or a reference is a URL node as well.
  const parent = node.parent?.name ?? ''
  if (['Autolink', 'Image', 'LinkReference'].includes(parent) || belongsToAnother(node)) {
    return undefined
  }
  const all = { from, to }
  return { ...all, shown: all, address: all, target: linkTarget(read(from, to)) }
}

/** The links of `tree`, or of the part of it at `within`, that lead somewhere. */
export function linksOf(tree: Tree, read: Read, within?: TextRange): Link[] {
  const links: Link[] = []
  tree.iterate({
    ...within,
    mode: IterMode.IgnoreMounts,
    enter({ node }) {
      const link = readLink(node, read)
      if (link?.target === undefined) return
      links.push({ ...link, target: link.target })
    },
  })
  return links
}

/** A link to a note being made, as it was put into a text, and what was typed there before. */
export interface WrittenLink {
  link: string
  typed: string
}

/**
 * What takes the links to note `key` out of `text`: those of `written` are again what was typed,
 * and of any other, one that was changed since, the words stay.
 */
export function linkRemovals(
  text: string,
  key: string,
  written: readonly WrittenLink[],
): TextChange[] {
  // Most texts have none, and reading them as markdown takes time.
  if (!text.includes(key)) return []
  const read: Read = (from, to) => text.slice(from, to)
  return linksOf(parse(text), read).flatMap(({ from, to, shown, target }) => {
    if (target.type !== 'page' || target.page.kind !== 'note' || target.page.key !== key) return []
    const typed = written.find(({ link }) => link === read(from, to))?.typed
    return [{ from, to, insert: typed ?? read(shown.from, shown.to) }]
  })
}

export function withoutLinksTo(text: string, key: string, written: readonly WrittenLink[]): string {
  let left = ''
  let done = 0
  for (const { from, to, insert } of linkRemovals(text, key, written)) {
    left += text.slice(done, from) + insert
    done = to
  }
  return left + text.slice(done)
}

const SYNTAX = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark'])

/** The text of `range` as it shows: without the marks of its formatting and its escapes. */
function shownText(tree: Tree, read: Read, { from, to }: TextRange): string {
  let text = ''
  let done = from
  const skip = (start: number, end: number) => {
    text += read(done, start)
    done = end
  }
  tree.iterate({
    from,
    to,
    enter({ name, from: start, to: end }) {
      if (start < from || end > to) return
      if (SYNTAX.has(name)) skip(start, end)
      else if (name === 'Escape') skip(start, start + 1)
    },
  })
  return text + read(done, to)
}

/** The links of `text` that lead somewhere, in the order they are written. */
export function linksIn(
  text: string,
): { from: number; to: number; words: string; target: LinkTarget }[] {
  const tree = parse(text)
  const read: Read = (from, to) => text.slice(from, to)
  return linksOf(tree, read).map(({ from, to, shown, target }) => ({
    from,
    to,
    words: shownText(tree, read, shown),
    target,
  }))
}

/**
 * The pages that `text` links to, for the save (ADR 0017): each once, and no more than the server
 * takes, so that the list never stops a text from being saved.
 */
export function pageTargets(text: string): PageTarget[] {
  const targets = new Map<string, PageTarget>()
  for (const { target } of linksOf(parse(text), (from, to) => text.slice(from, to))) {
    if (target.type === 'page') targets.set(pageAddress(target.page), target.page)
    if (targets.size === MAX_TARGETS) break
  }
  return [...targets.values()]
}
