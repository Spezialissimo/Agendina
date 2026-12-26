import { shiftPanel, type Layout, type PanelSide } from '@agendina/core'
import { useEffect, useEffectEvent, useState, type KeyboardEvent } from 'react'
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
  /** What to announce. */
  say: (text: string) => void,
) {
  const [moving, setMoving] = useState<{ panelId: string; base: Layout }>()
  /** Ends the move, keeping the new place. */
  const end = () => {
    if (moving === undefined) return
    setMoving(undefined)
    say(layout === moving.base ? '' : 'Moved')
  }
  const endFromElsewhere = useEffectEvent(end)

  useEffect(() => {
    if (moving === undefined) return
    const pressed = (event: PointerEvent) => {
      // The Move button itself ends it with its click.
      if ((event.target as Element).closest('[data-focus="move"]') === null) endFromElsewhere()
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
    toggle: (panelId: string) => {
      if (moving !== undefined) {
        end()
        return
      }
      setMoving({ panelId, base: layout })
      say('')
    },
    end,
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
