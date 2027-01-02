import type { DayKey } from '@agendina/core'
import { useContext, type ReactNode } from 'react'
import { useScreen } from '../app/AppProviders.tsx'
import { CommandIcon, SettingsIcon } from '../app/icons.tsx'
import type { CommandId } from '../commands/registry.ts'
import { MonthPicker } from './MonthPicker.tsx'
import { MonthPopupContext, PlannerContext, usePlannerContext } from './PlannerContext.tsx'
import { usePageFocus } from './pageFocus.ts'
import { useOpenDay } from './useOpenDay.ts'
import { useShowToday } from './useShowToday.ts'
import { WeekStrip } from './WeekStrip.tsx'

interface Props {
  focus: DayKey
  /** The layout's switch: whether the days of the week, Today and the calendar are in the bar. */
  weekStrip: boolean
  onRun: (id: CommandId) => void
}

/**
 * The one bar above the pages: the app's name, the week strip (the days, Today and the calendar) and
 * Settings. The strip comes once the planner is ready (`PlannerContext`). On the phone its days are a
 * second row, after the rest in reading order too.
 */
export function TopBar({ focus, weekStrip, onRun }: Props) {
  const ready = useContext(PlannerContext) !== undefined
  const phone = useScreen() === 'phone'
  const button = (id: CommandId, label: string, icon: ReactNode) => (
    <button
      type="button"
      className="icon"
      aria-label={label}
      title={label}
      onClick={(event) => {
        // Safari does not focus a clicked button, and Settings gives the focus back to it.
        event.currentTarget.focus()
        onRun(id)
      }}
    >
      {icon}
    </button>
  )
  const { open } = useContext(MonthPopupContext)
  const days = ready && weekStrip && <WeekStrip key="days" focus={focus} />
  // Without the strip there is still the month that the command palette opens.
  const day = ready && (weekStrip || open) && (
    <DayControls key="day" focus={focus} buttons={weekStrip} />
  )
  const actions = (
    <div key="actions" className="topbar-actions">
      {phone && button('palette.open', 'Commands', <CommandIcon />)}
      {button('settings.open', 'Settings', <SettingsIcon />)}
    </div>
  )
  return (
    <header className="topbar">
      <span className="brand">Agendina</span>
      {phone ? [day, actions, days] : [days, day, actions]}
    </header>
  )
}

/** Today and the calendar, beside the week's days; without `buttons`, only the open month. */
function DayControls({ focus, buttons }: { focus: DayKey; buttons: boolean }) {
  const { weekRule } = usePlannerContext()
  const { open, setOpen } = useContext(MonthPopupContext)
  const openDay = useOpenDay()
  const { focusAfterNavigation } = usePageFocus()
  const showToday = useShowToday(focusAfterNavigation)
  return (
    // Like the week arrows, they keep the side the user was writing on.
    <div className="topbar-day" data-keeps-page-side="">
      {buttons && (
        <button
          type="button"
          className="button quiet"
          onClick={(event) => {
            // Pressed with a key, the focus stays on the button (`useStepToDay`).
            showToday({ moveFocus: event.detail !== 0 })
          }}
        >
          Today
        </button>
      )}
      <MonthPicker
        focus={focus}
        rule={weekRule}
        button={buttons}
        onPick={(day) => {
          focusAfterNavigation(day, 'day')
          openDay(day, { side: 'day' })
        }}
        open={open}
        setOpen={setOpen}
      />
    </div>
  )
}
