import { useLayoutEffect, useRef } from 'react'

/** How far a floating part stays from the window's edges. */
const MARGIN = 8

/**
 * Moves the element of the ref, which is positioned, back into the window where it reaches beyond
 * it. Not with `translate`, which would hold what opens in it (PageShows.tsx) under what lies over
 * the element.
 */
export function useKeptInWindow() {
  const element = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const part = element.current
    if (part === null) return
    part.style.left = ''
    part.style.top = ''
    const { left, right, bottom, width } = part.getBoundingClientRect()
    if (width === 0) return
    const x = Math.max(MARGIN - left, Math.min(0, window.innerWidth - MARGIN - right))
    const y = Math.min(0, window.innerHeight - MARGIN - bottom)
    part.style.left = `${String(x)}px`
    part.style.top = `${String(y)}px`
  })
  return element
}
