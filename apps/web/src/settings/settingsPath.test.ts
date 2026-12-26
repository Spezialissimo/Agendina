import { describe, expect, it } from 'vitest'
import {
  layoutEditPath,
  parseSettingsPath,
  settingsPath,
  type SettingsCategory,
} from './settingsPath.ts'

const CATEGORIES: SettingsCategory[] = ['general', 'layout', 'templates', 'pages', 'server']

/** The part of `path` after the day, as the route gives it. */
const afterDay = (path: string) => path.replace('/day/2026-12-22/', '')

describe('the address of Settings', () => {
  it('is below the day’s', () => {
    expect(settingsPath('2026-12-22')).toBe('/day/2026-12-22/settings')
    expect(settingsPath('2026-12-22', 'layout')).toBe('/day/2026-12-22/settings/layout')
  })

  it.each(CATEGORIES)('reads back the %s category', (category) => {
    expect(parseSettingsPath(afterDay(settingsPath('2026-12-22', category)))).toEqual({
      open: true,
      category,
    })
  })

  it.each(['day', 'week'] as const)('reads back the %s template', (kind) => {
    const path = settingsPath('2026-12-22', 'templates', kind)
    expect(path).toBe(`/day/2026-12-22/settings/templates/${kind}`)
    expect(parseSettingsPath(afterDay(path))).toEqual({ open: true, category: 'templates', kind })
  })

  it('reads back the layout editor, below the Layout category', () => {
    const path = layoutEditPath('2026-12-22')
    expect(path).toBe('/day/2026-12-22/settings/layout/edit')
    expect(parseSettingsPath(afterDay(path))).toEqual({
      open: true,
      category: 'layout',
      editing: true,
    })
  })

  it('reads Settings without a category', () => {
    expect(parseSettingsPath(afterDay(settingsPath('2026-12-22')))).toEqual({ open: true })
    expect(parseSettingsPath('settings/')).toEqual({ open: true })
  })

  it('is not open on the day’s own page', () => {
    expect(parseSettingsPath('')).toEqual({ open: false })
  })

  it.each([
    'settings/nope',
    'settings/layout/more',
    'settings/layout/edit/more',
    'settings/general/edit',
    'settings/general/week',
    'settings/templates/month',
    'settings/templates/week/more',
    'other',
    'settingsx',
  ])('does not know “%s”', (rest) => {
    expect(parseSettingsPath(rest)).toBeUndefined()
  })
})
