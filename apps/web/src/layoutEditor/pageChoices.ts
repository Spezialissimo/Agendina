import {
  contentKey,
  layoutProblems,
  panelContent,
  panelsOf,
  removeDrawer,
  removePanel,
  setPanelContent,
  type Edge,
  type Layout,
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
  const { kind, offset } = content
  if (offset === 0) return `Selected ${kind}`
  const side = offset < 0 ? 'before' : 'after'
  const distance = Math.abs(offset)
  if (distance === 1) return `${kind === 'day' ? 'Day' : 'Week'} ${side}`
  return `${String(distance)} ${kind}s ${side}`
}

/** The line under a choice whose name does not say enough. */
export function contentExplanation(content: PanelContent): string | undefined {
  return content.kind === 'notesBrowser' ? 'Any note, with its path to move around' : undefined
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

/** What a page showing `current` can be set to, in the sections of its list. */
export function choicesFor(current: PanelContent): PanelContent[][] {
  const pagesOf = (kind: keyof typeof OFFSETS): PanelContent[] => {
    const offsets = OFFSETS[kind]
    // A page set elsewhere (the API) is still shown.
    const all =
      current.kind !== kind || offsets.includes(current.offset)
        ? offsets
        : [...offsets, current.offset].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)
    return all.map((offset) => ({ kind, offset }))
  }
  return [[...pagesOf('day'), ...pagesOf('week'), { kind: 'calendar' }], [{ kind: 'notesBrowser' }]]
}

/** The `contentKey`s of the pages that page `panelId` cannot be set to. */
export function unavailableFor(layout: Layout, panelId: string): Set<string> {
  const node = panelsOf(layout).find((p) => p.id === panelId)
  if (node === undefined) return new Set()
  const current = contentKey(panelContent(node.panel))
  return new Set(
    choicesFor(panelContent(node.panel))
      .flat()
      .filter(
        (content) =>
          contentKey(content) !== current &&
          !allowed(() => setPanelContent(layout, panelId, content)),
      )
      .map(contentKey),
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
