import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Leaves the pages in `view` scrolled as they were when that comes back after `hidden`. WebKit
 * forgets where a hidden scroller was when something in it has `container-type: inline-size`, as
 * `.editor` has.
 */
export function useKeptScroll(hidden: boolean, view: RefObject<HTMLElement | null>): void {
  const kept = useRef(new WeakMap<EventTarget, number>())

  useEffect(() => {
    const note = ({ target }: Event) => {
      // Going out of view is no scrolling.
      if (target instanceof Element && target.clientHeight > 0) {
        kept.current.set(target, target.scrollTop)
      }
    }
    const element = view.current
    element?.addEventListener('scroll', note, true)
    return () => {
      element?.removeEventListener('scroll', note, true)
    }
  }, [view])

  useLayoutEffect(() => {
    if (hidden) return
    for (const page of view.current?.querySelectorAll('.page-body') ?? []) {
      const top = kept.current.get(page)
      if (top !== undefined && page.scrollTop !== top) page.scrollTop = top
    }
  }, [hidden, view])
}
