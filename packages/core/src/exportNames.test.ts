import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { noteFiles } from './exportNames.ts'
import { CLEARLY_LESS_THAN_QUADRATIC, SLOW } from './growth.testing.ts'
import { ROOT_NOTE, buildNoteTree, type TreeNote } from './noteTree.ts'

const bytes = (text: string) => new TextEncoder().encode(text).length

let made = 0
/** Notes are numbered as they are made, so that they stay in the order written. */
const note = (key: string, title: string, parentKey = ROOT_NOTE): TreeNote => ({
  key,
  title,
  parentKey,
  createdAt: String(made++).padStart(8, '0'),
})

const files = (...notes: TreeNote[]) => Object.fromEntries(noteFiles(buildNoteTree(notes)))
/** The files of notes with these titles, all directly inside Notes. */
const named = (...titles: string[]) => {
  const paths = noteFiles(buildNoteTree(titles.map((title, i) => note(String(i), title))))
  return titles.map((_, i) => paths.get(String(i)))
}

/** Notes inside each other, the first one directly inside Notes; keys are their level, from 1. */
const chain = (levels: number, title: (level: number) => string) =>
  Array.from({ length: levels }, (_, i) =>
    note(String(i + 1), title(i + 1), i === 0 ? ROOT_NOTE : String(i)),
  )

/** What two names are the same as on macOS and Windows. */
const folded = (path: string) => path.normalize('NFD').toLowerCase().toUpperCase()

/** Every file and folder that unpacking creates, folders once. */
function unpacked(paths: Iterable<string>): string[] {
  const folders = new Set<string>()
  const all: string[] = []
  for (const path of paths) {
    all.push(path)
    const segments = path.split('/')
    for (let i = 1; i < segments.length; i++) folders.add(segments.slice(0, i).join('/'))
  }
  return [...all, ...folders]
}

function expectSound(paths: ReadonlyMap<string, string>) {
  const entries = [...unpacked(paths.values()), 'index.json']
  expect(new Set(entries.map(folded)).size).toBe(entries.length)
  for (const path of paths.values()) {
    // macOS opens no path over 1024 bytes; the rest is for the folder it is unpacked in.
    expect(bytes(`notes/${path}`)).toBeLessThanOrEqual(900)
    expect(path.endsWith('.md')).toBe(true)
  }
  // Once each: in a deep tree most paths begin with the same folders.
  for (const segment of new Set([...paths.values()].flatMap((path) => path.split('/')))) {
    expect(segment).toBe(segment.normalize('NFC'))
    expect(segment).not.toMatch(/^(\.|$)/)
    expect(segment).not.toMatch(/[\p{Cc}\p{Cs}\p{Cn}/\\:*?"<>|]/u)
    expect(segment).not.toMatch(/^\s|[\s.]$/u)
    expect(segment).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d) *(\.|$)/i)
    expect(bytes(segment)).toBeLessThanOrEqual(200)
  }
}

describe('noteFiles: examples', () => {
  it('puts what is inside a note in a folder named like it', () => {
    expect(
      files(
        note('apps', 'Apps'),
        note('agendina', 'Agendina', 'apps'),
        note('ideas', 'Ideas', 'agendina'),
        note('house', 'House'),
      ),
    ).toEqual({
      root: 'Notes.md',
      apps: 'Apps.md',
      agendina: 'Apps/Agendina.md',
      ideas: 'Apps/Agendina/Ideas.md',
      house: 'House.md',
    })
  })

  it('numbers equal names, also ignoring case', () => {
    expect(named('Ideas', 'ideas', 'Ideas')).toEqual(['Ideas.md', 'ideas (2).md', 'Ideas (3).md'])
  })

  it('numbers past a title that already looks numbered', () => {
    expect(named('Ideas (2)', 'Ideas', 'Ideas')).toEqual([
      'Ideas (2).md',
      'Ideas.md',
      'Ideas (3).md',
    ])
  })

  it('takes letters written in two ways for the same', () => {
    expect(named('Citt\u00e0', 'Citta\u0300', 'CITTA\u0300')).toEqual([
      'Citt\u00e0.md',
      'Citt\u00e0 (2).md',
      'CITT\u00c0 (3).md',
    ])
    expect(named('Straße', 'STRASSE', 'STRAẞE')).toEqual([
      'Straße.md',
      'STRASSE (2).md',
      'STRAẞE (3).md',
    ])
  })

  it('gives the folder of a numbered note its number', () => {
    expect(
      files(note('a', 'Apps'), note('b', 'apps'), note('c', 'In A', 'a'), note('d', 'In B', 'b')),
    ).toMatchObject({ c: 'Apps/In A.md', b: 'apps (2).md', d: 'apps (2)/In B.md' })
  })

  it('numbers names only within a folder', () => {
    expect(files(note('a', 'Apps'), note('b', 'Apps', 'a'))).toMatchObject({
      a: 'Apps.md',
      b: 'Apps/Apps.md',
    })
  })

  it('keeps the names of the top note and of the index for them', () => {
    expect(files(note('a', 'notes'), note('b', 'Index.json'), note('c', 'x', 'b'))).toEqual({
      root: 'Notes.md',
      a: 'notes (2).md',
      b: 'Index.json (2).md',
      c: 'Index.json (2)/x.md',
    })
  })

  it('never gives a folder the name of a file', () => {
    expect(
      files(note('a', 'Plan'), note('b', 'Plan.md'), note('c', 'x', 'b'), note('d', 'plan')),
    ).toMatchObject({
      a: 'Plan.md',
      b: 'Plan.md (2).md',
      c: 'Plan.md (2)/x.md',
      d: 'plan (2).md',
    })
  })

  it.each([
    ['a/b\\c:d', 'a-b-c-d.md'],
    ['Why? "x" <y> | *', 'Why- -x- -y- - -.md'],
    ['../../etc/passwd', '-.-..-etc-passwd.md'],
    ['tab\tand\u0000nul', 'tab-and-nul.md'],
    ['half \ud83d an emoji', 'half - an emoji.md'],
    ['.hidden', '-hidden.md'],
    ['...and more', '-..and more.md'],
    ['not \uffff a \u0378 letter', 'not - a - letter.md'],
    ['  spaces and dots . . ', 'spaces and dots.md'],
    ['Città 🏡', 'Città 🏡.md'],
  ])('writes %j as %j', (title, file) => {
    expect(named(title)).toEqual([file])
  })

  it.each(['', '   ', '.', '..', '...', '/', '?/ *', '\ud83d', '. / .', '\uffff'])(
    'calls a note titled %j Untitled',
    (title) => {
      expect(named(title)).toEqual(['Untitled.md'])
    },
  )

  it.each([
    ['CON', 'CON_.md'],
    ['nul', 'nul_.md'],
    ['COM1', 'COM1_.md'],
    ['Lpt9', 'Lpt9_.md'],
    ['aux.notes', 'aux_.notes.md'],
    ['con ', 'con_.md'],
    ['Console', 'Console.md'],
    ['COM10', 'COM10.md'],
  ])('gives the name %s, if reserved by Windows, a "_"', (title, file) => {
    expect(named(title)).toEqual([file])
  })

  it('cuts a long name to 200 bytes, not inside a character', () => {
    const [ascii, second] = named('x'.repeat(200), 'x'.repeat(200))
    expect(ascii).toBe(`${'x'.repeat(197)}.md`)
    expect(second).toBe(`${'x'.repeat(193)} (2).md`)

    // Seven code points, 25 bytes.
    const family = '👨\u200d👩\u200d👧\u200d👦'
    expect(named(family.repeat(10))).toEqual([`${family.repeat(7)}.md`])
    expect(named(`${'x'.repeat(196)}. more`)).toEqual([`${'x'.repeat(196)}.md`])
  })

  it('calls a note Untitled when not even its first character fits', () => {
    expect(named(`a${'\u0316'.repeat(199)}`)).toEqual(['Untitled.md'])
  })
})

describe('noteFiles: a deep tree', { timeout: SLOW }, () => {
  it('has no path the zip cannot hold, and stays a tree at 60 levels', () => {
    const paths = noteFiles(buildNoteTree(chain(60, () => 'Long '.repeat(40))))

    expectSound(paths)
    expect(paths.get('60')?.split('/')).toHaveLength(60)
  })

  it('shortens no name while the path has room', () => {
    const title = 'x'.repeat(140)
    const paths = noteFiles(buildNoteTree(chain(6, () => title)))

    expect(paths.get('6')).toBe(`${`${title}/`.repeat(5)}${title}.md`)
  })

  it('keeps short names whole at 60 levels', () => {
    const paths = noteFiles(buildNoteTree(chain(60, (level) => `Level ${String(level)}`)))

    expect(paths.get('60')).toMatch(/^Level 1\/Level 2\/.*\/Level 59\/Level 60\.md$/)
  })

  it('puts notes beside each other where no folder has room any more', () => {
    const paths = noteFiles(buildNoteTree(chain(2000, () => 'con'.repeat(60))))

    expect(paths.size).toBe(2001)
    expectSound(paths)
  })

  /**
   * How the work to name notes with these titles, all in one folder, grows with their number: how
   * often a name is looked up among those taken.
   */
  const growthFor = (size: number, titles: (count: number) => string[]) => {
    const [few = 0, many = 0] = [size, 4 * size].map((count) => {
      const tree = buildNoteTree(titles(count).map((title, i) => note(String(i), title)))
      // Not a spy of Vitest, which would keep every call.
      const original = Object.getOwnPropertyDescriptor(Set.prototype, 'has')
      const has = original?.value as (this: Set<unknown>, name: unknown) => boolean
      let lookUps = 0
      Set.prototype.has = function (name) {
        lookUps++
        return has.call(this, name)
      }
      try {
        noteFiles(tree)
      } finally {
        Set.prototype.has = has
      }
      return lookUps
    })
    expect(few).toBeGreaterThanOrEqual(size)
    return many / few
  }

  it('names many notes with the same title quickly', () => {
    const untitled = (count: number) => Array.from({ length: count }, () => '')

    expect(named(...untitled(5000)).at(-1)).toBe('Untitled (5000).md')
    expect(growthFor(2000, untitled)).toBeLessThan(CLEARLY_LESS_THAN_QUADRATIC)
  })

  it('numbers long titles that differ only near the end quickly', () => {
    const inPairs = (count: number) =>
      Array.from({ length: count }, (_, i) => {
        const pair = String(Math.floor(i / 2)).padStart(4, '0')
        return `${'x'.repeat(193)}${pair}`
      })
    const titles = inPairs(2000)
    const names = named(...titles)

    expect(new Set(names).size).toBe(2000)
    expect(names[0]).toBe(`${titles[0] ?? ''}.md`)
    expect(names[1]).toBe(`${'x'.repeat(193)} (2).md`)
    expect(names[3]).toBe(`${'x'.repeat(193)} (3).md`)
    expect(names[1999]).toBe(`${'x'.repeat(190)} (1001).md`)
    expect(growthFor(800, inPairs)).toBeLessThan(CLEARLY_LESS_THAN_QUADRATIC)
  })
})

describe('noteFiles: any titles', { timeout: SLOW }, () => {
  const anyTitle = fc.oneof(
    fc.string({ maxLength: 200 }),
    fc.string({ unit: 'binary', maxLength: 200 }),
    fc.string({ unit: 'grapheme', maxLength: 60 }),
    // Few titles, so that they are often the same.
    fc.string({ unit: fc.constantFrom('a', 'A', '.', '/', ' ', '\u0300', 'à'), maxLength: 4 }),
    fc.constantFrom('CON', 'con.md', 'Notes', 'notes.md', 'index.json', 'INDEX.JSON', '..', ''),
    fc.constantFrom(
      'ß',
      'ẞ',
      'SS',
      'a (2)',
      'A (2)',
      'a.md',
      'a.md (2)',
      'x'.repeat(200),
      '\ud800',
      '\udfff',
    ),
  )
  /** Each note is inside one made before it, or inside Notes. */
  const anyTree = fc
    .array(fc.record({ title: anyTitle, above: fc.nat() }), { maxLength: 40, size: 'max' })
    .map((notes) =>
      notes.map(({ title, above }, i) => {
        const parent = above % (i + 1)
        return note(String(i), title, parent === i ? ROOT_NOTE : String(parent))
      }),
    )

  it('no title leads out of the folder, and no two notes get the same file', () => {
    fc.assert(
      fc.property(anyTree, (notes) => {
        const paths = noteFiles(buildNoteTree(notes))

        expect([...paths.keys()].sort()).toEqual([ROOT_NOTE, ...notes.map((n) => n.key)].sort())
        expectSound(paths)
      }),
      { numRuns: 500 },
    )
  })

  it('a note inside another is in the folder of that one', () => {
    fc.assert(
      fc.property(anyTree, (notes) => {
        // 40 levels of names cut to 14 bytes always fit.
        const paths = noteFiles(buildNoteTree(notes))
        for (const { key, parentKey } of notes) {
          const folder =
            parentKey === ROOT_NOTE ? '' : `${(paths.get(parentKey ?? '') ?? '').slice(0, -3)}/`
          const path = paths.get(key) ?? ''
          expect(path.slice(0, path.lastIndexOf('/') + 1)).toBe(folder)
        }
      }),
    )
  })
})
