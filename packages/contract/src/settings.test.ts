import {
  DEFAULT_LAYOUTS,
  MAX_CUSTOM_LAYOUTS,
  OPEN_PLANNER,
  OPEN_PLANNER_ID,
  activeLayout,
  US_WEEK,
  layoutOf,
  setSplitSizes,
  type Layout,
  type LayoutNode,
  type Layouts,
} from '@agendina/core'
import { anyLegacyLayout } from '@agendina/core/testing'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SettingsUpdate, UserSettings } from './settings.ts'

const DAY_NODE: LayoutNode = {
  type: 'panel',
  id: 'd',
  panel: { type: 'note', kind: 'day', offset: 0 },
}
const DAY_ONLY: Layout = layoutOf(DAY_NODE)

const withCustom = (...custom: Layouts['custom']): Layouts => ({
  ...DEFAULT_LAYOUTS,
  custom,
  active: { desktop: custom[0]?.id ?? OPEN_PLANNER_ID, phone: OPEN_PLANNER_ID },
})

const mornings = { id: 'custom-1', name: 'Mornings', layout: DAY_ONLY }

describe('UserSettings', () => {
  it('starts with Open planner as the only layout, active everywhere', () => {
    expect(DEFAULT_SETTINGS.layouts).toEqual(DEFAULT_LAYOUTS)
  })

  it('accepts preset sizes for a split of more than six pages', () => {
    const pages = [0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125]
    const layouts = {
      ...DEFAULT_LAYOUTS,
      presetSizes: { 'open-planner': { pages } },
    }

    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layouts })

    expect(settings.layouts.presetSizes['open-planner']?.pages).toEqual(pages)
  })

  it('accepts preset sizes for Phone journal', () => {
    const layouts = {
      ...DEFAULT_LAYOUTS,
      presetSizes: { 'phone-journal': { 'phone-pages': [0.4, 0.6] } },
    }

    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layouts })

    expect(settings.layouts.presetSizes['phone-journal']?.['phone-pages']).toEqual([0.4, 0.6])
  })

  it('reads layouts with a notes browser beside those without one, each as it was', () => {
    const withBrowser: Layout = layoutOf({
      type: 'split',
      id: 'pages',
      direction: 'row',
      children: [
        { size: 0.5, node: { type: 'panel', id: 'b', panel: { type: 'notesBrowser' } } },
        { size: 0.5, node: DAY_NODE },
      ],
    })
    const layouts = withCustom(mornings, { id: 'custom-2', name: 'Notes', layout: withBrowser })

    for (const schema of [UserSettings, SettingsUpdate]) {
      expect(schema.parse({ ...DEFAULT_SETTINGS, layouts }).layouts).toEqual(layouts)
    }
  })

  // Whether the note exists is not checked: it can be deleted later, and nothing else may be lost.
  it('reads layouts with a pinned note, whatever has become of the note, each as it was', () => {
    const noteKey = '3f2a0000-0000-4000-8000-000000000001'
    const withPin: Layout = layoutOf({
      type: 'split',
      id: 'pages',
      direction: 'row',
      children: [
        { size: 0.5, node: { type: 'panel', id: 'p', panel: { type: 'pinnedNote', noteKey } } },
        { size: 0.5, node: DAY_NODE },
      ],
    })
    const layouts = withCustom(mornings, { id: 'custom-2', name: 'Plan', layout: withPin })

    for (const schema of [UserSettings, SettingsUpdate]) {
      expect(schema.parse({ ...DEFAULT_SETTINGS, layouts }).layouts).toEqual(layouts)
    }
  })

  it('keeps custom layouts saved before drawers', () => {
    const before = {
      ...DEFAULT_SETTINGS,
      layouts: {
        ...DEFAULT_LAYOUTS,
        custom: [{ id: 'custom-1', name: 'Mornings', layout: DAY_NODE }],
      },
    }

    const settings = UserSettings.parse(before)

    expect(settings.layouts.custom[0]?.layout.main).toEqual(DAY_NODE)
    expect(settings.layouts.custom[0]?.layout.drawers).toEqual({})
  })

  it('reads named layouts without the single layout, also one whose selected page is in a drawer', () => {
    const drawers = { left: { node: DAY_NODE, size: 0.3, closeOnBlur: true } }
    const main: LayoutNode = {
      type: 'panel',
      id: 'next',
      panel: { type: 'note', kind: 'week', offset: 1 },
    }
    const custom = { id: 'custom-1', name: 'Drawer', layout: layoutOf(main, drawers) }
    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layouts: withCustom(custom) })

    expect(activeLayout(settings.layouts, 'desktop').layout).toEqual(layoutOf(main, drawers))
    expect(settings).not.toHaveProperty('layout')
  })

  it('starts with the default layouts when settings have neither', () => {
    const neither = { ...DEFAULT_SETTINGS, layouts: undefined }

    expect(UserSettings.parse(neither).layouts).toEqual(DEFAULT_LAYOUTS)
  })

  it('keeps several named layouts and the active one per screen', () => {
    const layouts = withCustom(mornings)
    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layout: DAY_NODE, layouts })

    expect(settings.layouts).toEqual(layouts)
    expect(activeLayout(settings.layouts, 'desktop').name).toBe('Mornings')
  })

  it('keeps the named layouts when the single layout stored next to them is no longer valid', () => {
    const layouts = withCustom(mornings)
    const stale = { type: 'panel', id: 'd', panel: { type: 'note', kind: 'month', offset: 0 } }

    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layout: stale, layouts })

    expect(settings.layouts).toEqual(layouts)
    expect(settings).not.toHaveProperty('layout')
  })

  /** Settings as the previous release stored them, showing `layout`. */
  const stored = (layout: unknown) => ({
    weekRule: US_WEEK,
    keymap: { 'palette.open': ['Mod+KeyP'] },
    layouts: {
      ...DEFAULT_LAYOUTS,
      custom: [{ id: 'custom-1', name: 'Mine', layout }],
      active: { desktop: 'custom-1', phone: OPEN_PLANNER_ID },
    },
  })

  it('keeps the other settings when a stored layout has a top drawer', () => {
    const top = {
      node: { type: 'panel', id: 'w', panel: { type: 'note', kind: 'week', offset: 0 } },
      size: 0.3,
      closeOnBlur: false,
    }

    const settings = UserSettings.parse(stored({ main: DAY_NODE, drawers: { top } }))

    expect(settings.weekRule).toEqual(US_WEEK)
    expect(settings.keymap).toEqual({ 'palette.open': ['Mod+KeyP'] })
    expect(settings.layouts.custom[0]?.layout).toEqual({
      weekStrip: false,
      main: {
        type: 'split',
        id: 'split-1',
        direction: 'column',
        children: [
          { node: top.node, size: 0.3 },
          { node: DAY_NODE, size: 0.7 },
        ],
      },
      drawers: {},
    })
  })

  it('accepts every layout the previous release accepted', () => {
    fc.assert(
      fc.property(anyLegacyLayout({ valid: true }), (layout) => {
        // Without drawers, also as saved before them: the bare tree.
        const bare = Object.keys(layout.drawers).length === 0 ? [layout.main] : []
        for (const saved of [layout, ...bare]) {
          // As the database holds it.
          const value = JSON.parse(JSON.stringify(stored(saved))) as unknown

          const first = UserSettings.safeParse(value)

          expect(first.error?.issues).toBeUndefined()
          // What is written back reads the same.
          expect(UserSettings.parse(JSON.parse(JSON.stringify(first.data)))).toEqual(first.data)
        }
      }),
      { numRuns: 1000 },
    )
  })

  it('takes the week strip of a single layout stored before named layouts into the switch', () => {
    const layout = {
      type: 'split',
      id: 'planner',
      direction: 'column',
      children: [
        { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
        { size: 0.9, node: OPEN_PLANNER.main },
      ],
    }

    const settings = UserSettings.parse({ weekRule: US_WEEK, keymap: {}, layout })

    expect(settings.layouts).toEqual(DEFAULT_LAYOUTS)
  })

  it('reads settings saved before named layouts existed', () => {
    const resized = setSplitSizes(OPEN_PLANNER, 'pages', [0.3, 0.7])
    // The previous release's Open planner, with its week strip.
    const main = {
      type: 'split',
      id: 'planner',
      direction: 'column',
      children: [
        { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
        { size: 0.9, node: resized.main },
      ],
    }
    const before = { ...DEFAULT_SETTINGS, layout: main, layouts: undefined }

    const settings = UserSettings.parse(before)

    expect(activeLayout(settings.layouts, 'desktop')).toMatchObject({
      id: OPEN_PLANNER_ID,
      layout: resized,
    })
    expect(settings).not.toHaveProperty('layout')
  })

  it.each<[string, Layouts]>([
    [
      'an active layout that does not exist',
      { ...DEFAULT_LAYOUTS, active: { desktop: 'custom-9', phone: OPEN_PLANNER_ID } },
    ],
    ['two layouts with the same id', withCustom(mornings, { ...mornings, name: 'Evenings' })],
    ['a custom layout with the id of a preset', withCustom({ ...mornings, id: OPEN_PLANNER_ID })],
    ['a blank name', withCustom({ ...mornings, name: '  ' })],
    ['a name longer than 60 characters', withCustom({ ...mornings, name: 'x'.repeat(61) })],
    [
      'too many custom layouts',
      withCustom(
        ...Array.from({ length: MAX_CUSTOM_LAYOUTS + 1 }, (_, i) => ({
          ...mornings,
          id: `custom-${String(i)}`,
        })),
      ),
    ],
    [
      'a custom layout without a page to write in',
      withCustom({
        ...mornings,
        layout: layoutOf({
          type: 'panel',
          id: 'd',
          panel: { type: 'note', kind: 'day', offset: 1 },
        }),
      }),
    ],
  ])('rejects %s', (_, layouts) => {
    expect(UserSettings.safeParse({ ...DEFAULT_SETTINGS, layouts }).success).toBe(false)
  })
})

describe('the "Linked from" switch', () => {
  // As the previous release stores and sends them.
  const before = {
    ...DEFAULT_SETTINGS,
    weekRule: US_WEEK,
    keymap: { 'palette.open': ['Mod+KeyP'] },
    layouts: withCustom(mornings),
    linkedFrom: undefined,
  }

  it.each([
    ['stored', UserSettings],
    ['sent', SettingsUpdate],
  ])('is on in settings %s without it, which keep everything else', (_, schema) => {
    expect(schema.parse(before)).toEqual({ ...before, linkedFrom: true })
  })

  it.each([
    ['stored', UserSettings],
    ['sent', SettingsUpdate],
  ])('stays off in settings %s with it off', (_, schema) => {
    expect(schema.parse({ ...before, linkedFrom: false }).linkedFrom).toBe(false)
  })
})

describe('SettingsUpdate', () => {
  // The release before named layouts sent only the single `layout`; it is no longer supported.
  it('requires the named layouts, and drops a single layout sent with them', () => {
    const { layouts, ...without } = DEFAULT_SETTINGS

    expect(SettingsUpdate.safeParse({ ...without, layout: DAY_NODE }).success).toBe(false)
    expect(SettingsUpdate.parse({ ...without, layouts, layout: DAY_NODE })).not.toHaveProperty(
      'layout',
    )
  })
})
