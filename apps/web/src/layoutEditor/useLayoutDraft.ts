import {
  copyName,
  layoutsFor,
  nextLayoutName,
  type DayKey,
  type Layout,
  type Layouts,
  type NamedLayout,
  type Screen,
} from '@agendina/core'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { randomId } from '../app/randomId.ts'
import { layoutEditPath, settingsPath } from '../settings/settingsPath.ts'

/** A layout being edited: its id (undefined for a new one), and what it was opened with. */
export interface LayoutDraft {
  editing: string | undefined
  /** The id for the layout it makes, if any: the same however often it is saved. */
  newId: string
  layout: Layout
  name: string
  original: { layout: Layout; name: string }
  /** The day of the editor's address. */
  day: DayKey
  /** The panel that the editor opens on, to choose the note it has pinned. */
  choosePinned?: string | undefined
}

interface Options {
  /** The day of the address, when it is the layout editor's. */
  routeDay: DayKey | undefined
  currentDay: () => DayKey
  layouts: Layouts | undefined
  active: NamedLayout | undefined
  screen: Screen
}

/**
 * The layout draft and the way to and from the editor's address. The draft lasts as long as that
 * address is open: leaving it in any way gives it up (the editor asks first).
 */
export function useLayoutDraft({ routeDay, currentDay, layouts, active, screen }: Options) {
  const navigate = useNavigate()
  const location = useLocation()
  const [draft, setDraft] = useState<LayoutDraft>()
  const [shownDay, setShownDay] = useState(routeDay)
  // Only on leaving the address: the draft is made just before the address is its own.
  if (shownDay !== routeDay) {
    setShownDay(routeDay)
    if (shownDay !== undefined) setDraft(undefined)
  }
  /** The layout whose card Settings is to focus, after the editor. */
  const [returnTo, setReturnTo] = useState<string>()

  return {
    draft: draft?.day === routeDay ? draft : undefined,
    returnTo,
    returned: () => {
      setReturnTo(undefined)
    },
    /**
     * Opens the editor on layout `id`, or on a new layout made from the one on show; with
     * `choosePinned`, on that panel of it, with the button that chooses its pinned note focused.
     */
    start: (
      id: string | undefined,
      { fromSettings, choosePinned }: { fromSettings: boolean; choosePinned?: string },
    ) => {
      // Layouts are made on the desktop only: the phone shows its preset.
      if (screen !== 'desktop' || layouts === undefined || active === undefined) return
      const edited = layoutsFor(layouts, 'desktop').find((l) => l.id === id)
      const layout = (edited ?? active).layout
      const name =
        edited === undefined
          ? nextLayoutName(layouts)
          : edited.preset
            ? copyName(layouts, edited.name)
            : edited.name
      const day = currentDay()
      setDraft({
        editing: id,
        newId: randomId(),
        layout,
        name,
        original: { layout, name },
        day,
        choosePinned,
      })
      void navigate(layoutEditPath(day), { state: { fromSettings } })
    },
    change: (layout: Layout) => {
      setDraft((current) => (current === undefined ? current : { ...current, layout }))
    },
    rename: (name: string) => {
      setDraft((current) => (current === undefined ? current : { ...current, name }))
    },
    /** Back to Settings, on Layout, for the card of layout `id`; Back does not return here. */
    close: (id: string | undefined) => {
      setReturnTo(id)
      const state = location.state as { fromSettings?: boolean } | null
      if (state?.fromSettings === true) void navigate(-1)
      else void navigate(settingsPath(currentDay(), 'layout'), { replace: true })
    },
  }
}
