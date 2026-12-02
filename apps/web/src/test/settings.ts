import { DEFAULT_SETTINGS, UserSettings } from '@agendina/contract'
import {
  DEFAULT_LAYOUTS,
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
  const { main, drawers } = whole
  // A tab from before named layouts saves only the main area, which is all a layout without
  // drawers is.
  if (Object.keys(drawers).length === 0) {
    return UserSettings.parse({
      ...DEFAULT_SETTINGS,
      ...settings,
      layout: main,
      layouts: undefined,
    })
  }
  const layouts = saveEditedLayout(DEFAULT_LAYOUTS, {
    editing: undefined,
    layout: whole,
    screen: 'desktop',
  })
  return UserSettings.parse({ ...DEFAULT_SETTINGS, ...settings, layout: main, layouts })
}
