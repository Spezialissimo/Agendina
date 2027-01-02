import { DEFAULT_SETTINGS, MeResponse, SettingsResponse } from '@agendina/contract'
import {
  DEFAULT_LAYOUTS,
  OPEN_PLANNER,
  OPEN_PLANNER_ID,
  US_WEEK,
  activeLayout,
  layoutsFor,
  layoutOf,
  type LayoutNode,
  type Layouts,
} from '@agendina/core'
import { testDatabases } from '@agendina/db/testing'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../entitlements.ts'
import { PASSWORD, sessionCookie, useSignedInServer } from '../testing.ts'

const layout: LayoutNode = {
  type: 'split',
  id: 'pages',
  direction: 'row',
  children: [
    {
      size: 0.3,
      node: { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } },
    },
    {
      size: 0.7,
      node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
    },
  ],
}

/** The default settings, showing `main` as the one custom layout. */
const withCustomLayout = (main: unknown) => ({
  ...DEFAULT_SETTINGS,
  layouts: {
    ...DEFAULT_LAYOUTS,
    custom: [{ id: 'custom-1', name: 'Custom layout 1', layout: main }],
    active: { desktop: 'custom-1', phone: OPEN_PLANNER_ID },
  },
})

describe.each(testDatabases())('settings on $kind', ({ create }) => {
  const t = useSignedInServer(create)

  const getSettings = async (as = t.cookie) => {
    const res = await t.server.request('/api/settings', { cookie: as })
    expect(res.status).toBe(200)
    return SettingsResponse.parse(await res.json()).settings
  }
  const putSettings = (body: unknown, as = t.cookie) =>
    t.server.request('/api/settings', { method: 'PUT', cookie: as, body })

  it('returns the defaults until the user saves something', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('saves settings, normalizing key bindings', async () => {
    const res = await putSettings({
      weekRule: US_WEEK,
      keymap: { 'focus.nextDay': ['shift+mod+ArrowRight', 'Mod+KeyJ'], 'palette.open': [] },
      layouts: DEFAULT_LAYOUTS,
    })

    expect(res.status).toBe(200)
    expect(await getSettings()).toEqual({
      weekRule: US_WEEK,
      keymap: { 'focus.nextDay': ['Mod+Shift+ArrowRight', 'Mod+KeyJ'], 'palette.open': [] },
      layouts: DEFAULT_LAYOUTS,
      linkedFrom: true,
    })
  })

  it('saves "Linked from" turned off', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, linkedFrom: false })

    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, linkedFrom: false })
  })

  it('keeps every setting stored by the release before "Linked from", and turns that on', async () => {
    const before = {
      ...withCustomLayout(layoutOf(layout)),
      weekRule: US_WEEK,
      keymap: { 'palette.open': ['Mod+KeyP'] },
      linkedFrom: undefined,
    }
    await putSettings(DEFAULT_SETTINGS)
    await t.handle.db
      .updateTable('user_settings')
      .set({ value: JSON.stringify(before) })
      .execute()

    expect(await getSettings()).toEqual({ ...before, linkedFrom: true })
  })

  it('replaces previously saved settings', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
    await putSettings({ ...DEFAULT_SETTINGS, keymap: { 'palette.open': ['Mod+KeyP'] } })

    expect(await getSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      keymap: { 'palette.open': ['Mod+KeyP'] },
    })
  })

  it.each([
    [
      'a week starting on day 8',
      { ...DEFAULT_SETTINGS, weekRule: { firstDay: 8, minimalDays: 4 } },
    ],
    [
      'an invalid key binding',
      { ...DEFAULT_SETTINGS, keymap: { 'palette.open': ['Mod+Hyper+KeyP'] } },
    ],
    [
      'too many bindings for one command',
      { ...DEFAULT_SETTINGS, keymap: { x: Array(6).fill('Mod+KeyP') } },
    ],
    [
      'too many commands',
      {
        ...DEFAULT_SETTINGS,
        keymap: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`c${i}`, []])),
      },
    ],
    [
      'a layout with duplicate ids',
      withCustomLayout({
        ...layout,
        children: layout.children.map((c) => ({ ...c, node: { ...c.node, id: 'same' } })),
      }),
    ],
    [
      'a layout without a page to write in',
      withCustomLayout({
        type: 'panel',
        id: 'p',
        panel: { type: 'note', kind: 'day', offset: -1 },
      }),
    ],
    [
      'a layout with two editors for the same page',
      withCustomLayout({
        ...layout,
        children: layout.children.map((c) => ({
          ...c,
          node: { ...c.node, panel: { type: 'note', kind: 'day', offset: 0 } },
        })),
      }),
    ],
    ['a missing field', { weekRule: US_WEEK, keymap: {} }],
    // As the release before named layouts sent them.
    ['a single layout without named layouts', { weekRule: US_WEEK, keymap: {}, layout }],
  ])('rejects %s and keeps the previous settings', async (_, body) => {
    const res = await putSettings(body)

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_request' })
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS)
  })

  // Focus mode was removed: the previous release still sends and stores it (ADR 0012).
  it('accepts settings that still hold focus mode, without storing it', async () => {
    const res = await putSettings({
      ...DEFAULT_SETTINGS,
      weekRule: US_WEEK,
      focusMode: { enabled: false, idleMs: 5000 },
    })

    expect(res.status).toBe(200)
    const [row] = await t.handle.db.selectFrom('user_settings').select('value').execute()
    expect(JSON.parse(row?.value ?? '{}')).not.toHaveProperty('focusMode')
    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
  })

  it('loads stored settings that still hold focus mode, without it', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
    await t.handle.db
      .updateTable('user_settings')
      .set({
        value: JSON.stringify({
          ...DEFAULT_SETTINGS,
          weekRule: US_WEEK,
          focusMode: { enabled: false, idleMs: 5000 },
        }),
      })
      .execute()

    const settings = await getSettings()
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
    expect(settings).not.toHaveProperty('focusMode')
  })

  it('keeps settings saved before named layouts existed', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
    // Open planner as the previous release had it, with its week strip.
    const planner = {
      type: 'split',
      id: 'planner',
      direction: 'column',
      children: [
        { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
        { size: 0.9, node: OPEN_PLANNER.main },
      ],
    }
    const older = { weekRule: US_WEEK, keymap: {}, layout: planner }
    await t.handle.db
      .updateTable('user_settings')
      .set({ value: JSON.stringify(older) })
      .execute()

    expect(await getSettings()).toEqual({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
  })

  it('falls back to the defaults when stored settings are no longer valid', async () => {
    await putSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
    await t.handle.db
      .updateTable('user_settings')
      .set({ value: '{"weekRule":{"firstDay":9}}' })
      .execute()

    expect(await getSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps each user’s settings separate', async () => {
    await t.server.request('/api/admin/settings', {
      method: 'PUT',
      cookie: t.cookie,
      body: { signupOpen: true },
    })
    const other = await t.server.signup('other@example.com')

    await putSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })

    expect(await getSettings(other)).toEqual(DEFAULT_SETTINGS)
  })

  describe('named layouts', () => {
    const dayOnly: LayoutNode = {
      type: 'panel',
      id: 'd',
      panel: { type: 'note', kind: 'day', offset: 0 },
    }
    const layouts: Layouts = {
      custom: [
        { id: 'custom-1', name: 'Mornings', layout: layoutOf(dayOnly) },
        { id: 'custom-2', name: 'Custom layout 2', layout: layoutOf(layout) },
      ],
      presetSizes: { [OPEN_PLANNER_ID]: { pages: [0.6, 0.4] } },
      active: { desktop: 'custom-2', phone: 'custom-1' },
    }
    const desktopNames = (saved: Layouts) => layoutsFor(saved, 'desktop').map((l) => l.name)

    it('saves several layouts and the active one per screen', async () => {
      expect((await putSettings({ ...DEFAULT_SETTINGS, layouts })).status).toBe(200)

      const saved = await getSettings()
      expect(saved.layouts).toEqual(layouts)
      expect(saved).not.toHaveProperty('layout')
    })

    it('saves a layout whose only selected page is in a drawer', async () => {
      const next: LayoutNode = {
        type: 'panel',
        id: 'next',
        panel: { type: 'note', kind: 'week', offset: 1 },
      }
      const inDrawer = layoutOf(next, { left: { node: dayOnly, size: 0.3, closeOnBlur: true } })

      const res = await putSettings(withCustomLayout(inDrawer))

      expect(res.status).toBe(200)
      expect(activeLayout((await getSettings()).layouts, 'desktop').layout).toEqual(inDrawer)
    })

    it('shows the same active layout to every device', async () => {
      await putSettings({ ...DEFAULT_SETTINGS, layouts })
      const login = await t.server.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@example.com', password: PASSWORD },
      })
      const device = sessionCookie(login)

      expect(activeLayout((await getSettings(device)).layouts, 'desktop').name).toBe(
        'Custom layout 2',
      )
    })

    it('keeps every setting when a stored layout has a week strip and a top drawer', async () => {
      const me = MeResponse.parse(
        await (await t.server.request('/api/me', { cookie: t.cookie })).json(),
      )
      const week = { type: 'panel', id: 'week', panel: { type: 'note', kind: 'week', offset: 0 } }
      const old = {
        main: {
          type: 'split',
          id: 'planner',
          direction: 'column',
          children: [
            { size: 0.1, node: { type: 'panel', id: 'strip', panel: { type: 'weekStrip' } } },
            { size: 0.9, node: dayOnly },
          ],
        },
        drawers: { top: { node: week, size: 0.3, closeOnBlur: false } },
      }
      await t.handle.db
        .insertInto('user_settings')
        .values({
          user_id: me.user.id,
          value: JSON.stringify({
            ...withCustomLayout(old),
            weekRule: US_WEEK,
            keymap: { 'palette.open': ['Mod+KeyP'] },
          }),
          updated_at: '2026-12-01T00:00:00.000Z',
        })
        .execute()

      const saved = await getSettings()

      expect(saved.weekRule).toEqual(US_WEEK)
      expect(saved.keymap).toEqual({ 'palette.open': ['Mod+KeyP'] })
      const shown = activeLayout(saved.layouts, 'desktop').layout
      expect(shown.weekStrip).toBe(true)
      expect(shown.drawers).toEqual({})
      expect(shown.main).toMatchObject({
        type: 'split',
        direction: 'column',
        children: [{ node: { id: 'week' } }, { node: { id: dayOnly.id } }],
      })
    })

    it('reads a layout stored before named layouts existed as a custom layout', async () => {
      await putSettings(DEFAULT_SETTINGS)
      await t.handle.db
        .updateTable('user_settings')
        .set({
          value: JSON.stringify({ ...DEFAULT_SETTINGS, layouts: undefined, layout: dayOnly }),
        })
        .execute()

      const saved = await getSettings()
      expect(desktopNames(saved.layouts)).toEqual(['Open planner', 'Custom layout 1'])
      // No week strip in what was stored, so the switch is off.
      expect(activeLayout(saved.layouts, 'desktop').layout).toEqual(layoutOf(dayOnly, {}, false))
      expect(saved).not.toHaveProperty('layout')
    })

    it('reads settings stored by the release before drawers, with the single layout next to the named ones', async () => {
      const accordion: LayoutNode = {
        type: 'accordion',
        id: 'acc',
        direction: 'column',
        children: [
          { size: 0.5, node: dayOnly },
          {
            size: 0.5,
            node: { type: 'panel', id: 'w', panel: { type: 'note', kind: 'week', offset: 0 } },
          },
        ],
      }
      const keymap = { 'planner.nextDay': ['Mod+Shift+KeyJ'] }
      await putSettings(DEFAULT_SETTINGS)
      await t.handle.db
        .updateTable('user_settings')
        .set({
          value: JSON.stringify({
            weekRule: US_WEEK,
            keymap,
            focusMode: { enabled: true, idleMs: 1500 },
            layout,
            layouts: {
              custom: [{ id: 'custom-3', name: 'Stacked', layout: accordion }],
              presetSizes: {},
              active: { desktop: 'custom-3', phone: OPEN_PLANNER_ID },
            },
          }),
        })
        .execute()

      const saved = await getSettings()
      expect(saved.layouts.custom).toEqual([
        { id: 'custom-3', name: 'Stacked', layout: layoutOf(accordion, {}, false) },
      ])
      expect(saved.layouts.active).toEqual({ desktop: 'custom-3', phone: OPEN_PLANNER_ID })
      expect(saved.keymap).toEqual(keymap)
      expect(saved.weekRule).toEqual(US_WEEK)
      expect(saved).not.toHaveProperty('layout')
    })

    it.each<[string, Layouts]>([
      [
        'an active layout that does not exist',
        { ...layouts, active: { desktop: 'custom-9', phone: 'custom-1' } },
      ],
      [
        'a blank name',
        { ...layouts, custom: [{ id: 'custom-1', name: '', layout: layoutOf(dayOnly) }] },
      ],
    ])('rejects %s and keeps the previous layouts', async (_, invalid) => {
      await putSettings({ ...DEFAULT_SETTINGS, layouts })

      const res = await putSettings({ ...DEFAULT_SETTINGS, layouts: invalid })

      expect(res.status).toBe(400)
      expect((await getSettings()).layouts).toEqual(layouts)
    })
  })

  it('requires a signed-in user', async () => {
    expect((await t.server.request('/api/settings')).status).toBe(401)
    expect(
      (await t.server.request('/api/settings', { method: 'PUT', body: DEFAULT_SETTINGS })).status,
    ).toBe(401)
  })

  it('reports every feature as enabled on a self-hosted instance', async () => {
    const me = MeResponse.parse(
      await (await t.server.request('/api/me', { cookie: t.cookie })).json(),
    )

    expect(me.features).toEqual([...FEATURES])
  })
})
