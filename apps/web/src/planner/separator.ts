import { useRef, type KeyboardEvent, type PointerEvent } from 'react'

/** How far an arrow key moves a separator, as a share of the room it divides. */
export const KEYBOARD_STEP = 0.05

/**
 * Which way an arrow key moves a separator lying across a `row` (or else a column): 1 to the right
 * or down, -1 to the left or up, 0 for any other key.
 */
export function arrowStep(event: KeyboardEvent, row: boolean): -1 | 0 | 1 {
  if (event.key === (row ? 'ArrowRight' : 'ArrowDown')) return 1
  if (event.key === (row ? 'ArrowLeft' : 'ArrowUp')) return -1
  return 0
}

interface Drag<Start> {
  /** The pointer moved `distance` pixels (along the row, or else down) since the drag began. */
  move: (start: Start, distance: number) => void
  /** The pointer was released `distance` pixels from where the drag began. */
  end: (start: Start, distance: number) => void
  /** The browser took the gesture over (e.g. to scroll on touch): no pointerup comes. */
  cancel: (start: Start) => void
}

/**
 * Drags a separator: call `start` from its `onPointerDown` with what the drag starts from, and
 * spread `handlers` on it. The pointer is captured, so the drag goes on outside the separator.
 */
export function useSeparatorDrag<Start>(row: boolean, { move, end, cancel }: Drag<Start>) {
  const drag = useRef<{ origin: number; start: Start } | undefined>(undefined)
  const position = (event: PointerEvent) => (row ? event.clientX : event.clientY)
  const stop = () => {
    const current = drag.current
    drag.current = undefined
    return current
  }
  const cancelDrag = () => {
    const current = stop()
    if (current !== undefined) cancel(current.start)
  }
  const start = (event: PointerEvent, from: Start) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { origin: position(event), start: from }
  }
  const handlers = {
    onPointerMove: (event: PointerEvent) => {
      const current = drag.current
      if (current !== undefined) move(current.start, position(event) - current.origin)
    },
    onPointerUp: (event: PointerEvent) => {
      const current = stop()
      if (current !== undefined) end(current.start, position(event) - current.origin)
    },
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  }
  return { start, handlers }
}
