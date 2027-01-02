import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from 'react'

/** What a press gives the focus to. */
const TAKES_FOCUS = 'button, input, textarea, select, a[href], [contenteditable], [tabindex]'
const STOPS = 'button:not(:disabled, [tabindex="-1"]), [tabindex="0"]'

/**
 * Makes what is in `backdrop` modal: the keyboard stays in it, also with a press beside it or on
 * its text, nothing behind it can be used, and Escape is its own.
 */
export function useModal(
  backdrop: RefObject<HTMLElement | null>,
  options: {
    /** What has the focus at first. */
    first: () => HTMLElement | null | undefined
    onEscape: () => void
    /** Gives the focus back as it closes; it was on `before`. */
    giveBack: (before: Element | null) => void
  },
): void {
  const first = useEffectEvent(options.first)
  const giveBack = useEffectEvent(options.giveBack)
  useLayoutEffect(() => {
    const before = document.activeElement
    const behind = [...document.body.children].filter(
      (element) => element !== backdrop.current && !element.hasAttribute('inert'),
    )
    for (const element of behind) element.setAttribute('inert', '')
    first()?.focus({ preventScroll: true })
    return () => {
      // First: nothing inert takes the focus.
      for (const element of behind) element.removeAttribute('inert')
      giveBack(before)
    }
  }, [backdrop])

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      options.onEscape()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const stops = [...(backdrop.current?.querySelectorAll<HTMLElement>(STOPS) ?? [])]
      const at = stops.indexOf(document.activeElement as HTMLElement)
      const step = event.shiftKey ? -1 : 1
      stops[(at + step + stops.length) % stops.length]?.focus()
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onKeyDown(event)
    }
    // The shortcuts of the page behind listen on the window.
    const keep = (event: KeyboardEvent) => {
      event.stopPropagation()
    }
    const onPress = (event: MouseEvent) => {
      const pressed = (event.target as Element).closest<HTMLElement>(TAKES_FOCUS)
      if (pressed !== null && !(pressed instanceof HTMLButtonElement)) return
      event.preventDefault()
      // Safari gives a button no focus, and takes it from where it was.
      pressed?.focus({ preventScroll: true })
    }
    const element = backdrop.current
    element?.addEventListener('mousedown', onPress)
    // On the document, before anything behind: the keys are the dialog's wherever the focus is.
    document.addEventListener('keydown', listener, true)
    document.addEventListener('keydown', keep)
    return () => {
      element?.removeEventListener('mousedown', onPress)
      document.removeEventListener('keydown', listener, true)
      document.removeEventListener('keydown', keep)
    }
  }, [backdrop])
}
