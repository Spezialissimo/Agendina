import { useLayoutEffect, useRef } from 'react'

/** How far a floating part stays from the window's edges. */
const MARGIN = 8

/** Moves the element of the ref back into the window where it reaches beyond it. */
export function useKeptInWindow() {
  const element = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const part = element.current
    if (part === null) return
    part.style.translate = ''
    const { left, right, bottom, width } = part.getBoundingClientRect()
    if (width === 0) return
    const x = Math.max(MARGIN - left, Math.min(0, window.innerWidth - MARGIN - right))
    const y = Math.min(0, window.innerHeight - MARGIN - bottom)
    part.style.translate = `${String(x)}px ${String(y)}px`
  })
  return element
}
