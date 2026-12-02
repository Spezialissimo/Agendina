import {
  DEFAULT_LAYOUTS,
  ISO_WEEK,
  MAX_CUSTOM_LAYOUTS,
  MAX_LAYOUT_NAME,
  PRESETS,
  adoptLegacyLayout,
  parseBinding,
  type Layouts as LayoutsType,
} from '@agendina/core'
import { z } from 'zod'
import { LayoutSchema, MainAreaSchema } from './layout.ts'

const OneToSeven = z.literal([1, 2, 3, 4, 5, 6, 7])

export const WeekRule = z.object({ firstDay: OneToSeven, minimalDays: OneToSeven })

/** A key binding, normalized to canonical form (`Mod+Shift+KeyJ`). */
const Binding = z.string().transform((value, ctx) => {
  try {
    return parseBinding(value)
  } catch {
    ctx.addIssue({ code: 'custom', message: `Invalid key binding ${JSON.stringify(value)}` })
    return z.NEVER
  }
})

/** Focus mode (ADR 0013): whether it is on, and how long the mouse must rest before it starts. */
const FocusModeSettings = z.object({
  enabled: z.boolean(),
  idleMs: z.number().int().min(500).max(60_000),
})
type FocusModeSettings = z.infer<typeof FocusModeSettings>

export const DEFAULT_FOCUS_MODE: FocusModeSettings = { enabled: true, idleMs: 1500 }

const LayoutId = z.string().min(1).max(50)

const Sizes = z.record(LayoutId, z.array(z.number().positive()).min(1))

/** The named layouts and the one each type of screen shows (ADR 0005). */
export const Layouts: z.ZodType<LayoutsType> = z
  .object({
    custom: z
      .array(
        z.object({
          id: LayoutId,
          name: z
            .string()
            .max(MAX_LAYOUT_NAME)
            .refine((name) => name.trim() !== '', 'A layout needs a name'),
          layout: LayoutSchema,
        }),
      )
      .max(MAX_CUSTOM_LAYOUTS),
    presetSizes: z
      .record(LayoutId, Sizes)
      .refine((sizes) => Object.keys(sizes).length <= 50, 'Too many presets'),
    active: z.object({ desktop: LayoutId, phone: LayoutId }),
  })
  .superRefine((layouts, ctx) => {
    const ids = [...PRESETS.map((p) => p.id), ...layouts.custom.map((c) => c.id)]
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'Two layouts have the same id' })
    }
    for (const id of Object.values(layouts.active)) {
      if (!ids.includes(id)) ctx.addIssue({ code: 'custom', message: `No layout "${id}"` })
    }
  })
export type Layouts = LayoutsType

/** Settings as a client sends them. */
export const SettingsUpdate = z.object({
  weekRule: WeekRule,
  /** Command id → bindings, replacing the command's defaults. An empty list unbinds it. */
  keymap: z
    .record(z.string().max(100), z.array(Binding).max(5))
    .refine((keymap) => Object.keys(keymap).length <= 200, 'Too many commands'),
  layouts: Layouts,
  // A default, so settings stored before focus mode existed stay valid.
  focusMode: FocusModeSettings.default(DEFAULT_FOCUS_MODE),
})
export type SettingsUpdate = z.infer<typeof SettingsUpdate>

/**
 * Settings as stored and returned. Settings stored before named layouts have no `layouts`, only a
 * single `layout`: it is taken into the default layouts (`adoptLegacyLayout`). `layout` is no
 * longer written, and dropped when read. Next to `layouts` it is ignored unread, so a stale one
 * cannot reset the settings.
 */
export const UserSettings = SettingsUpdate.extend({
  layout: z.unknown().optional(),
  layouts: Layouts.optional(),
}).transform(({ layout, layouts, ...settings }, ctx) => {
  if (layouts !== undefined || layout === undefined) {
    return { ...settings, layouts: layouts ?? DEFAULT_LAYOUTS }
  }
  const legacy = MainAreaSchema.safeParse(layout)
  if (!legacy.success) {
    for (const issue of legacy.error.issues) {
      ctx.addIssue({ code: 'custom', message: issue.message, path: ['layout', ...issue.path] })
    }
    return z.NEVER
  }
  return { ...settings, layouts: adoptLegacyLayout(DEFAULT_LAYOUTS, legacy.data) }
})
export type UserSettings = z.infer<typeof UserSettings>

export const DEFAULT_SETTINGS: UserSettings = {
  weekRule: ISO_WEEK,
  keymap: {},
  layouts: DEFAULT_LAYOUTS,
  focusMode: DEFAULT_FOCUS_MODE,
}

export const SettingsResponse = z.object({ settings: UserSettings })
export type SettingsResponse = z.infer<typeof SettingsResponse>
