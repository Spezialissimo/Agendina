import { flushSync } from 'react-dom'

/**
 * Applies `update` with the pages sliding to their new places (the accordion's children, the
 * drawers and the main area beside them carry a `view-transition-name`, styles.css), or at once
 * where the browser cannot animate it or the system asks for less motion. `after` runs once the
 * update is rendered.
 */
export function slide(update: () => void, after?: () => void): void {
  // Neither is in every environment (jsdom has no view transitions and no media queries).
  const still =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const apply = () => {
    flushSync(update)
    after?.()
  }
  if (still || typeof document.startViewTransition !== 'function') apply()
  else document.startViewTransition(apply)
}
