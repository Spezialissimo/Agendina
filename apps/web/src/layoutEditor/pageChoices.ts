import {
  ROOT_NOTE,
  contentKey,
  layoutProblems,
  panelContent,
  panelsOf,
  removeDrawer,
  removePanel,
  setPanelContent,
  type Edge,
  type Layout,
  type NoteTree,
  type PanelContent,
} from '@agendina/core'

/** The pages offered in a page's list: a few days and weeks around the selected one, nearest first. */
const OFFSETS = {
  day: [0, -1, 1, -2, 2, -3, 3],
  week: [0, -1, 1, -2, 2],
}

export function contentLabel(content: PanelContent): string {
  if (content.kind === 'calendar') return 'Calendar'
  if (content.kind === 'notesBrowser') return 'Notes browser'
  if (content.kind === 'pinnedNote') return 'Pinned note'
  const { kind, offset } = content
  if (offset === 0) return `Selected ${kind}`
  const side = offset < 0 ? 'before' : 'after'
  const distance = Math.abs(offset)
  if (distance === 1) return `${kind === 'day' ? 'Day' : 'Week'} ${side}`
  return `${String(distance)} ${kind}s ${side}`
}

/** The line under a choice whose name does not say enough. */
export function contentExplanation(content: PanelContent): string | undefined {
  if (content.kind === 'notesBrowser') return 'Any note, with its path to move around'
  return content.kind === 'pinnedNote' ? 'Always the same note' : undefined
}

/** What the page `panelId` is called: what it shows. */
export function pageName(layout: Layout, panelId: string): string {
  const node = panelsOf(layout).find((p) => p.id === panelId)
  return node === undefined ? '' : contentLabel(panelContent(node.panel))
}

/** A change is offered only if the layout still works after it. */
export function allowed(change: () => Layout): boolean {
  try {
    return layoutProblems(change()).length === 0
  } catch {
    return false
  }
}

/** What tells the choices of a list apart: "Pinned note" is one, whichever the note. */
export const choiceKey = (content: PanelContent): string =>
  content.kind === 'pinnedNote' ? content.kind : contentKey(content)

/** The notes pinned in `layout`, but for the page `except`. */
export function pinnedNotes(layout: Layout, except?: string): Set<string> {
  return new Set(
    panelsOf(layout).flatMap(({ id, panel }) =>
      panel.type === 'pinnedNote' && id !== except ? [panel.noteKey] : [],
    ),
  )
}

/**
 * The note that "Pinned note" starts on: "Notes", or the first that no page has pinned. "Notes" also
 * where there is none, or none is known (`tree`): the choice is then not available.
 */
export function firstToPin(layout: Layout, tree: NoteTree | undefined): string {
  const pinned = pinnedNotes(layout)
  return (
    [ROOT_NOTE, ...(tree?.within(ROOT_NOTE) ?? [])].find((key) => !pinned.has(key)) ?? ROOT_NOTE
  )
}

/**
 * What a page showing `current` can be set to, in the sections of its list; `toPin` is the note that
 * "Pinned note" starts on.
 */
export function choicesFor(current: PanelContent, toPin: string): PanelContent[][] {
  const pagesOf = (kind: keyof typeof OFFSETS): PanelContent[] => {
    const offsets = OFFSETS[kind]
    // A page set elsewhere (the API) is still shown.
    const all =
      current.kind !== kind || offsets.includes(current.offset)
        ? offsets
        : [...offsets, current.offset].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)
    return all.map((offset) => ({ kind, offset }))
  }
  const pinned: PanelContent =
    current.kind === 'pinnedNote' ? current : { kind: 'pinnedNote', noteKey: toPin }
  return [
    [...pagesOf('day'), ...pagesOf('week'), { kind: 'calendar' }],
    [{ kind: 'notesBrowser' }, pinned],
  ]
}

/** The `choiceKey`s of what page `panelId` cannot be set to. */
export function unavailableFor(layout: Layout, panelId: string, toPin: string): Set<string> {
  const node = panelsOf(layout).find((p) => p.id === panelId)
  if (node === undefined) return new Set()
  const current = panelContent(node.panel)
  return new Set(
    choicesFor(current, toPin)
      .flat()
      .filter(
        (content) =>
          contentKey(content) !== contentKey(current) &&
          !allowed(() => setPanelContent(layout, panelId, content)),
      )
      .map(choiceKey),
  )
}

export const canRemovePage = (layout: Layout, panelId: string) =>
  allowed(() => removePanel(layout, panelId))

export const canRemoveDrawer = (layout: Layout, edge: Edge) =>
  allowed(() => removeDrawer(layout, edge))

/** The id of the page that `next` has and `layout` had not. */
export function newPage(layout: Layout, next: Layout): string | undefined {
  const before = new Set(panelsOf(layout).map((p) => p.id))
  return panelsOf(next).find((p) => !before.has(p.id))?.id
}
