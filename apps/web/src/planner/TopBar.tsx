import type { DayKey } from '@agendina/core'
import { useContext, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useScreen, useToday } from '../app/AppProviders.tsx'
import { CommandIcon, SettingsIcon, SignOutIcon } from '../app/icons.tsx'
import type { CommandId } from '../commands/registry.ts'
import { MonthPicker } from './MonthPicker.tsx'
import { MonthPopupContext, PlannerContext, usePlannerContext } from './PlannerContext.tsx'
import { usePageFocus } from './pageFocus.ts'
import { useStepToDay } from './useStepToDay.ts'
import { WeekStrip } from './WeekStrip.tsx'

interface Props {
  focus: DayKey
  /** The layout's switch: whether the days of the week are in the bar. */
  weekStrip: boolean
  onRun: (id: CommandId) => void
}

/**
 * The one bar above the pages: the app's name, the week's days, Today, the calendar and Settings.
 * The days, Today and the calendar come once the planner is ready (`PlannerContext`). On the phone
 * the days are a second row, after the rest in reading order too.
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
  const days = ready && weekStrip && <WeekStrip key="days" focus={focus} />
  const actions = (
    <div key="actions" className="topbar-actions">
      {ready && <DayControls focus={focus} />}
      {phone && button('palette.open', 'Commands', <CommandIcon />)}
      {button('settings.open', 'Settings', <SettingsIcon />)}
      {button('account.signOut', 'Sign out', <SignOutIcon />)}
    </div>
  )
  return (
    <header className="topbar">
      <span className="brand">Agendina</span>
      {phone ? [actions, days] : [days, actions]}
    </header>
  )
}

/** Today and the calendar, to reach a day whether or not the week's days are shown. */
function DayControls({ focus }: { focus: DayKey }) {
  const { weekRule } = usePlannerContext()
  const { open, setOpen } = useContext(MonthPopupContext)
  const today = useToday()
  const navigate = useNavigate()
  const { focusAfterNavigation } = usePageFocus()
  const step = useStepToDay()
  return (
    // Like the week arrows, they keep the side the user was writing on.
    <div className="topbar-day" data-keeps-page-side="">
      <button
        type="button"
        className="button quiet"
        onClick={(event) => {
          step(event, today)
        }}
      >
        Today
      </button>
      <MonthPicker
        focus={focus}
        rule={weekRule}
        onPick={(day) => {
          focusAfterNavigation(day, 'day')
          void navigate(`/day/${day}`)
        }}
        open={open}
        setOpen={setOpen}
      />
    </div>
  )
}
