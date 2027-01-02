import { useEffect, useEffectEvent, type RefObject } from 'react'

/**
 * Calls `onPress` for a press outside `root` while `active`: also a finger's tap on something that
 * does not take the focus.
 */
export function usePressElsewhere(
  root: RefObject<HTMLElement | null>,
  active: boolean,
  onPress: () => void,
): void {
  const pressedElsewhere = useEffectEvent(onPress)
  useEffect(() => {
    if (!active) return
    const pressed = (event: PointerEvent) => {
      if (root.current?.contains(event.target as Node) !== true) pressedElsewhere()
    }
    window.addEventListener('pointerdown', pressed, true)
    return () => {
      window.removeEventListener('pointerdown', pressed, true)
    }
  }, [root, active])
}
