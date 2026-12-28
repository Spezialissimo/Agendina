import { DEFAULT_SETTINGS, UserSettings } from '@agendina/contract'
import {
  DEFAULT_LAYOUTS,
  adoptLegacyLayout,
  layoutOf,
  saveEditedLayout,
  type Layout,
  type LayoutNode,
} from '@agendina/core'

/** The default settings showing `layout` on the desktop, as a custom layout unless a preset. */
export function settingsWithLayout(
  layout: Layout | LayoutNode,
  settings: Partial<UserSettings> = {},
) {
  const whole = 'type' in layout ? layoutOf(layout) : layout
  // A preset's arrangement keeps the preset, with the sizes of `layout`.
  const layouts =
    Object.keys(whole.drawers).length === 0
      ? adoptLegacyLayout(DEFAULT_LAYOUTS, whole)
      : saveEditedLayout(DEFAULT_LAYOUTS, {
          editing: undefined,
          newId: 'custom-1',
          layout: whole,
          screen: 'desktop',
        })
  return UserSettings.parse({ ...DEFAULT_SETTINGS, ...settings, layouts })
}
