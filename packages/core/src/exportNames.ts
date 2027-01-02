import { ROOT_NOTE, ROOT_TITLE, type NoteTree } from './noteTree.ts'

const EXTENSION = '.md'
const UNTITLED = 'Untitled'
/** For a file name with its extension; most file systems stop at 255. */
const MAX_NAME = 200
/** Room for a number of five digits and some of the title. */
const MIN_NAME = 14
/** For a path below `notes/`. macOS stops at 1024, with the folder the zip is unpacked in. */
const MAX_PATH = 900 - 'notes/'.length

/**
 * What Windows refuses in a name, which includes "/"; control characters; code points without a
 * character, which macOS refuses; and halves of a character, which cannot be written as UTF-8.
 */
const REFUSED = /[\p{Cc}\p{Cn}\p{Cs}/\\:*?"<>|]/gu
/** Names of devices on Windows, also with an extension. */
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?=\s*(?:\.|$))/i

interface Folder {
  /** Empty, or ends with a slash. */
  path: string
  /** Names of files and folders in it, folded. */
  taken: Set<string>
  /** By folded name before the number, and digits in the number: the number to try next. */
  numbers: Map<string, number>
}

/**
 * The file of each note in an export, as a path below `notes/`: `Apps.md`, and what is inside Apps
 * in `Apps/`. `index.json` is left free. Names are shortened only as far as the levels below need
 * the room; where not even short names fit, notes go beside the one they are in.
 */
export function noteFiles(tree: NoteTree): ReadonlyMap<string, string> {
  const files = new Map([[ROOT_NOTE, ROOT_TITLE + EXTENSION]])
  const top = newFolder('')
  for (const name of [ROOT_TITLE, ROOT_TITLE + EXTENSION, 'index.json']) top.taken.add(fold(name))

  const levels = levelsFrom(tree)
  /** Where the notes directly inside a note go. */
  const folders = new Map([[ROOT_NOTE, top]])
  for (const key of tree.within(ROOT_NOTE)) {
    const folder = folders.get(key)
    if (folder === undefined) continue
    const room = MAX_PATH - byteLength(folder.path)
    for (const note of tree.childrenOf(key)) {
      const share = Math.floor(room / (levels.get(note.key) ?? 1))
      const name = freeName(folder, note.title, Math.min(MAX_NAME, Math.max(MIN_NAME, share)))
      files.set(note.key, folder.path + name + EXTENSION)
      const path = `${folder.path}${name}/`
      const fits = byteLength(path) + MIN_NAME <= MAX_PATH
      folders.set(note.key, fits ? newFolder(path) : folder)
    }
  }
  return files
}

const newFolder = (path: string): Folder => ({ path, taken: new Set(), numbers: new Map() })

/** How many levels each note takes with what is inside it: 1 for a note with nothing inside. */
function levelsFrom(tree: NoteTree): Map<string, number> {
  const levels = new Map<string, number>()
  for (const key of [...tree.within(ROOT_NOTE)].reverse()) {
    const own = levels.get(key) ?? 1
    levels.set(key, own)
    const parent = tree.parentOf(key)
    if (parent !== undefined) levels.set(parent, Math.max(levels.get(parent) ?? 1, own + 1))
  }
  return levels
}

/** A name for a note's file and folder that nothing in `folder` has yet, and takes it. */
function freeName(folder: Folder, title: string, maxBytes: number): string {
  const room = maxBytes - EXTENSION.length
  const plain = safeName(title, room)
  if (take(folder, plain)) return plain
  for (let digits = 1; ; digits++) {
    // Titles that differ only after the cut count on together: otherwise each would try all the
    // numbers of the others again.
    const start = safeName(title, room - ' ()'.length - digits)
    const counter = `${String(digits)} ${fold(start)}`
    const end = 10 ** digits
    for (let n = folder.numbers.get(counter) ?? Math.max(2, end / 10); n < end; n++) {
      folder.numbers.set(counter, n + 1)
      const name = `${start} (${String(n)})`
      if (take(folder, name)) return name
    }
  }
}

/** Takes `name` for a note's file and folder, if both are free. */
function take(folder: Folder, name: string): boolean {
  const names = [fold(name), fold(name + EXTENSION)]
  if (names.some((each) => folder.taken.has(each))) return false
  for (const each of names) folder.taken.add(each)
  return true
}

function safeName(title: string, maxBytes: number): string {
  const isEmpty = /^[\s.]*$/.test(title.replace(REFUSED, ''))
  // A dot at the start would hide the file on macOS and Linux.
  const name = isEmpty
    ? UNTITLED
    : title.normalize('NFC').replace(REFUSED, '-').trimStart().replace(/^\./, '-')
  // Cut first: a cut can leave a reserved name.
  const cut = cutTo(name, maxBytes).replace(RESERVED, '$1_')
  return cutTo(cut, maxBytes) || cutTo(UNTITLED, maxBytes)
}

const characters = new Intl.Segmenter('und', { granularity: 'grapheme' })

/** At most `maxBytes` of whole characters, without the dots and spaces that Windows drops. */
function cutTo(name: string, maxBytes: number): string {
  let cut = name
  if (byteLength(name) > maxBytes) {
    cut = ''
    let left = maxBytes
    for (const { segment } of characters.segment(name)) {
      left -= byteLength(segment)
      if (left < 0) break
      cut += segment
    }
  }
  return cut.replace(/[\s.]+$/, '')
}

/**
 * The same for names that a file system may take for one: macOS and Windows ignore case. To upper
 * case and back, as "ß" is "SS"; lower case first, as "ẞ" has no other upper case.
 */
function fold(name: string): string {
  return name.toLowerCase().toUpperCase().toLowerCase().normalize('NFC')
}

const encoder = new TextEncoder()
const byteLength = (text: string) => encoder.encode(text).length
