import { useEffect, useRef } from 'react'
import { placePopup } from '../app/placePopup.ts'

/** How far the pop-up stays from the window's edges. */
const MARGIN = 8

/**
 * Keeps the arrangement pop-up of the ref off its page's controls (`placePopup`). It stays where
 * it is in the document, and is moved on the screen.
 */
export function useArrangePlace() {
  const element = useRef<HTMLDivElement>(null)
  // After the layout effects: the toolbar is in its place and the pages have started to glide.
  useEffect(() => {
    const popup = element.current
    const page = popup?.closest('.editor-page')
    const area = popup?.closest('.layout-editor-pages')
    const toolbar = page?.querySelector('.editor-toolbar')
    if (popup == null || page == null || area == null || toolbar == null) return
    let gone = false
    const place = () => {
      if (gone) return
      popup.style.translate = ''
      const own = popup.getBoundingClientRect()
      if (own.width === 0) return
      const room = area.getBoundingClientRect()
      const { left, top } = placePopup({
        size: own,
        page: page.getBoundingClientRect(),
        toolbar: toolbar.getBoundingClientRect(),
        adds: [...page.querySelectorAll('.editor-add')].map((add) => add.getBoundingClientRect()),
        bounds: {
          left: MARGIN,
          top: Math.max(MARGIN, room.top),
          right: window.innerWidth - MARGIN,
          bottom: window.innerHeight - MARGIN,
        },
      })
      popup.style.translate = `${String(left - own.left)}px ${String(top - own.top)}px`
    }
    place()
    // A page on its way is not where it will be: place again once it has arrived.
    const gliding = (area as Partial<Element>).getAnimations?.call(area, { subtree: true }) ?? []
    void Promise.allSettled(gliding.map((animation) => animation.finished)).then(place)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place)
    for (const watched of [area, page, toolbar, popup]) observer?.observe(watched)
    window.addEventListener('resize', place)
    return () => {
      gone = true
      observer?.disconnect()
      window.removeEventListener('resize', place)
    }
  })
  return element
}
