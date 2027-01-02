import { useSyncExternalStore, type CSSProperties } from 'react'

/** Calls `onChange` when the on-screen keyboard comes or goes, or the window changes. */
export function onVisibleChange(onChange: () => void): () => void {
  const seen = window.visualViewport
  window.addEventListener('resize', onChange)
  seen?.addEventListener('resize', onChange)
  seen?.addEventListener('scroll', onChange)
  return () => {
    window.removeEventListener('resize', onChange)
    seen?.removeEventListener('resize', onChange)
    seen?.removeEventListener('scroll', onChange)
  }
}

/** What of the window shows, with the on-screen keyboard over the rest. */
export function visiblePart(margin: number) {
  const seen = window.visualViewport
  const [left, top] = [seen?.offsetLeft ?? 0, seen?.offsetTop ?? 0]
  return {
    left: left + margin,
    top: top + margin,
    right: left + (seen?.width ?? window.innerWidth) - margin,
    bottom: top + (seen?.height ?? window.innerHeight) - margin,
  }
}

/** How much of the window does not show, "above below" in px, not counting what zooming hides. */
function hidden(): string {
  if ((window.visualViewport?.scale ?? 1) > 1) return '0 0'
  const { top, bottom } = visiblePart(0)
  // Not `innerHeight`, which on some phones is without the keyboard's part.
  const below = document.documentElement.clientHeight - bottom
  return [top, below].map((size) => String(Math.max(0, Math.round(size)))).join(' ')
}

/** For the style of what covers the window: `--hidden-above` and `--hidden-below`. */
export function useHiddenParts(): CSSProperties {
  const [above, below] = useSyncExternalStore(onVisibleChange, hidden).split(' ')
  return {
    '--hidden-above': `${String(above)}px`,
    '--hidden-below': `${String(below)}px`,
  } as CSSProperties
}
