import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  OPEN_PLANNER,
  PHONE_JOURNAL,
  layoutOf,
  setSplitSizes,
  type Layout,
  type LayoutNode,
} from './layout.ts'
import { addDrawer } from './drawers.ts'
import { arrangeGroup, setWeekStrip } from './layoutEdit.ts'
import {
  DEFAULT_LAYOUTS,
  MAX_CUSTOM_LAYOUTS,
  MAX_LAYOUT_NAME,
  OPEN_PLANNER_ID,
  PHONE_JOURNAL_ID,
  PRESETS,
  activeLayout,
  adoptLegacyLayout,
  allLayouts,
  canAddLayout,
  copyName,
  deleteLayout,
  duplicateLayout,
  layoutsFor,
  nextLayoutName,
  renameLayout,
  resizeDrawer,
  resizeLayout,
  saveEditedLayout,
  selectLayout,
  type Layouts,
} from './layouts.ts'

const note = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

const split = (id: string, ...children: [LayoutNode, number][]): LayoutNode => ({
  type: 'split',
  id,
  direction: 'column',
  children: children.map(([node, size]) => ({ node, size })),
})

const DAY_ONLY = layoutOf(note('day', 'day', 0))
const TWO_DAYS = layoutOf(split('days', [note('d0', 'day', 0), 0.5], [note('d1', 'day', 1), 0.5]))
const THREE_DAYS = layoutOf(
  split(
    'days',
    [note('d0', 'day', 0), 0.4],
    [note('d1', 'day', 1), 0.3],
    [note('d2', 'day', 2), 0.3],
  ),
)

/** The first id `layouts` has no layout for. */
const freeId = (layouts: Layouts) => {
  let number = 1
  while (layouts.custom.some(({ id }) => id === `custom-${String(number)}`)) number++
  return `custom-${String(number)}`
}

type Edit = Parameters<typeof saveEditedLayout>[1]
const saveEdited = (layouts: Layouts, edit: Omit<Edit, 'newId'> & { newId?: string }) =>
  saveEditedLayout(layouts, { newId: freeId(layouts), ...edit })

/** Names in the order the layout list shows them. */
const desktopNames = (layouts: Layouts) => layoutsFor(layouts, 'desktop').map((l) => l.name)

/** Saves `tree` as a new layout and returns the result with the new layout's id. */
const create = (layouts: Layouts, tree: Layout) => {
  const next = saveEdited(layouts, { editing: undefined, layout: tree, screen: 'desktop' })
  return { layouts: next, id: activeLayout(next, 'desktop').id }
}

describe('presets', () => {
  it('offers Open planner on the desktop and Phone journal on the phone, active at first', () => {
    expect(PRESETS.map((p) => p.name)).toEqual(['Open planner', 'Phone journal'])
    expect(allLayouts(DEFAULT_LAYOUTS)).toEqual([
      { id: OPEN_PLANNER_ID, name: 'Open planner', preset: true, layout: OPEN_PLANNER },
      { id: PHONE_JOURNAL_ID, name: 'Phone journal', preset: true, layout: PHONE_JOURNAL },
    ])
    expect(activeLayout(DEFAULT_LAYOUTS, 'desktop').id).toBe(OPEN_PLANNER_ID)
    expect(activeLayout(DEFAULT_LAYOUTS, 'phone').id).toBe(PHONE_JOURNAL_ID)
  })

  it('shows Phone journal on the phone whatever the desktop shows', () => {
    const { layouts } = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const byHand = { ...layouts, active: { ...layouts.active, phone: layouts.active.desktop } }

    expect(activeLayout(DEFAULT_LAYOUTS, 'phone').id).toBe(PHONE_JOURNAL_ID)
    expect(activeLayout(layouts, 'phone').id).toBe(PHONE_JOURNAL_ID)
    expect(activeLayout(byHand, 'phone').id).toBe(PHONE_JOURNAL_ID)
  })

  it('offers the phone only phone presets, and the desktop no phone preset', () => {
    const { layouts } = create(DEFAULT_LAYOUTS, DAY_ONLY)

    expect(layoutsFor(DEFAULT_LAYOUTS, 'phone').map((l) => l.id)).toEqual([PHONE_JOURNAL_ID])
    expect(layoutsFor(layouts, 'phone').map((l) => l.id)).toEqual([PHONE_JOURNAL_ID])
    expect(layoutsFor(layouts, 'desktop').map((l) => l.id)).toEqual([
      OPEN_PLANNER_ID,
      layouts.custom[0]?.id,
    ])
    expect(selectLayout(layouts, 'phone', OPEN_PLANNER_ID)).toBe(layouts)
    expect(selectLayout(layouts, 'desktop', PHONE_JOURNAL_ID)).toBe(layouts)
    // The phone never writes its own choice: the previous release rejects an id it does not know.
    expect(selectLayout(layouts, 'phone', PHONE_JOURNAL_ID)).toBe(layouts)
  })

  it('keeps the phone setting as stored', () => {
    expect(DEFAULT_LAYOUTS.active.phone).toBe(OPEN_PLANNER_ID)
  })

  it('cannot be renamed or deleted', () => {
    expect(renameLayout(DEFAULT_LAYOUTS, OPEN_PLANNER_ID, 'Mine')).toEqual(DEFAULT_LAYOUTS)
    expect(deleteLayout(DEFAULT_LAYOUTS, OPEN_PLANNER_ID)).toEqual(DEFAULT_LAYOUTS)
  })

  it('keeps the splitter sizes chosen for it, without changing the preset', () => {
    const resized = resizeLayout(DEFAULT_LAYOUTS, OPEN_PLANNER_ID, 'pages', [0.3, 0.7])

    expect(activeLayout(resized, 'desktop').layout).toEqual(
      setSplitSizes(OPEN_PLANNER, 'pages', [0.3, 0.7]),
    )
    expect(PRESETS[0]?.layout).toEqual(OPEN_PLANNER)
  })

  it('ignores stored sizes that no longer fit the preset', () => {
    const layouts: Layouts = {
      ...DEFAULT_LAYOUTS,
      presetSizes: { [OPEN_PLANNER_ID]: { gone: [0.5, 0.5], pages: [0.2, 0.3, 0.5] } },
    }

    expect(activeLayout(layouts, 'desktop').layout).toEqual(OPEN_PLANNER)
  })

  it('saves an edited preset as a new custom layout, leaving the preset as it was', () => {
    const layouts = saveEdited(DEFAULT_LAYOUTS, {
      editing: OPEN_PLANNER_ID,
      layout: DAY_ONLY,
      screen: 'desktop',
    })

    expect(desktopNames(layouts)).toEqual(['Open planner', 'Open planner copy'])
    expect(activeLayout(layouts, 'desktop')).toMatchObject({
      name: 'Open planner copy',
      preset: false,
      layout: DAY_ONLY,
    })
    expect(allLayouts(layouts)[0]?.layout).toEqual(OPEN_PLANNER)
  })

  it('names the copy of a preset after it when no name is given', () => {
    const edit = { editing: OPEN_PLANNER_ID, layout: DAY_ONLY, screen: 'desktop' } as const
    const once = saveEdited(DEFAULT_LAYOUTS, { ...edit, name: '  ' })

    expect(desktopNames(saveEdited(once, edit))).toEqual([
      'Open planner',
      'Open planner copy',
      'Open planner copy 2',
    ])
  })

  // "Duplicate and edit": the copy is made even when nothing was changed.
  it('duplicates a preset saved unchanged', () => {
    const resized = resizeLayout(DEFAULT_LAYOUTS, OPEN_PLANNER_ID, 'pages', [0.3, 0.7])
    const saved = saveEdited(resized, {
      editing: OPEN_PLANNER_ID,
      layout: activeLayout(resized, 'desktop').layout,
      screen: 'desktop',
    })

    expect(desktopNames(saved)).toEqual(['Open planner', 'Open planner copy'])
    expect(activeLayout(saved, 'desktop').layout).toEqual(activeLayout(resized, 'desktop').layout)
  })
})

describe('custom layouts', () => {
  it('are named "Custom layout 1", "Custom layout 2", … and listed after the presets', () => {
    const first = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const second = create(first.layouts, TWO_DAYS)

    expect(desktopNames(second.layouts)).toEqual([
      'Open planner',
      'Custom layout 1',
      'Custom layout 2',
    ])
    expect(first.id).not.toBe(second.id)
    expect(activeLayout(second.layouts, 'desktop').id).toBe(second.id)
  })

  it('are numbered one past the highest number in a name', () => {
    const one = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const two = create(one.layouts, TWO_DAYS)
    const withoutFirst = create(deleteLayout(two.layouts, one.id), DAY_ONLY)

    expect(desktopNames(withoutFirst.layouts)).toEqual([
      'Open planner',
      'Custom layout 2',
      'Custom layout 3',
    ])
    const renamed = renameLayout(deleteLayout(two.layouts, one.id), two.id, 'Mornings')
    expect(desktopNames(create(renamed, DAY_ONLY).layouts)).toEqual([
      'Open planner',
      'Mornings',
      'Custom layout 1',
    ])
  })

  it('get the id given for them', () => {
    const layouts = saveEdited(DEFAULT_LAYOUTS, {
      editing: undefined,
      newId: 'new',
      layout: DAY_ONLY,
      screen: 'desktop',
    })

    expect(layouts.custom.map(({ id }) => id)).toEqual(['new'])
    expect(layouts.active.desktop).toBe('new')
  })

  // The first save was stored without an answer to say so.
  it.each([
    ['made from scratch', undefined, 'Custom layout 1'],
    ['made of a preset', OPEN_PLANNER_ID, 'Open planner copy'],
    ['of a custom one deleted meanwhile', 'gone', 'Custom layout 1'],
  ])('are changed in place when saved again: one %s', (_which, editing, name) => {
    const edit = { editing, newId: 'new', screen: 'desktop' } as const
    const once = saveEdited(DEFAULT_LAYOUTS, { ...edit, layout: DAY_ONLY })

    expect(saveEdited(once, { ...edit, layout: TWO_DAYS }).custom).toEqual([
      { id: 'new', name, layout: TWO_DAYS },
    ])
  })

  it('are edited in place, keeping their name', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const edited = saveEdited(renameLayout(layouts, id, 'Mornings'), {
      editing: id,
      layout: TWO_DAYS,
      screen: 'desktop',
    })

    expect(desktopNames(edited)).toEqual(['Open planner', 'Mornings'])
    expect(activeLayout(edited, 'desktop')).toMatchObject({ id, layout: TWO_DAYS })
  })

  it('take the name given in the editor, trimmed', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const edit = { layout: TWO_DAYS, screen: 'desktop' as const }

    expect(desktopNames(saveEdited(layouts, { ...edit, editing: id, name: ' Mornings ' }))).toEqual(
      ['Open planner', 'Mornings'],
    )
    expect(
      desktopNames(saveEdited(layouts, { ...edit, editing: OPEN_PLANNER_ID, name: 'Evenings' })),
    ).toEqual(['Open planner', 'Custom layout 1', 'Evenings'])
    // A blank name keeps the one the layout has, or would get.
    expect(desktopNames(saveEdited(layouts, { ...edit, editing: id, name: '  ' }))).toEqual(
      desktopNames(layouts),
    )
    expect(desktopNames(saveEdited(layouts, { ...edit, editing: undefined, name: '' }))).toEqual([
      'Open planner',
      'Custom layout 1',
      'Custom layout 2',
    ])
  })

  it('suggest the name a new layout would get', () => {
    expect(nextLayoutName(DEFAULT_LAYOUTS)).toBe('Custom layout 1')
    expect(nextLayoutName(create(DEFAULT_LAYOUTS, DAY_ONLY).layouts)).toBe('Custom layout 2')
  })

  it('keep their own splitter sizes', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, TWO_DAYS)
    const resized = resizeLayout(layouts, id, 'days', [0.8, 0.2])
    const back = selectLayout(selectLayout(resized, 'desktop', OPEN_PLANNER_ID), 'desktop', id)

    expect(activeLayout(back, 'desktop').layout).toEqual(
      setSplitSizes(TWO_DAYS, 'days', [0.8, 0.2]),
    )
  })

  it('are renamed, trimmed, and keep their name when the new one is blank', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, DAY_ONLY)

    expect(desktopNames(renameLayout(layouts, id, '  Mornings '))).toContain('Mornings')
    expect(renameLayout(layouts, id, '   ')).toEqual(layouts)
  })

  it('switch the screens showing a deleted layout to the default one', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const deleted = deleteLayout(layouts, id)

    expect(desktopNames(deleted)).toEqual(['Open planner'])
    expect(activeLayout(deleted, 'desktop').id).toBe(OPEN_PLANNER_ID)
    // Settings stored by an older release can have the phone on a custom layout.
    const phoneOnIt = { ...layouts, active: { ...layouts.active, phone: id } }
    expect(deleteLayout(phoneOnIt, id).active.phone).toBe(OPEN_PLANNER_ID)
  })

  it('leave the active layout alone when another one is deleted', () => {
    const one = create(DEFAULT_LAYOUTS, DAY_ONLY)
    const two = create(one.layouts, TWO_DAYS)

    expect(activeLayout(deleteLayout(two.layouts, one.id), 'desktop').id).toBe(two.id)
  })
})

describe('active layout per screen', () => {
  it('is chosen separately for the desktop and the phone', () => {
    const { layouts, id } = create(DEFAULT_LAYOUTS, DAY_ONLY)

    expect(activeLayout(layouts, 'desktop').id).toBe(id)
    expect(activeLayout(layouts, 'phone').id).toBe(PHONE_JOURNAL_ID)
    const back = selectLayout(layouts, 'desktop', OPEN_PLANNER_ID)
    expect(activeLayout(back, 'desktop').id).toBe(OPEN_PLANNER_ID)
    expect(activeLayout(back, 'phone').id).toBe(PHONE_JOURNAL_ID)
  })

  it('ignores a choice of a layout that does not exist', () => {
    expect(selectLayout(DEFAULT_LAYOUTS, 'desktop', 'nope')).toEqual(DEFAULT_LAYOUTS)
  })
})

describe('a single layout saved by the previous release', () => {
  it('is Open planner when it is the default one', () => {
    expect(adoptLegacyLayout(DEFAULT_LAYOUTS, OPEN_PLANNER)).toEqual(DEFAULT_LAYOUTS)
  })

  it('keeps its sizes on Open planner when only the splitter moved', () => {
    const resized = setSplitSizes(OPEN_PLANNER, 'pages', [0.3, 0.7])
    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, resized)

    expect(desktopNames(layouts)).toEqual(['Open planner'])
    expect(activeLayout(layouts, 'desktop').layout).toEqual(resized)
  })

  it('becomes "Custom layout 1", active on the desktop, when it was edited', () => {
    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, DAY_ONLY)

    expect(desktopNames(layouts)).toEqual(['Open planner', 'Custom layout 1'])
    expect(activeLayout(layouts, 'desktop').layout).toEqual(DAY_ONLY)
    expect(activeLayout(layouts, 'phone').id).toBe(PHONE_JOURNAL_ID)
  })

  it('tells a layout without the week strip from Open planner, which has it', () => {
    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, setWeekStrip(OPEN_PLANNER, false))

    expect(desktopNames(layouts)).toEqual(['Open planner', 'Custom layout 1'])
    expect(activeLayout(layouts, 'desktop').layout).toEqual(setWeekStrip(OPEN_PLANNER, false))
  })

  it('tells a split from an accordion with the same pages', () => {
    const folded = arrangeGroup(OPEN_PLANNER, 'pages', { type: 'accordion', direction: 'row' })

    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, folded)

    expect(desktopNames(layouts)).toEqual(['Open planner', 'Custom layout 1'])
    expect(activeLayout(layouts, 'desktop').layout).toEqual(folded)
  })

  it('tells a notes browser from a calendar in its place', () => {
    const withPanel = (type: 'calendar' | 'notesBrowser') =>
      layoutOf(
        split(
          'pages',
          [{ type: 'panel', id: 'p', panel: { type } }, 0.5],
          [note('day', 'day', 0), 0.5],
        ),
      )
    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, withPanel('notesBrowser'))
    expect(adoptLegacyLayout(layouts, withPanel('notesBrowser'))).toEqual(layouts)

    const both = adoptLegacyLayout(layouts, withPanel('calendar'))

    expect(desktopNames(both)).toEqual(['Open planner', 'Custom layout 1', 'Custom layout 2'])
    expect(activeLayout(both, 'desktop').layout).toEqual(withPanel('calendar'))
  })

  it('tells a pinned note from another one in its place', () => {
    const pinning = (noteKey: string) =>
      layoutOf(
        split(
          'pages',
          [{ type: 'panel', id: 'p', panel: { type: 'pinnedNote', noteKey } }, 0.5],
          [note('day', 'day', 0), 0.5],
        ),
      )
    const layouts = adoptLegacyLayout(DEFAULT_LAYOUTS, pinning('root'))
    expect(adoptLegacyLayout(layouts, pinning('root'))).toEqual(layouts)

    const both = adoptLegacyLayout(layouts, pinning('plan'))

    expect(desktopNames(both)).toEqual(['Open planner', 'Custom layout 1', 'Custom layout 2'])
    expect(activeLayout(both, 'desktop').layout).toEqual(pinning('plan'))
  })

  it('duplicates a layout with a pinned note as it is', () => {
    const pinning = layoutOf(
      split(
        'pages',
        [{ type: 'panel', id: 'p', panel: { type: 'pinnedNote', noteKey: 'plan' } }, 0.5],
        [note('day', 'day', 0), 0.5],
      ),
    )
    const { layouts, id } = create(DEFAULT_LAYOUTS, pinning)

    expect(duplicateLayout(layouts, id, 'copy').custom.map(({ layout }) => layout)).toEqual([
      pinning,
      pinning,
    ])
  })

  it('duplicates a layout with a notes browser as it is', () => {
    const { layouts, id } = create(
      DEFAULT_LAYOUTS,
      layoutOf(
        split(
          'pages',
          [{ type: 'panel', id: 'b', panel: { type: 'notesBrowser' } }, 0.5],
          [note('day', 'day', 0), 0.5],
        ),
      ),
    )

    const [original, copy] = duplicateLayout(layouts, id, 'copy').custom

    expect(copy?.layout).toEqual(original?.layout)
    expect(JSON.stringify(copy?.layout)).toContain('"notesBrowser"')
  })

  it('never gets the id of a layout that still exists', () => {
    const one = adoptLegacyLayout(DEFAULT_LAYOUTS, DAY_ONLY)
    const two = adoptLegacyLayout(one, TWO_DAYS)
    const three = adoptLegacyLayout(deleteLayout(two, one.active.desktop), THREE_DAYS)

    expect(three.active.desktop).not.toBe(two.active.desktop)
  })

  // A tab still running the previous release saves the whole settings with one layout.
  describe('over named layouts', () => {
    const { layouts, id } = create(create(DEFAULT_LAYOUTS, DAY_ONLY).layouts, TWO_DAYS)

    it('changes nothing when it is the active layout as it is', () => {
      expect(adoptLegacyLayout(layouts, activeLayout(layouts, 'desktop').layout)).toEqual(layouts)
    })

    it('replaces the active custom layout, keeping the others', () => {
      const resized = setSplitSizes(TWO_DAYS, 'days', [0.7, 0.3])
      const adopted = adoptLegacyLayout(layouts, resized)

      expect(desktopNames(adopted)).toEqual(desktopNames(layouts))
      expect(activeLayout(adopted, 'desktop')).toMatchObject({ id, layout: resized })
    })

    it('switches back to Open planner when it was reset to it', () => {
      const adopted = adoptLegacyLayout(
        selectLayout(layouts, 'desktop', OPEN_PLANNER_ID),
        setSplitSizes(OPEN_PLANNER, 'pages', [0.6, 0.4]),
      )

      expect(desktopNames(adopted)).toEqual(desktopNames(layouts))
      expect(activeLayout(adopted, 'desktop').layout).toEqual(
        setSplitSizes(OPEN_PLANNER, 'pages', [0.6, 0.4]),
      )
    })

    it('becomes a new custom layout when Open planner was active and got edited', () => {
      const adopted = adoptLegacyLayout(
        selectLayout(layouts, 'desktop', OPEN_PLANNER_ID),
        THREE_DAYS,
      )

      expect(desktopNames(adopted)).toEqual([...desktopNames(layouts), 'Custom layout 3'])
      expect(activeLayout(adopted, 'desktop').layout).toEqual(THREE_DAYS)
    })

    // The tab may show a layout another tab has switched away from since.
    it('resizes the layout it shows, not the active one, when another one is active', () => {
      const dayOnlyActive = selectLayout(
        layouts,
        'desktop',
        layoutsFor(layouts, 'desktop')[1]?.id ?? '',
      )
      const resized = setSplitSizes(TWO_DAYS, 'days', [0.7, 0.3])

      const adopted = adoptLegacyLayout(dayOnlyActive, resized)

      expect(desktopNames(adopted)).toEqual(desktopNames(layouts))
      expect(activeLayout(adopted, 'desktop').layout).toEqual(DAY_ONLY)
      expect(allLayouts(adopted).find((l) => l.id === id)?.layout).toEqual(resized)
    })

    it('becomes a new custom layout when it was edited, keeping the active one as it is', () => {
      const adopted = adoptLegacyLayout(layouts, THREE_DAYS)

      expect(desktopNames(adopted)).toEqual([...desktopNames(layouts), 'Custom layout 3'])
      expect(allLayouts(adopted).find((l) => l.id === id)?.layout).toEqual(TWO_DAYS)
      expect(activeLayout(adopted, 'desktop').layout).toEqual(THREE_DAYS)
    })

    it('is dropped when there is no room for another layout', () => {
      const full = fill(layouts)

      expect(adoptLegacyLayout(full, THREE_DAYS)).toEqual(full)
    })
  })
})

/** `layouts` with as many custom layouts as can be kept. */
function fill(layouts: Layouts): Layouts {
  let full = layouts
  while (canAddLayout(full)) full = create(full, DAY_ONLY).layouts
  return full
}

describe('the number of custom layouts', () => {
  it(`is at most ${String(MAX_CUSTOM_LAYOUTS)}`, () => {
    const full = fill(DEFAULT_LAYOUTS)

    expect(full.custom).toHaveLength(MAX_CUSTOM_LAYOUTS)
    expect(canAddLayout(full)).toBe(false)
  })

  it('leaves the layouts as they are when one more is saved, keeping every name', () => {
    const full = renameLayout(
      fill(DEFAULT_LAYOUTS),
      `custom-${String(MAX_CUSTOM_LAYOUTS)}`,
      'Mornings',
    )

    expect(
      saveEdited(full, {
        editing: undefined,
        layout: TWO_DAYS,
        screen: 'desktop',
        name: 'Evenings',
      }),
    ).toEqual(full)
    expect(
      saveEdited(full, { editing: OPEN_PLANNER_ID, layout: TWO_DAYS, screen: 'desktop' }),
    ).toEqual(full)
  })

  it('still lets a custom layout be edited when there is no room for another', () => {
    const full = fill(DEFAULT_LAYOUTS)
    const { id } = activeLayout(full, 'desktop')

    const edited = saveEdited(full, { editing: id, layout: TWO_DAYS, screen: 'desktop' })

    expect(activeLayout(edited, 'desktop')).toMatchObject({ id, layout: TWO_DAYS })
  })
})

describe('any sequence of changes', () => {
  interface Step {
    op: 'create' | 'editPreset' | 'select' | 'delete' | 'rename' | 'edit' | 'adopt'
    /** Which layout of the list the step acts on. */
    pick: number
    tree: Layout
    name: string
  }

  const step: fc.Arbitrary<Step> = fc.record({
    op: fc.constantFrom('create', 'editPreset', 'select', 'delete', 'rename', 'edit', 'adopt'),
    pick: fc.nat(),
    tree: fc.constantFrom(DAY_ONLY, TWO_DAYS, THREE_DAYS, OPEN_PLANNER),
    name: fc.string(),
  })

  const apply = (layouts: Layouts, s: Step): Layouts => {
    if (s.op === 'create') return create(layouts, s.tree).layouts
    if (s.op === 'adopt') return adoptLegacyLayout(layouts, s.tree)
    if (s.op === 'editPreset') {
      return saveEdited(layouts, {
        editing: OPEN_PLANNER_ID,
        layout: s.tree,
        screen: 'desktop',
      })
    }
    const all = allLayouts(layouts)
    const id = all[s.pick % all.length]?.id ?? OPEN_PLANNER_ID
    switch (s.op) {
      case 'select':
        return selectLayout(layouts, s.pick % 2 === 0 ? 'desktop' : 'phone', id)
      case 'delete':
        return deleteLayout(layouts, id)
      case 'rename':
        return renameLayout(layouts, id, s.name)
      case 'edit':
        return saveEdited(layouts, { editing: id, layout: s.tree, screen: 'desktop' })
    }
  }

  it('keeps the presets, unique ids and an existing layout active on every screen', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
        const layouts = steps.reduce(apply, DEFAULT_LAYOUTS)
        const all = allLayouts(layouts)
        const ids = all.map((l) => l.id)
        expect(new Set(ids).size).toBe(ids.length)
        expect(all.filter((l) => l.preset).map((l) => l.layout)).toEqual([
          OPEN_PLANNER,
          PHONE_JOURNAL,
        ])
        expect(all.every((l) => l.name.trim() !== '')).toBe(true)
        expect(ids).toContain(layouts.active.desktop)
        expect(ids).toContain(layouts.active.phone)
      }),
    )
  })
})

describe('layouts with drawers', () => {
  const withLeft = (size: number, closeOnBlur = true) =>
    layoutOf(note('m', 'day', 0), { left: { node: note('l', 'day', 1), size, closeOnBlur } })

  it('keeps the sizes of splits inside drawers as preset sizes would', () => {
    const base = layoutOf(note('m', 'day', 0), {
      left: {
        node: split('side', [note('l0', 'day', 1), 0.5], [note('l1', 'day', 2), 0.5]),
        size: 0.3,
        closeOnBlur: true,
      },
    })
    const { layouts, id } = create(DEFAULT_LAYOUTS, base)

    const resized = resizeLayout(layouts, id, 'side', [3, 1])

    expect(activeLayout(resized, 'desktop').layout.drawers.left?.node).toMatchObject({
      children: [{ size: 0.75 }, { size: 0.25 }],
    })
  })

  it('tells layouts apart by their drawers when adopting a layout from the previous release', () => {
    const { layouts } = create(DEFAULT_LAYOUTS, withLeft(0.3))

    const adopted = adoptLegacyLayout(layouts, layoutOf(note('m', 'day', 0)))

    expect(desktopNames(adopted)).toEqual(['Open planner', 'Custom layout 1', 'Custom layout 2'])
  })
})

describe('resizing a drawer', () => {
  const withDrawer: Layouts = {
    ...DEFAULT_LAYOUTS,
    custom: [{ id: 'custom-1', name: 'Mine', layout: addDrawer(OPEN_PLANNER, 'left') }],
  }

  it('saves the drawer size of a custom layout', () => {
    const resized = resizeDrawer(withDrawer, 'custom-1', 'left', 0.2)

    expect(resized.custom[0]?.layout.drawers.left?.size).toBe(0.2)
  })

  it('never changes a preset, or a drawer that does not exist', () => {
    expect(resizeDrawer(withDrawer, OPEN_PLANNER_ID, 'left', 0.2)).toBe(withDrawer)
    expect(resizeDrawer(withDrawer, 'custom-1', 'right', 0.2)).toBe(withDrawer)
  })
})

describe('the name of a copy', () => {
  const named = (...names: string[]): Layouts => ({
    ...DEFAULT_LAYOUTS,
    custom: names.map((name, i) => ({ id: `custom-${String(i + 1)}`, name, layout: DAY_ONLY })),
  })

  it('adds "copy" to the name, then a number', () => {
    expect(copyName(DEFAULT_LAYOUTS, 'Open planner')).toBe('Open planner copy')
    expect(copyName(named('Open planner copy'), 'Open planner')).toBe('Open planner copy 2')
    expect(copyName(named('Open planner copy', 'Open planner copy 2'), 'Open planner')).toBe(
      'Open planner copy 3',
    )
    // The first free name.
    expect(copyName(named('Open planner copy 2'), 'Open planner')).toBe('Open planner copy')
  })

  it('shortens a long name to keep within the longest allowed', () => {
    const long = 'x'.repeat(MAX_LAYOUT_NAME)
    const first = copyName(DEFAULT_LAYOUTS, long)
    expect(first).toBe(`${'x'.repeat(MAX_LAYOUT_NAME - 5)} copy`)
    expect(copyName(named(first), long)).toBe(`${'x'.repeat(MAX_LAYOUT_NAME - 7)} copy 2`)
  })

  it('cuts no character in half, and leaves no double space', () => {
    const emoji = `${'x'.repeat(MAX_LAYOUT_NAME - 6)}\u{1F600}yyyy`
    expect(copyName(DEFAULT_LAYOUTS, emoji)).toBe(`${'x'.repeat(MAX_LAYOUT_NAME - 6)} copy`)
    const spaced = `${'x'.repeat(MAX_LAYOUT_NAME - 6)} yyyyy`
    expect(copyName(DEFAULT_LAYOUTS, spaced)).toBe(`${'x'.repeat(MAX_LAYOUT_NAME - 6)} copy`)
  })
})

describe('duplicating a layout', () => {
  const two = create(create(DEFAULT_LAYOUTS, DAY_ONLY).layouts, TWO_DAYS).layouts

  it('adds the copy after the original, and leaves the layout on show as it is', () => {
    const copied = duplicateLayout(two, 'custom-1', 'custom-3')

    expect(desktopNames(copied)).toEqual([
      'Open planner',
      'Custom layout 1',
      'Custom layout 1 copy',
      'Custom layout 2',
    ])
    expect(copied.custom[1]).toEqual({
      id: 'custom-3',
      name: 'Custom layout 1 copy',
      layout: copied.custom[0]?.layout,
    })
    expect(copied.active).toEqual(two.active)
  })

  it('copies a preset, with its chosen sizes, to the start of the custom layouts', () => {
    const resized = resizeLayout(two, OPEN_PLANNER_ID, 'pages', [0.6, 0.4])

    const copied = duplicateLayout(resized, OPEN_PLANNER_ID, 'copy')

    expect(desktopNames(copied)[1]).toBe('Open planner copy')
    expect(copied.custom[0]?.layout).toEqual(allLayouts(resized)[0]?.layout)
  })

  it('does nothing without room, or for a layout there is not', () => {
    const full: Layouts = {
      ...DEFAULT_LAYOUTS,
      custom: Array.from({ length: MAX_CUSTOM_LAYOUTS }, (_, i) => ({
        id: `custom-${String(i + 1)}`,
        name: `Layout ${String(i + 1)}`,
        layout: DAY_ONLY,
      })),
    }
    expect(duplicateLayout(full, 'custom-1', 'copy')).toBe(full)
    expect(duplicateLayout(two, 'nothing', 'copy')).toBe(two)
  })
})
