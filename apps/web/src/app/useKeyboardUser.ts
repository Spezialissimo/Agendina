import { useEffect } from 'react'

/**
 * Marks the root while the keyboard is being used to get around (Tab, until the next press), for
 * what only its users need to see. `:focus-visible` cannot tell: a text field has it after a tap
 * too.
 */
export function useKeyboardUser() {
  useEffect(() => {
    const root = document.documentElement
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') root.dataset.keyboard = ''
    }
    const onPointerDown = () => {
      delete root.dataset.keyboard
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      onPointerDown()
    }
  }, [])
}
