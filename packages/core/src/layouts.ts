import {
  DRAWER_EDGES,
  OPEN_PLANNER,
  PHONE_JOURNAL,
  setSplitSizes,
  treesOf,
  type Edge,
  type Layout,
  type LayoutNode,
  type Panel,
} from './layout.ts'
import { setDrawerSize } from './drawers.ts'
import { contentKey, panelContent } from './layoutEdit.ts'

/**
 * The layouts a user keeps (ADR 0005): the presets, which never change, and their own custom
 * layouts, with the one each type of screen shows. Every operation is a pure function that keeps
 * the active layouts pointing at layouts that exist.
 */

export type Screen = 'desktop' | 'phone'

export interface CustomLayout {
  id: string
  name: string
  layout: Layout
}

export interface Layouts {
  custom: CustomLayout[]
  /** The splitter sizes chosen for a preset: preset id → split id → sizes. */
  presetSizes: Record<string, Record<string, number[]>>
  active: Record<Screen, string>
}

export interface NamedLayout extends CustomLayout {
  preset: boolean
}

export const OPEN_PLANNER_ID = 'open-planner'

export const PHONE_JOURNAL_ID = 'phone-journal'

/** A layout that ships with the app, for one type of screen. */
export interface Preset extends CustomLayout {
  screen: Screen
}

export const PRESETS: readonly Preset[] = [
  { id: OPEN_PLANNER_ID, name: 'Open planner', layout: OPEN_PLANNER, screen: 'desktop' },
  { id: PHONE_JOURNAL_ID, name: 'Phone journal', layout: PHONE_JOURNAL, screen: 'phone' },
]

export const MAX_LAYOUT_NAME = 60

export const MAX_CUSTOM_LAYOUTS = 100

export const DEFAULT_LAYOUTS: Layouts = {
  custom: [],
  presetSizes: {},
  active: { desktop: OPEN_PLANNER_ID, phone: OPEN_PLANNER_ID },
}

/** Every layout as the list shows it: the presets with their chosen sizes, then custom ones. */
export function allLayouts(layouts: Layouts): NamedLayout[] {
  return [
    ...PRESETS.map(({ id, name, layout }) => ({
      id,
      name,
      preset: true,
      layout: withSizes(layout, layouts.presetSizes[id] ?? {}),
    })),
    ...layouts.custom.map((custom) => ({ ...custom, preset: false })),
  ]
}

/**
 * The layouts a screen can show: the desktop its presets, then the custom layouts; the phone only
 * its presets.
 */
export function layoutsFor(layouts: Layouts, screen: Screen): NamedLayout[] {
  const presetIds = PRESETS.filter((p) => p.screen === screen).map((p) => p.id)
  return allLayouts(layouts).filter((l) =>
    l.preset ? presetIds.includes(l.id) : screen === 'desktop',
  )
}

/** The layout `screen` shows; the first it offers if the chosen one is not among them. */
export function activeLayout(layouts: Layouts, screen: Screen): NamedLayout {
  const offered = layoutsFor(layouts, screen)
  return offered.find((l) => l.id === layouts.active[screen]) ?? (offered[0] as NamedLayout)
}

/**
 * Shows layout `id` on `screen`. The phone has no choice to make yet, and never writes its own:
 * the previous release rejects a stored id it does not know (ADR 0012).
 */
export function selectLayout(layouts: Layouts, screen: Screen, id: string): Layouts {
  if (screen === 'phone' || !layoutsFor(layouts, screen).some((l) => l.id === id)) return layouts
  return { ...layouts, active: { ...layouts.active, [screen]: id } }
}

/** Moves a splitter of layout `id`. Presets keep their arrangement, only the sizes are stored. */
export function resizeLayout(
  layouts: Layouts,
  id: string,
  splitId: string,
  sizes: number[],
): Layouts {
  const preset = allLayouts(layouts).find((l) => l.id === id && l.preset)
  if (preset !== undefined) {
    return {
      ...layouts,
      presetSizes: {
        ...layouts.presetSizes,
        [id]: sizesOf(setSplitSizes(preset.layout, splitId, sizes)),
      },
    }
  }
  return updateCustom(layouts, id, (c) => ({
    ...c,
    layout: setSplitSizes(c.layout, splitId, sizes),
  }))
}

/**
 * Sets the size of the drawer on `edge` of custom layout `id`. Presets have no drawers, so a
 * preset, or a layout without that drawer, is returned as it is.
 */
export function resizeDrawer(layouts: Layouts, id: string, edge: Edge, size: number): Layouts {
  const custom = layouts.custom.find((c) => c.id === id)
  if (custom?.layout.drawers[edge] === undefined) return layouts
  return updateCustom(layouts, id, (c) => ({ ...c, layout: setDrawerSize(c.layout, edge, size) }))
}

/**
 * The name for a copy of the layout called `name`: "X copy", then "X copy 2", with `name` cut
 * short when the whole would be too long.
 */
export function copyName(layouts: Layouts, name: string): string {
  const taken = new Set(allLayouts(layouts).map((l) => l.name))
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? ' copy' : ` copy ${String(number)}`
    const start = name
      .slice(0, MAX_LAYOUT_NAME - suffix.length)
      // Half of a character that takes two code units.
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
    if (!taken.has(start + suffix)) return start + suffix
  }
}

/**
 * Adds a copy of layout `id` after it, without showing it. A preset's copy comes first. `newId` is
 * the copy's: one never used before, as for `saveEditedLayout`.
 */
export function duplicateLayout(layouts: Layouts, id: string, newId: string): Layouts {
  const original = allLayouts(layouts).find((l) => l.id === id)
  if (original === undefined || !canAddLayout(layouts)) return layouts
  const after = layouts.custom.findIndex((c) => c.id === id) + 1
  const copy = {
    id: newId,
    name: copyName(layouts, original.name),
    layout: original.layout,
  }
  return { ...layouts, custom: layouts.custom.toSpliced(after, 0, copy) }
}

/**
 * Saves what the layout editor made, with the name typed there, and shows it on `screen`. A
 * custom layout is changed in place; a preset ("Duplicate and edit") or a layout made from
 * scratch (`editing: undefined`) becomes a new custom layout. A blank name keeps the name the
 * layout has, or would get: a preset's copy is named after it.
 *
 * `newId` is the id of the layout it makes, if any. It must never have been used, also not for a
 * layout deleted since: another device may still have that one (`mergeSettings`). Saving the same
 * edit again takes the same one, and changes the layout already made.
 */
export function saveEditedLayout(
  layouts: Layouts,
  {
    editing,
    newId,
    layout,
    screen,
    name = '',
  }: {
    editing: string | undefined
    newId: string
    layout: Layout
    screen: Screen
    name?: string
  },
): Layouts {
  const find = (id: string | undefined) => layouts.custom.find((c) => c.id === id)
  const original = find(editing) ?? find(newId)
  if (original === undefined && !canAddLayout(layouts)) return layouts
  const saved =
    original === undefined
      ? addCustom(layouts, newId, layout, screen)
      : selectLayout(
          updateCustom(layouts, original.id, (c) => ({ ...c, layout })),
          screen,
          original.id,
        )
  const preset = original === undefined ? PRESETS.find((p) => p.id === editing) : undefined
  const fallback = preset === undefined ? '' : copyName(layouts, preset.name)
  return renameLayout(saved, saved.active[screen], name.trim() === '' ? fallback : name)
}

/** Whether there is room for one more custom layout. */
export function canAddLayout(layouts: Layouts): boolean {
  return layouts.custom.length < MAX_CUSTOM_LAYOUTS
}

/** The name a new layout gets unless named otherwise: "Custom layout N". */
export function nextLayoutName(layouts: Layouts): string {
  const number = highest(
    layouts.custom.map((c) => c.name),
    /^Custom layout (\d+)$/,
  )
  return `Custom layout ${String(number + 1)}`
}

export function renameLayout(layouts: Layouts, id: string, name: string): Layouts {
  const trimmed = name.trim().slice(0, MAX_LAYOUT_NAME).trim()
  if (trimmed === '') return layouts
  return updateCustom(layouts, id, (c) => ({ ...c, name: trimmed }))
}

/** Deletes a custom layout; the screens that showed it show the default layout instead. */
export function deleteLayout(layouts: Layouts, id: string): Layouts {
  if (!layouts.custom.some((c) => c.id === id)) return layouts
  const fallback = (screen: Screen) =>
    layouts.active[screen] === id ? OPEN_PLANNER_ID : layouts.active[screen]
  return {
    ...layouts,
    custom: layouts.custom.filter((c) => c.id !== id),
    active: { desktop: fallback('desktop'), phone: fallback('phone') },
  }
}

/**
 * Takes in the single desktop layout the previous release saves (ADR 0012): settings stored
 * before named layouts existed, or saved by a tab still running that release. That tab may show
 * a layout that another tab has switched away from since, so the layout with the same arrangement
 * gets its sizes, the active one first; an arrangement no layout has becomes a new custom layout,
 * shown on the desktop (dropped when there is no room). No layout's arrangement is replaced.
 */
export function adoptLegacyLayout(layouts: Layouts, layout: Layout): Layouts {
  const active = activeLayout(layouts, 'desktop')
  const all = layoutsFor(layouts, 'desktop')
  const match = [active, ...all].find((l) => sameLayout(l.layout, layout, false))
  if (match === undefined) {
    if (!canAddLayout(layouts)) return layouts
    // Numbered, not random: each device that reads the same settings has to give it the same id.
    const number = highest(
      layouts.custom.map((c) => c.id),
      /^custom-(\d+)$/,
    )
    return addCustom(layouts, `custom-${String(number + 1)}`, layout, 'desktop')
  }
  if (sameLayout(match.layout, layout, true)) return layouts
  if (!match.preset) return updateCustom(layouts, match.id, (c) => ({ ...c, layout }))
  return {
    ...layouts,
    presetSizes: { ...layouts.presetSizes, [match.id]: sizesOf(layout) },
  }
}

function addCustom(layouts: Layouts, id: string, layout: Layout, screen: Screen): Layouts {
  const name = nextLayoutName(layouts)
  return selectLayout({ ...layouts, custom: [...layouts.custom, { id, name, layout }] }, screen, id)
}

/** The highest number `pattern` finds in `values`, or 0. */
function highest(values: string[], pattern: RegExp): number {
  return Math.max(0, ...values.map((v) => Number(pattern.exec(v)?.[1] ?? 0)))
}

function updateCustom(
  layouts: Layouts,
  id: string,
  update: (custom: CustomLayout) => CustomLayout,
): Layouts {
  return { ...layouts, custom: layouts.custom.map((c) => (c.id === id ? update(c) : c)) }
}

function sizesOf(layout: Layout): Record<string, number[]> {
  return Object.assign({}, ...treesOf(layout).map(sizesInNode)) as Record<string, number[]>
}

function sizesInNode(node: LayoutNode): Record<string, number[]> {
  if (node.type === 'panel') return {}
  return Object.assign(
    node.type === 'split' ? { [node.id]: node.children.map((c) => c.size) } : {},
    ...node.children.map((c) => sizesInNode(c.node)),
  ) as Record<string, number[]>
}

/** `layout` with the stored sizes that still fit it. */
function withSizes(layout: Layout, sizes: Record<string, number[]>): Layout {
  return Object.entries(sizes).reduce((result, [splitId, split]) => {
    try {
      return setSplitSizes(result, splitId, split)
    } catch {
      // Stored for a version of the preset that had other splits.
      return result
    }
  }, layout)
}

/** Whether two layouts show the same pages in the same arrangement, and optionally sizes. */
function sameLayout(a: Layout, b: Layout, compareSizes: boolean): boolean {
  return (
    a.weekStrip === b.weekStrip &&
    sameNode(a.main, b.main, compareSizes) &&
    DRAWER_EDGES.every((edge) => {
      const x = a.drawers[edge]
      const y = b.drawers[edge]
      if (x === undefined || y === undefined) return x === y
      return (
        x.closeOnBlur === y.closeOnBlur &&
        (!compareSizes || x.size === y.size) &&
        sameNode(x.node, y.node, compareSizes)
      )
    })
  )
}

function sameNode(a: LayoutNode, b: LayoutNode, compareSizes: boolean): boolean {
  if (a.id !== b.id) return false
  if (a.type === 'panel' || b.type === 'panel') {
    return a.type === 'panel' && b.type === 'panel' && samePanel(a.panel, b.panel)
  }
  return (
    a.type === b.type &&
    a.direction === b.direction &&
    a.children.length === b.children.length &&
    a.children.every((child, i) => {
      const other = b.children[i]
      return (
        other !== undefined &&
        (!compareSizes || child.size === other.size) &&
        sameNode(child.node, other.node, compareSizes)
      )
    })
  )
}

function samePanel(a: Panel, b: Panel): boolean {
  return contentKey(panelContent(a)) === contentKey(panelContent(b))
}
