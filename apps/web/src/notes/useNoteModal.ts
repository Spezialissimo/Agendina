import { useEffect, useEffectEvent, type RefObject } from 'react'
import { NavigationType } from 'react-router'
import { useOnNavigation } from '../app/AppProviders.tsx'
import { useModal } from '../app/useModal.ts'
import { usePageFocus } from '../planner/pageFocus.ts'
import { giveFocusBack } from '../planner/writingPlace.ts'

/**
 * Makes what is in `backdrop` a modal dialog about the note on show: closed by Escape, Back and
 * Forward, after which the focus goes back to where it was.
 */
export function useNoteModal(
  backdrop: RefObject<HTMLElement | null>,
  {
    first,
    onClose,
    giveBack,
  }: {
    first: () => HTMLElement | null | undefined
    onClose: () => void
    /** Gives the focus back in another way. */
    giveBack?: (() => void) | undefined
  },
): void {
  const { store } = usePageFocus()
  useModal(backdrop, {
    first,
    onEscape: onClose,
    giveBack: (before) => {
      if (giveBack === undefined) giveFocusBack(before, store)
      else giveBack()
    },
  })
  const onNavigation = useOnNavigation()
  const close = useEffectEvent(onClose)
  useEffect(
    () =>
      onNavigation(({ historyAction }) => {
        // A history entry that only learns something is not left.
        if (historyAction !== NavigationType.Replace) close()
      }),
    [onNavigation],
  )
}
