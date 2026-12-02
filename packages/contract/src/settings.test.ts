import {
  DEFAULT_LAYOUTS,
  MAX_CUSTOM_LAYOUTS,
  OPEN_PLANNER,
  OPEN_PLANNER_ID,
  activeLayout,
  layoutOf,
  setSplitSizes,
  type Layout,
  type LayoutNode,
  type Layouts,
} from '@agendina/core'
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
    expect(DEFAULT_SETTINGS.layout).toEqual(OPEN_PLANNER.main)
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

  it('fills the single layout setting with the active desktop main area', () => {
    const drawers = {
      left: {
        node: { ...DAY_NODE, id: 'l', panel: { type: 'calendar' as const } },
        size: 0.3,
        closeOnBlur: true,
      },
    }
    const custom = { id: 'custom-1', name: 'Drawer', layout: layoutOf(DAY_NODE, drawers) }

    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layouts: withCustom(custom) })

    expect(settings.layout).toEqual(DAY_NODE)
  })

  it('keeps several named layouts and the active one per screen', () => {
    const layouts = withCustom(mornings)
    const settings = UserSettings.parse({ ...DEFAULT_SETTINGS, layout: DAY_NODE, layouts })

    expect(settings.layouts).toEqual(layouts)
    expect(activeLayout(settings.layouts, 'desktop').name).toBe('Mornings')
  })

  // The previous release reads only `layout` (ADR 0012).
  it('fills the single layout with the active desktop layout, whatever it was sent with', () => {
    const settings = UserSettings.parse({
      ...DEFAULT_SETTINGS,
      layout: OPEN_PLANNER.main,
      layouts: withCustom(mornings),
    })

    expect(settings.layout).toEqual(DAY_NODE)
  })

  it('reads settings saved before named layouts existed', () => {
    const resized = setSplitSizes(OPEN_PLANNER, 'pages', [0.3, 0.7])
    const before = { ...DEFAULT_SETTINGS, layout: resized.main, layouts: undefined }

    const settings = UserSettings.parse(before)

    expect(activeLayout(settings.layouts, 'desktop')).toMatchObject({
      id: OPEN_PLANNER_ID,
      layout: resized,
    })
    expect(settings.layout).toEqual(resized.main)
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

describe('SettingsUpdate', () => {
  // A tab still running the previous release saves settings without named layouts.
  it('accepts settings without named layouts, to merge with the stored ones', () => {
    const before = { ...DEFAULT_SETTINGS, layouts: undefined }

    expect(SettingsUpdate.parse(before).layouts).toBeUndefined()
  })
})
