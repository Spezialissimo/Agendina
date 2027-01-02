import { isDayKey } from './calendar.ts'
import type { PageRef } from './layout.ts'
import { ROOT_NOTE } from './noteTree.ts'

/** What a link in the text leads to: a page of the app, or an address that opens in a new tab. */
export type LinkTarget = { type: 'page'; page: PageRef } | { type: 'web'; url: string }

/** A note's key as the contract has it (`NoteId`): a lower-case UUID. */
const NOTE_KEY = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/

const PAGE = /^\/(note|day|week)\/([^/]+)$/
/** With a host right after the slashes: browsers repair other ways to write it, each its own way. */
const WEB = /^(?:https?:\/\/[^\s/\\?#]|mailto:[^\s])/i

/** `URL` is in every browser and in Node, but in none of the types this package is built with. */
declare const URL: new (address: string) => unknown

/** Opening an address that cannot be parsed throws. */
function canBeParsed(address: string): boolean {
  try {
    new URL(address)
    return true
  } catch {
    return false
  }
}

/**
 * What the address of a link leads to; undefined for one that is unsafe or unknown, which is drawn
 * as text. Text also comes from other devices, old pages and pasted markdown: this is the only way
 * from an address in it to something that opens (ADR 0017).
 */
export function linkTarget(address: string): LinkTarget | undefined {
  // Browsers drop some control characters and outer spaces before they read an address.
  if (address !== address.trim() || /\p{Cc}/u.test(address)) return undefined
  if (WEB.test(address)) return canBeParsed(address) ? { type: 'web', url: address } : undefined
  const [, kind, key = ''] = PAGE.exec(address) ?? []
  if (kind === 'note') {
    return key === ROOT_NOTE || NOTE_KEY.test(key)
      ? { type: 'page', page: { kind, key } }
      : undefined
  }
  if ((kind === 'day' || kind === 'week') && isDayKey(key)) {
    return { type: 'page', page: { kind, key } }
  }
  return undefined
}

/** The address of a page in the app, which is also how a link to it is written. */
export const pageAddress = ({ kind, key }: PageRef): string => `/${kind}/${key}`

/** What markdown reads as formatting, or as the beginning of an address in the words. */
const SPECIAL = /[\\[\]*_~`<>&|@]|:(?=\/\/)|(?<=www)\./gi

/** A markdown link to `page` that reads as exactly `words`, one line, also in a table cell. */
export function pageLink(words: string, page: PageRef): string {
  return `[${words.replace(SPECIAL, '\\$&')}](${pageAddress(page)})`
}
