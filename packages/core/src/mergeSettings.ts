import type { WeekRule } from './calendar.ts'
import { OPEN_PLANNER_ID, PRESETS, type Layouts } from './layouts.ts'

/** What of the settings is merged: all of them. */
export interface MergeableSettings {
  weekRule: WeekRule
  keymap: Record<string, string[]>
  layouts: Layouts
  linkedFrom: boolean
}

/**
 * The settings changed here (`mine`) and, since, on another device (`theirs`): each part, down to
 * one layout, as it was changed; where both changed it, as here. A layout made or changed on either
 * device stays, also when the other deleted it. An id stands for one layout for good: a new layout
 * with the id of a deleted one would be taken for that one, changed.
 *
 * `known` is what `mine` was made from, and after it what was sent from here without an answer: a
 * part of `theirs` that is like one of these was not changed elsewhere.
 */
export function mergeSettings(
  known: readonly [MergeableSettings, ...MergeableSettings[]],
  mine: MergeableSettings,
  theirs: MergeableSettings,
): MergeableSettings {
  const parts = <T>(of: (settings: MergeableSettings) => Record<string, T>) =>
    mergeParts(known.map(of), of(mine), of(theirs))
  return {
    weekRule: parts((settings) => ({ ...settings.weekRule })) as unknown as WeekRule,
    keymap: parts((settings) => settings.keymap),
    linkedFrom: parts(({ linkedFrom }) => ({ linkedFrom })).linkedFrom ?? mine.linkedFrom,
    layouts: mergeLayouts(
      known.map(({ layouts }) => layouts),
      mine.layouts,
      theirs.layouts,
    ),
  }
}

function mergeLayouts(known: readonly Layouts[], mine: Layouts, theirs: Layouts): Layouts {
  const byId = ({ custom }: Layouts) => Object.fromEntries(custom.map((c) => [c.id, c]))
  const merged = mergeParts(known.map(byId), byId(mine), byId(theirs))

  // In their order, each one made here after the one it follows here.
  const order = theirs.custom.map(({ id }) => id)
  mine.custom.forEach(({ id }, i) => {
    if (order.includes(id)) return
    const before = mine.custom[i - 1]?.id
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id)
  })
  const custom = order.flatMap((id) => merged[id] ?? [])

  const isThere = (id: string) => [...PRESETS, ...custom].some((layout) => layout.id === id)
  const active = mergeParts(
    known.map((layouts) => ({ ...layouts.active })),
    { ...mine.active },
    { ...theirs.active },
  )
  const shown = (screen: keyof Layouts['active']) =>
    [active[screen], theirs.active[screen], mine.active[screen]].find(
      (id) => id !== undefined && isThere(id),
    ) ?? OPEN_PLANNER_ID
  return {
    custom,
    presetSizes: mergeParts(
      known.map((layouts) => layouts.presetSizes),
      mine.presetSizes,
      theirs.presetSizes,
    ),
    active: { desktop: shown('desktop'), phone: shown('phone') },
  }
}

/** Each part of `mine` and `theirs`; one that is missing was deleted, or is not known there. */
function mergeParts<T>(
  known: readonly Readonly<Record<string, T>>[],
  mine: Readonly<Record<string, T>>,
  theirs: Readonly<Record<string, T>>,
): Record<string, T> {
  const merged: Record<string, T> = {}
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const [own, other] = [mine[key], theirs[key]]
    const isChangedElsewhere = !known.some((settings) => isSame(settings[key], other))
    const isChangedHere = !isSame(known[0]?.[key], own)
    // Where both changed it, what is there wins over a deletion.
    const part = isChangedElsewhere && (!isChangedHere || own === undefined) ? other : own
    if (part !== undefined) merged[key] = part
  }
  return merged
}

/** Whether two settings are the same as JSON, in whatever order their keys are. */
function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [x, y] = [a, b].map(
    (value) => new Map(Object.entries(value).filter(([, part]) => part !== undefined)),
  ) as [Map<string, unknown>, Map<string, unknown>]
  return x.size === y.size && [...x].every(([key, part]) => y.has(key) && isSame(part, y.get(key)))
}
