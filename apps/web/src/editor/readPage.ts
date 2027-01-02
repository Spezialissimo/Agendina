import { markdownLanguage } from '@codemirror/lang-markdown'
import type { TextRange } from '@agendina/core'

/** As the editor reads it, without its Windows line endings; the lines keep their numbers. */
export const parse = (text: string) => markdownLanguage.parser.parse(text.replace(/\r/g, ' '))

const ROLES: Record<string, 'header' | 'rule' | 'row'> = {
  TableHeader: 'header',
  TableDelimiter: 'rule',
  TableRow: 'row',
}

/** What each line of `text` is in a table: nothing, for a line outside one. */
export function tableRoles(text: string): string[] {
  const lines = text.split('\n')
  const roles = lines.map(() => '')
  const starts: number[] = []
  lines.reduce((start, line) => {
    starts.push(start)
    return start + line.length + 1
  }, 0)
  parse(text).iterate({
    enter(ref) {
      const role = ROLES[ref.name]
      // A row's pipes are delimiters too: the delimiter line is the table's own child.
      if (role === undefined || ref.node.parent?.name !== 'Table') return
      roles[starts.findLastIndex((start) => start <= ref.from)] = role
    },
  })
  return roles
}

export interface Address extends TextRange {
  url: string
}

/** The link addresses of `text` that lie within `part`, in the order they are written. */
export function linkAddresses(text: string, part: TextRange): Address[] {
  const found: Address[] = []
  parse(text).iterate({
    enter(ref) {
      if (ref.name !== 'URL' || ref.node.parent?.name !== 'Link') return
      const { from, to } = ref
      if (from >= part.from && to <= part.to) found.push({ from, to, url: text.slice(from, to) })
    },
  })
  return found
}
