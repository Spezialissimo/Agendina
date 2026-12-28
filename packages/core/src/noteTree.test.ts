import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { SLOW } from './growth.testing.ts'
import {
  ROOT_NOTE,
  ROOT_TITLE,
  buildNoteTree,
  noteSetId,
  type NoteTree,
  type TreeNote,
} from './noteTree.ts'

const note = (key: string, parentKey: string | null = ROOT_NOTE, createdAt = '2026-12-26') =>
  ({ key, title: `Title of ${key}`, parentKey, createdAt }) satisfies TreeNote

const keys = (notes: readonly TreeNote[]) => notes.map(({ key }) => key)
const childKeys = (tree: NoteTree, key: string) => keys(tree.childrenOf(key))

/** Any list of notes: loops, notes inside themselves, missing parents, a stored `root`. */
const anyNotes = fc.uniqueArray(
  fc.record({
    key: fc.constantFrom(ROOT_NOTE, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', '__proto__'),
    title: fc.string(),
    parentKey: fc.constantFrom(ROOT_NOTE, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'gone', null),
    createdAt: fc.constantFrom('2026-12-24', '2026-12-25', '2026-12-26'),
  }),
  { selector: ({ key }) => key },
)

const allKeys = (notes: readonly TreeNote[]) => [...new Set([ROOT_NOTE, ...keys(notes)])]

/** Where a note shows, worked out the slow way: by following its parents. */
function expectedParent(notes: readonly TreeNote[], key: string): string | undefined {
  if (key === ROOT_NOTE) return undefined
  const parents = new Map(notes.map((n) => [n.key, n.parentKey]))
  const parent = parents.get(key)
  if (parent == null || !parents.has(parent)) return ROOT_NOTE
  let above: string | null | undefined = parent
  for (let i = 0; i < notes.length; i++) {
    if (above === key) return ROOT_NOTE
    if (above == null || above === ROOT_NOTE) break
    above = parents.get(above)
  }
  return parent
}

describe('buildNoteTree: examples', () => {
  const tree = buildNoteTree([
    note('apps'),
    note('agendina', 'apps'),
    note('ideas', 'agendina'),
    note('house'),
  ])

  it('knows what is inside a note, above it and where it shows', () => {
    expect(childKeys(tree, ROOT_NOTE)).toEqual(['apps', 'house'])
    expect(childKeys(tree, 'apps')).toEqual(['agendina'])
    expect(childKeys(tree, 'ideas')).toEqual([])
    expect(tree.parentOf('ideas')).toBe('agendina')
    expect(keys(tree.pathTo('ideas'))).toEqual([ROOT_NOTE, 'apps', 'agendina'])
    expect(tree.within('apps')).toEqual(['apps', 'agendina', 'ideas'])
    expect(tree.get('ideas')).toEqual(note('ideas', 'agendina'))
  })

  it('has the top note, titled "Notes", also when it is not stored', () => {
    const empty = buildNoteTree([])

    expect(empty.has(ROOT_NOTE)).toBe(true)
    expect(empty.get(ROOT_NOTE)).toMatchObject({ key: ROOT_NOTE, title: ROOT_TITLE })
    expect(empty.parentOf(ROOT_NOTE)).toBeUndefined()
    expect(empty.pathTo(ROOT_NOTE)).toEqual([])
    expect(empty.childrenOf(ROOT_NOTE)).toEqual([])
    expect(empty.within(ROOT_NOTE)).toEqual([ROOT_NOTE])
  })

  it.each([null, 'a', ROOT_NOTE, 'gone'])(
    'keeps a stored top note on top (parent %j)',
    (parent) => {
      const stored = buildNoteTree([{ ...note(ROOT_NOTE, parent), title: 'Other' }, note('a')])

      expect(stored.get(ROOT_NOTE)).toEqual({
        key: ROOT_NOTE,
        title: ROOT_TITLE,
        parentKey: null,
        createdAt: '2026-12-26',
      })
      expect(stored.parentOf(ROOT_NOTE)).toBeUndefined()
      expect(stored.within(ROOT_NOTE)).toEqual([ROOT_NOTE, 'a'])
    },
  )

  it('has nothing to say about a note that does not exist', () => {
    expect(tree.has('gone')).toBe(false)
    expect(tree.get('gone')).toBeUndefined()
    expect(tree.parentOf('gone')).toBeUndefined()
    expect(tree.childrenOf('gone')).toEqual([])
    expect(tree.pathTo('gone')).toEqual([])
    expect(tree.within('gone')).toEqual([])
  })

  it('shows a note whose parent is gone directly inside Notes, with what it holds', () => {
    const orphan = buildNoteTree([note('a', 'gone'), note('b', 'a')])

    expect(childKeys(orphan, ROOT_NOTE)).toEqual(['a'])
    expect(keys(orphan.pathTo('b'))).toEqual([ROOT_NOTE, 'a'])
  })

  it('shows a note that is its own parent directly inside Notes', () => {
    const own = buildNoteTree([note('a', 'a'), note('b', 'a')])

    expect(childKeys(own, ROOT_NOTE)).toEqual(['a'])
    expect(childKeys(own, 'a')).toEqual(['b'])
  })

  it('shows each note of a loop directly inside Notes, and keeps what hangs from it inside', () => {
    const loop = buildNoteTree([
      note('below', 'hanging'),
      note('hanging', 'b'),
      note('a', 'c'),
      note('b', 'a'),
      note('c', 'b'),
    ])

    expect(childKeys(loop, ROOT_NOTE)).toEqual(['a', 'b', 'c'])
    expect(childKeys(loop, 'b')).toEqual(['hanging'])
    expect(keys(loop.pathTo('below'))).toEqual([ROOT_NOTE, 'b', 'hanging'])
  })

  it('lists notes made at the same moment by key', () => {
    const tree = buildNoteTree([
      note('b'),
      note('c', ROOT_NOTE, '2026-12-25'),
      note('a'),
      note('d', ROOT_NOTE, '2026-12-27'),
    ])

    expect(childKeys(tree, ROOT_NOTE)).toEqual(['c', 'a', 'b', 'd'])
  })
})

describe('buildNoteTree: any list of notes', { timeout: SLOW }, () => {
  const holds = (check: (tree: NoteTree, notes: TreeNote[]) => void) => {
    fc.assert(
      fc.property(anyNotes, (notes) => {
        check(buildNoteTree(notes), notes)
      }),
      { numRuns: 1000 },
    )
  }

  it('every note shows in exactly one place, reachable from the top', () => {
    holds((tree, notes) => {
      const shown = [ROOT_NOTE]
      // `shown` grows while it is walked; the bound stops a loop.
      for (let i = 0; i < shown.length && shown.length <= notes.length + 1; i++) {
        const key = shown[i] ?? ''
        for (const child of childKeys(tree, key)) {
          expect(tree.parentOf(child)).toBe(key)
          shown.push(child)
        }
      }
      expect(shown.sort()).toEqual(allKeys(notes).sort())
    })
  })

  it('a note whose parent is gone, or which is in a loop, shows directly inside Notes', () => {
    holds((tree, notes) => {
      for (const key of allKeys(notes)) {
        expect(tree.parentOf(key)).toBe(expectedParent(notes, key))
      }
    })
  })

  it('within lists the note and every level below, each once', () => {
    holds((tree, notes) => {
      const all = allKeys(notes)
      for (const key of all) {
        const inside = tree.within(key)
        const below = all.filter((other) => keys(tree.pathTo(other)).includes(key))
        expect(inside[0]).toBe(key)
        expect([...inside].sort()).toEqual([key, ...below].sort())
      }
    })
  })

  it('pathTo starts at Notes and leaves the note itself out', () => {
    holds((tree, notes) => {
      for (const { key } of notes) {
        if (key === ROOT_NOTE) continue
        const path = keys(tree.pathTo(key))
        expect(path[0]).toBe(ROOT_NOTE)
        expect(path).not.toContain(key)
        expect([...path, key].slice(1).map((level) => tree.parentOf(level))).toEqual(path)
      }
    })
  })

  it('notes inside a note are in the order they were made', () => {
    holds((tree, notes) => {
      for (const key of allKeys(notes)) {
        const made = tree.childrenOf(key).map((child) => `${child.createdAt} ${child.key}`)
        expect(made).toEqual([...made].sort())
      }
    })
  })
})

describe('buildNoteTree: many notes', { timeout: SLOW }, () => {
  const chain = (length: number, top: string) =>
    Array.from({ length }, (_, i) => note(`n${String(i)}`, i === 0 ? top : `n${String(i - 1)}`))

  it('a chain of 10,000 notes does not overflow the stack', () => {
    const tree = buildNoteTree(chain(10_000, ROOT_NOTE))

    expect(tree.within(ROOT_NOTE)).toHaveLength(10_001)
    expect(tree.pathTo('n9999')).toHaveLength(10_000)
  })

  it('a loop of 10,000 notes shows them all directly inside Notes', () => {
    const tree = buildNoteTree(chain(10_000, 'n9999'))

    expect(tree.childrenOf(ROOT_NOTE)).toHaveLength(10_000)
  })

  it('a chain of 10,000 notes is read without following each one to the top', () => {
    const LENGTH = 10_000
    const notes = chain(LENGTH, ROOT_NOTE)
    for (const inOrder of [notes, notes.toReversed()]) {
      let reads = 0
      const counted = inOrder.map(({ parentKey, ...rest }) => ({
        ...rest,
        get parentKey() {
          reads++
          return parentKey
        },
      }))

      expect(buildNoteTree(counted).parentOf('n9999')).toBe('n9998')

      expect(reads).toBeGreaterThan(0)
      expect(reads).toBeLessThanOrEqual(3 * LENGTH)
    }
  })
})

describe('the id of a set of notes', () => {
  const sets = fc.uniqueArray(fc.uuid(), { maxLength: 20 })

  it('is the same in whatever order the notes are', () => {
    fc.assert(
      fc.property(
        sets.chain((set) =>
          fc.tuple(fc.constant(set), fc.shuffledSubarray(set, { minLength: set.length })),
        ),
        ([set, mixed]) => {
          expect(noteSetId(mixed)).toBe(noteSetId(set))
        },
      ),
    )
  })

  it('is another one for any other notes, also as many', () => {
    fc.assert(
      fc.property(sets, sets, fc.uuid(), (a, b, other) => {
        fc.pre([...a].sort().join() !== [...b].sort().join() && !a.includes(other))
        expect(noteSetId(a)).not.toBe(noteSetId(b))
        if (a.length > 0) expect(noteSetId([...a.slice(1), other])).not.toBe(noteSetId(a))
      }),
    )
  })

  it('stays what it is: a client and a server of two releases compare it', () => {
    const [a, b] = ['3f2b8c1e-5d4a-4b6f-9a7c-0e1d2c3b4a59', '7a6b5c4d-3e2f-4a1b-8c9d-0f1e2d3c4b5a']
    expect([[], [a], [a, b]].map(noteSetId)).toEqual([
      '0bdcb81aee8d83',
      '049fcadd421b02',
      '0e0c9c6c64c986',
    ])
  })

  it('is short, and quick for thousands of notes', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => `note-${String(i)}`)
    expect(noteSetId(many)).toMatch(/^[0-9a-f]{14}$/)
  })
})
