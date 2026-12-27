/** The key of the top of the tree. It is there also when it is not stored. */
export const ROOT_NOTE = 'root'
export const ROOT_TITLE = 'Notes'

export interface TreeNote {
  key: string
  title: string
  /** As stored; `NoteTree.parentOf` says where the note shows. */
  parentKey: string | null
  createdAt: string
  /** As of which revision this is, where that is known. */
  revision?: number
}

/** The notes as they show (ADR 0016): each in one place, reachable from `root`. */
export interface NoteTree {
  has(key: string): boolean
  /** The note as stored. The top one is always titled "Notes" and has no parent. */
  get(key: string): TreeNote | undefined
  /** The note it shows in; undefined for `root` and for a note that does not exist. */
  parentOf(key: string): string | undefined
  /** The notes directly inside, in the order they were made. */
  childrenOf(key: string): readonly TreeNote[]
  /** The levels above, `root` first. */
  pathTo(key: string): readonly TreeNote[]
  /** The note and everything inside it, itself first. */
  within(key: string): readonly string[]
}

/**
 * A note whose parent is gone, and every note that is part of a loop, shows directly inside `root`.
 * Nothing here recurses: a tree can be as deep as it has notes.
 */
export function buildNoteTree(notes: readonly TreeNote[]): NoteTree {
  const byKey = new Map(notes.map((note) => [note.key, note]))
  byKey.set(ROOT_NOTE, {
    key: ROOT_NOTE,
    title: ROOT_TITLE,
    parentKey: null,
    createdAt: byKey.get(ROOT_NOTE)?.createdAt ?? '',
  })

  const parents = shownParents(byKey)
  const children = new Map<string, TreeNote[]>()
  for (const note of [...byKey.values()].sort(byAge)) {
    const parent = parents.get(note.key)
    if (parent === undefined) continue
    const siblings = children.get(parent)
    if (siblings === undefined) children.set(parent, [note])
    else siblings.push(note)
  }
  const childrenOf = (key: string): readonly TreeNote[] => children.get(key) ?? []

  return {
    has: (key) => byKey.has(key),
    get: (key) => byKey.get(key),
    parentOf: (key) => parents.get(key),
    childrenOf,
    pathTo: (key) => {
      const path: TreeNote[] = []
      for (let above = parents.get(key); above !== undefined; above = parents.get(above)) {
        const note = byKey.get(above)
        if (note !== undefined) path.push(note)
      }
      return path.reverse()
    },
    within: (key) => {
      if (!byKey.has(key)) return []
      const inside = [key]
      // The array grows while it is walked, level by level.
      for (const above of inside) {
        for (const child of childrenOf(above)) inside.push(child.key)
      }
      return inside
    },
  }
}

/** The parent each note shows in; `root` has none. Follows each note's parent only once. */
function shownParents(byKey: ReadonlyMap<string, TreeNote>): Map<string, string> {
  const storedParent = (key: string) => {
    const parent = byKey.get(key)?.parentKey
    return parent != null && byKey.has(parent) ? parent : ROOT_NOTE
  }
  const parents = new Map<string, string>()
  for (const start of byKey.keys()) {
    // Up from `start`, until the top or a note already placed.
    const walked = new Set<string>()
    let key = start
    while (key !== ROOT_NOTE && !parents.has(key) && !walked.has(key)) {
      walked.add(key)
      key = storedParent(key)
    }
    // Back at a note of this walk: from there on, the walk is a loop.
    let inLoop = false
    for (const note of walked) {
      if (note === key) inLoop = true
      parents.set(note, inLoop ? ROOT_NOTE : storedParent(note))
    }
  }
  return parents
}

/** By creation time, then by key. Compared as plain text, so the same on every device. */
function byAge(a: TreeNote, b: TreeNote): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  if (a.key === b.key) return 0
  return a.key < b.key ? -1 : 1
}
