import type { UserSettings } from '@agendina/contract'
import type { WeekRule, Weekday } from '@agendina/core'
import { useLocale } from '../app/AppProviders.tsx'
import type { UpdateSettings } from '../planner/useSettings.ts'
import { Switch } from '../app/Switch.tsx'
import { SettingRow } from './SettingRow.tsx'
import { weekdayName } from './weekdayName.ts'

const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7]

const NUMBERING: { minimalDays: WeekRule['minimalDays']; label: string }[] = [
  { minimalDays: 4, label: 'First week with 4 days (ISO)' },
  { minimalDays: 1, label: 'Week with January 1' },
  { minimalDays: 7, label: 'First full week' },
]

interface Props {
  settings: UserSettings
  onChange: UpdateSettings
}

/** How weeks are laid out and numbered, and what pages end with. */
export function GeneralSettings({ settings, onChange }: Props) {
  const locale = useLocale()
  const { weekRule } = settings
  const setWeekRule = (rule: Partial<WeekRule>) => {
    onChange((current) => ({ ...current, weekRule: { ...current.weekRule, ...rule } }))
  }
  const numbering = NUMBERING.some((n) => n.minimalDays === weekRule.minimalDays)
    ? NUMBERING
    : [
        ...NUMBERING,
        {
          minimalDays: weekRule.minimalDays,
          label: `First week with ${String(weekRule.minimalDays)} days`,
        },
      ]

  return (
    <div className="setting-rows">
      <SettingRow title="Week starts on" hint="The first day in the week strip and the calendar.">
        <select
          className="field-control"
          aria-label="Week starts on"
          value={weekRule.firstDay}
          onChange={(event) => {
            setWeekRule({ firstDay: Number(event.target.value) as Weekday })
          }}
        >
          {WEEKDAYS.map((day) => (
            <option key={day} value={day}>
              {weekdayName(day, locale)}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow
        title="Week 1 is"
        hint="Decides the number each week gets. ISO is the usual choice in Europe."
      >
        <select
          className="field-control"
          aria-label="Week 1 is"
          value={weekRule.minimalDays}
          onChange={(event) => {
            setWeekRule({ minimalDays: Number(event.target.value) as WeekRule['minimalDays'] })
          }}
        >
          {numbering.map(({ minimalDays, label }) => (
            <option key={minimalDays} value={minimalDays}>
              {label}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow title="Linked from" hint="At the end of a page, show the pages that link to it.">
        <Switch
          label="Show Linked from"
          checked={settings.linkedFrom}
          onChange={(linkedFrom) => {
            onChange((current) => ({ ...current, linkedFrom }))
          }}
        />
      </SettingRow>
    </div>
  )
}
