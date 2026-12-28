import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ISO_WEEK } from './calendar.ts'
import { OPEN_PLANNER } from './layout.ts'
import { setWeekStrip } from './layoutEdit.ts'
import {
  DEFAULT_LAYOUTS,
  OPEN_PLANNER_ID,
  PRESETS,
  deleteLayout,
  duplicateLayout,
  renameLayout,
  resizeLayout,
  saveEditedLayout,
  selectLayout,
  type Layouts,
} from './layouts.ts'
import { mergeSettings, type MergeableSettings } from './mergeSettings.ts'

const START: MergeableSettings = {
  weekRule: ISO_WEEK,
  keymap: {},
  layouts: DEFAULT_LAYOUTS,
  linkedFrom: true,
}
const withLayouts = (layouts: Layouts, settings = START) => ({ ...settings, layouts })
/** `layouts` with a new layout called `name`, shown on the desktop. */
const add = (
  layouts: Layouts,
  name: string,
  newId = `custom-${String(layouts.custom.length + 1)}`,
) =>
  saveEditedLayout(layouts, {
    editing: undefined,
    newId,
    layout: OPEN_PLANNER,
    screen: 'desktop',
    name,
  })
const named = ({ layouts }: MergeableSettings) =>
  layouts.custom.map(({ id, name }) => `${id} ${name}`)
const merge = (base: MergeableSettings, mine: MergeableSettings, theirs: MergeableSettings) =>
  mergeSettings([base], mine, theirs)

describe('settings changed on two devices', () => {
  it('keeps a layout made elsewhere next to a switch flipped here', () => {
    const theirs = withLayouts(add(DEFAULT_LAYOUTS, 'Theirs'))

    expect(merge(START, { ...START, linkedFrom: false }, theirs)).toEqual({
      ...theirs,
      linkedFrom: false,
    })
  })

  it('keeps both changes to the rule of the week, and to the keys', () => {
    const mine = { ...START, weekRule: { ...ISO_WEEK, firstDay: 7 as const }, keymap: { a: ['x'] } }
    const theirs = {
      ...START,
      weekRule: { ...ISO_WEEK, minimalDays: 1 as const },
      keymap: { b: ['y'] },
    }

    expect(merge(START, mine, theirs)).toEqual({
      ...START,
      weekRule: { firstDay: 7, minimalDays: 1 },
      keymap: { a: ['x'], b: ['y'] },
    })
  })

  it('takes the change made here where both changed the same', () => {
    const [mine, theirs] = ([7, 6] as const).map((firstDay) => ({
      ...START,
      weekRule: { ...ISO_WEEK, firstDay },
    })) as [MergeableSettings, MergeableSettings]

    expect(merge(START, mine, theirs)).toEqual(mine)
  })

  it('keeps both layouts when each device made one', () => {
    const mine = withLayouts(add(DEFAULT_LAYOUTS, 'Mine', 'a'))
    const theirs = withLayouts(add(DEFAULT_LAYOUTS, 'Theirs', 'b'))

    const merged = merge(START, mine, theirs)

    expect(named(merged).sort()).toEqual(['a Mine', 'b Theirs'])
    // The one made here is still the one on show.
    expect(merged.layouts.active.desktop).toBe('a')
  })

  describe('with two layouts', () => {
    const two = withLayouts(add(add(DEFAULT_LAYOUTS, 'One'), 'Two'))
    const change = (layouts: (of: Layouts) => Layouts, of = two) =>
      withLayouts(layouts(of.layouts), of)

    it('puts a copy after the layout it was made of', () => {
      const mine = change((of) => duplicateLayout(of, 'custom-1', 'custom-3'))
      const theirs = change((of) => renameLayout(of, 'custom-2', 'Other'))

      expect(named(merge(two, mine, theirs))).toEqual([
        'custom-1 One',
        'custom-3 One copy',
        'custom-2 Other',
      ])
    })

    it('deletes what one device deleted and the other left as it was', () => {
      const deleted = change((of) => deleteLayout(of, 'custom-1'))
      const other = { ...two, linkedFrom: false }

      expect(named(merge(two, deleted, other))).toEqual(['custom-2 Two'])
      expect(named(merge(two, other, deleted))).toEqual(['custom-2 Two'])
    })

    it('keeps what one device deleted and the other changed', () => {
      const deleted = change((of) => deleteLayout(of, 'custom-1'))
      const renamed = change((of) => renameLayout(of, 'custom-1', 'Changed'))

      expect(named(merge(two, deleted, renamed))).toContain('custom-1 Changed')
      expect(named(merge(two, renamed, deleted))).toContain('custom-1 Changed')
    })

    it('never shows a layout that is no longer there', () => {
      const shown = change((of) => selectLayout(of, 'desktop', 'custom-1'))
      const deleted = change((of) => deleteLayout(of, 'custom-1'))
      const all = change((of) => deleteLayout(deleteLayout(of, 'custom-1'), 'custom-2'))

      expect(merge(two, shown, deleted).layouts.active.desktop).toBe('custom-2')
      expect(merge(two, deleted, shown).layouts.active.desktop).toBe('custom-2')
      expect(merge(two, shown, all).layouts.active.desktop).toBe(OPEN_PLANNER_ID)
    })

    it('keeps the sizes that each device gave a preset', () => {
      const preset = PRESETS[0]?.layout.main
      if (preset?.type !== 'split') throw new Error('Expected a preset with a splitter')
      const sizes = preset.children.map((_, i) => i + 2)
      const mine = change((of) => resizeLayout(of, OPEN_PLANNER_ID, preset.id, sizes))
      const theirs = change((of) => add(of, 'Three'))

      const merged = merge(two, mine, theirs)

      expect(merged.layouts.presetSizes).toEqual(mine.layouts.presetSizes)
      expect(named(merged)).toContain('custom-3 Three')
    })
  })

  it('takes back a change that was sent without an answer, when it had arrived', () => {
    const sent = { ...START, linkedFrom: false }

    expect(mergeSettings([START, sent], START, sent)).toEqual(START)
    // Another device's change stays: nothing like it was sent from here.
    const theirs = { ...sent, keymap: { b: ['y'] } }
    expect(mergeSettings([START, sent], START, theirs)).toEqual({ ...START, keymap: { b: ['y'] } })
  })

  it('adds a layout once when it was sent without an answer', () => {
    const sent = withLayouts(add(DEFAULT_LAYOUTS, 'Mine'))
    const since = withLayouts(renameLayout(sent.layouts, 'custom-1', 'Mine, renamed'))

    expect(named(mergeSettings([START, sent], since, sent))).toEqual(['custom-1 Mine, renamed'])
  })

  const step = fc.record({
    op: fc.constantFrom('add', 'copy', 'delete', 'rename', 'select', 'edit', 'switch', 'week'),
    pick: fc.nat({ max: 5 }),
    name: fc.constantFrom('A', 'B', 'C'),
  })
  const steps = fc.array(step, { maxLength: 6 })
  /** `start` after the steps of `device`, which gives each layout it makes an id of its own. */
  const after = (
    start: MergeableSettings,
    list: { op: string; pick: number; name: string }[],
    device: string,
    made = new Set<string>(),
  ) =>
    list.reduce<MergeableSettings>((settings, { op, pick, name }, i) => {
      const { layouts } = settings
      const id = layouts.custom[pick % Math.max(1, layouts.custom.length)]?.id ?? OPEN_PLANNER_ID
      if (op === 'switch') return { ...settings, linkedFrom: !settings.linkedFrom }
      if (op === 'week') {
        return { ...settings, weekRule: { ...ISO_WEEK, firstDay: pick % 2 === 0 ? 1 : 7 } }
      }
      const newId = `${device}-${String(i)}`
      const changes: Record<string, () => Layouts> = {
        add: () => add(layouts, name, newId),
        copy: () => duplicateLayout(layouts, id, newId),
        delete: () => deleteLayout(layouts, id),
        rename: () => renameLayout(layouts, id, name),
        select: () => selectLayout(layouts, 'desktop', id),
        edit: () =>
          saveEditedLayout(layouts, {
            editing: id,
            newId,
            layout: setWeekStrip(OPEN_PLANNER, pick % 2 === 0),
            screen: 'desktop',
          }),
      }
      const changed = changes[op]?.()
      const isNew = (one: { id: string }) => !layouts.custom.some((c) => c.id === one.id)
      for (const layout of changed?.custom.filter(isNew) ?? []) made.add(layout.id)
      return withLayouts(changed ?? layouts, settings)
    }, start)

  it('is what the one device has when the other changed nothing', () => {
    fc.assert(
      fc.property(steps, steps, (before, since) => {
        const base = after(START, before, 'before')
        const changed = after(base, since, 'since')
        expect(merge(base, changed, base)).toEqual(changed)
        expect(merge(base, base, changed)).toEqual(changed)
        expect(merge(base, changed, changed)).toEqual(changed)
      }),
    )
  })

  it('loses no layout made or changed on either device, and shows one that is there', () => {
    fc.assert(
      fc.property(steps, steps, steps, (before, here, elsewhere) => {
        const base = after(START, before, 'before')
        const madeThere = new Set<string>()
        const mine = after(base, here, 'here')
        const theirs = after(base, elsewhere, 'there', madeThere)
        const { custom, active } = merge(base, mine, theirs).layouts

        const text = (value: unknown) => JSON.stringify(value)
        const old = new Set(base.layouts.custom.map(text))
        const ids = custom.map(({ id }) => id)
        expect(new Set(ids).size).toBe(ids.length)
        expect([...ids, ...PRESETS.map(({ id }) => id)]).toContain(active.desktop)
        const whole = custom.map(({ name, layout }) => text({ name, layout }))
        for (const { id, name, layout } of theirs.layouts.custom) {
          const changedHereToo =
            !madeThere.has(id) && mine.layouts.custom.some((c) => c.id === id && !old.has(text(c)))
          if (old.has(text({ id, name, layout })) || changedHereToo) continue
          expect(whole).toContain(text({ name, layout }))
        }
        for (const { id, name, layout } of mine.layouts.custom) {
          if (old.has(text({ id, name, layout }))) continue
          expect(whole).toContain(text({ name, layout }))
        }
      }),
      { numRuns: 1000 },
    )
  })
})
