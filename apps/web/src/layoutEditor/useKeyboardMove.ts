import { shiftPanel, type Layout, type PanelSide } from '@agendina/core'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { allowed, pageName } from './pageChoices.ts'
import { placeName } from './placeName.ts'

const ARROWS: Partial<Record<string, PanelSide>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'top',
  ArrowDown: 'bottom',
}

/**
 * Moves a page with the arrow keys: `toggle` from its Move button, `onKeyDown` on that button.
 * Each step is a change like any other; `cancel` goes back to where it started. Pressing anything
 * else ends it, keeping the new place.
 */
export function useKeyboardMove(
  layout: Layout,
  onChange: (layout: Layout, panelId: string) => void,
) {
  const [moving, setMoving] = useState<{ panelId: string; base: Layout }>()
  // What is announced; counted, so that the same words are said again.
  const [said, setSaid] = useState({ count: 0, text: '' })
  const say = (text: string) => {
    setSaid((last) => ({ count: last.count + 1, text }))
  }

  useEffect(() => {
    if (moving === undefined) return
    const pressed = (event: PointerEvent) => {
      // The Move button itself ends it with its click.
      if ((event.target as Element).closest('[data-focus="move"]') === null) setMoving(undefined)
    }
    window.addEventListener('pointerdown', pressed, true)
    return () => {
      window.removeEventListener('pointerdown', pressed, true)
    }
  }, [moving])

  return {
    /** The page being moved, if one is. */
    panelId: moving?.panelId,
    name: moving === undefined ? '' : pageName(layout, moving.panelId),
    said,
    toggle: (panelId: string) => {
      setMoving(moving === undefined ? { panelId, base: layout } : undefined)
      say('')
    },
    end: () => {
      setMoving(undefined)
    },
    cancel: () => {
      if (moving === undefined) return
      onChange(moving.base, moving.panelId)
      setMoving(undefined)
      say('Move cancelled')
    },
    onKeyDown: (event: KeyboardEvent) => {
      const side = ARROWS[event.key]
      if (moving === undefined || side === undefined) return
      event.preventDefault()
      if (!allowed(() => shiftPanel(layout, moving.panelId, side))) {
        say('Cannot move further that way')
        return
      }
      const next = shiftPanel(layout, moving.panelId, side)
      onChange(next, moving.panelId)
      say(placeName(next, moving.panelId, side))
    },
  }
}
