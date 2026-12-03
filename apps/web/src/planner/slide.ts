import type { Edge } from '@agendina/core'
import { flushSync } from 'react-dom'

/** The latest drawer slide, whose edge the page is marked with. */
let current: object | undefined

/**
 * Applies `update` with the pages sliding to their new places (the accordion's children, the
 * drawers and the main area beside them carry a `view-transition-name`, styles.css), or at once
 * where the browser cannot animate it or the system asks for less motion. `after` runs once the
 * update is rendered. `edge`: the drawer that slides; while it does, the page carries
 * `data-sliding="<edge>"`, so that the main area shows only its new picture, still on the far side.
 */
export function slide(
  update: () => void,
  { after, edge }: { after?: () => void; edge?: Edge } = {},
): void {
  // Neither is in every environment (jsdom has no view transitions and no media queries).
  const still =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const apply = () => {
    flushSync(update)
    after?.()
  }
  if (still || typeof document.startViewTransition !== 'function') {
    apply()
    return
  }
  if (edge === undefined) {
    document.startViewTransition(apply)
    return
  }
  const token = {}
  current = token
  const root = document.documentElement
  root.dataset.sliding = edge
  const unmark = () => {
    if (current !== token) return
    current = undefined
    delete root.dataset.sliding
  }
  // `finished` rejects only when the update throws, which flushSync reports already.
  document.startViewTransition(apply).finished.then(unmark, unmark)
}
