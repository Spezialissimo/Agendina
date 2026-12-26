import { layoutProblems, movePanel, type Layout, type PanelSide } from '@agendina/core'
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { dropTarget, measurePanels, useGlidingPanels, type PanelRect } from './layoutDrag.ts'
import { sideName } from './placeName.ts'

/** How far the pointer travels with the button down before a page is picked up. */
const DRAG_THRESHOLD_PX = 6

/** The carried card is at most this big, so that the pages behind it stay in view. */
const CARD_MAX = { width: 380, height: 220 }

/** A page being carried to another place. */
export interface Drag {
  panelId: string
  /** The layout when the page was picked up, and where its pages were on the screen. */
  base: Layout
  rects: PanelRect[]
  /** The layout as it would be if the page were dropped now: shown while dragging. */
  preview: Layout
  /** Where that puts the page, if anywhere else: "Below Selected day". */
  place: string | undefined
  /** The page and side under the pointer that `preview` was made for. */
  over: string | undefined
  x: number
  y: number
  /** The card that follows the pointer: its size, and where on it the pointer holds it (0 to 1). */
  card: { width: number; height: number; holdX: number; holdY: number }
}

/** Where the carried card is on the screen. */
function cardRect({ x, y, card }: Drag) {
  return {
    left: x - card.holdX * card.width,
    top: y - card.holdY * card.height,
    width: card.width,
    height: card.height,
  }
}

export function cardTransform(drag: Drag): string {
  const { left, top } = cardRect(drag)
  return `translate(${String(left)}px, ${String(top)}px) rotate(1.5deg)`
}

/**
 * `base` with the page `panelId` moved next to `targetId`, or `base` itself when that move would
 * not work (e.g. it would leave the main area without a page).
 */
function moved(base: Layout, panelId: string, targetId: string, side: PanelSide): Layout {
  try {
    const next = movePanel(base, panelId, targetId, side)
    return layoutProblems(next).length === 0 ? next : base
  } catch {
    return base
  }
}

/**
 * Carries a page under the pointer (mouse, finger or pen): `grab` from the page's pointerdown.
 * Returns the layout to show meanwhile, and animates the pages of `pages` into their places.
 */
export function useDragPage(
  pages: RefObject<HTMLElement | null>,
  layout: Layout,
  {
    onDrop,
    onEnd,
  }: {
    /** `panelId` was dropped somewhere else. */
    onDrop: (layout: Layout, panelId: string) => void
    /** A drag ended, any way; `part` of the page had the focus when it was picked up. */
    onEnd: (panelId: string, part: 'frame' | 'move') => void
  },
) {
  const pressed = useRef<{
    panelId: string
    pointerId: number
    x: number
    y: number
    focused: 'frame' | 'move' | undefined
  }>(undefined)
  // The drag as the pointer handlers see it (always current) and as it is rendered.
  const carried = useRef<Drag | undefined>(undefined)
  const [drag, setDrag] = useState<Drag | undefined>(undefined)
  const card = useRef<HTMLDivElement>(null)
  // True until the click that follows a drop has passed.
  const justDropped = useRef(false)
  const shown = drag?.preview ?? layout
  // Also when a drag starts or ends: the page then glides from the card into its place.
  const glideFrom = useGlidingPanels(pages, shown, drag?.panelId)

  /** Ends the drag, if any, with the page gliding from the card into its place. */
  const end = () => {
    const focused = pressed.current?.focused
    pressed.current = undefined
    const dropped = carried.current
    if (dropped === undefined) return undefined
    glideFrom(dropped.panelId, cardRect(dropped))
    carried.current = undefined
    setDrag(undefined)
    // A press moves the focus only after it was seen here: to the page's button (Chromium), which
    // goes while the page is carried and leaves the focus nowhere, or to the editor around the
    // pages (WebKit).
    const left = document.activeElement
    if (focused !== undefined || left === null || left.contains(pages.current)) {
      onEnd(dropped.panelId, focused ?? 'frame')
    }
    justDropped.current = true
    setTimeout(() => {
      justDropped.current = false
    })
    return dropped
  }

  useEffect(() => {
    const update = (next: Drag) => {
      carried.current = next
      setDrag(next)
    }
    const move = (event: PointerEvent) => {
      const start = pressed.current
      if (start === undefined || event.pointerId !== start.pointerId) return
      const { clientX: x, clientY: y } = event
      let current = carried.current
      if (current === undefined) {
        if (Math.hypot(x - start.x, y - start.y) < DRAG_THRESHOLD_PX) return
        const rects = measurePanels(pages.current)
        const own = rects.find((r) => r.id === start.panelId)
        current = {
          panelId: start.panelId,
          base: layout,
          rects,
          preview: layout,
          place: undefined,
          over: undefined,
          x,
          y,
          card: {
            width: Math.min(own?.width ?? CARD_MAX.width, CARD_MAX.width),
            height: Math.min(own?.height ?? CARD_MAX.height, CARD_MAX.height),
            holdX: own === undefined || own.width === 0 ? 0.5 : (start.x - own.left) / own.width,
            holdY: own === undefined || own.height === 0 ? 0.5 : (start.y - own.top) / own.height,
          },
        }
      }
      // Against the places the pages had when the drag started: the preview moves them, and
      // testing against that would flip back and forth under a pointer that stands still.
      const hit = dropTarget(current.rects, x, y)
      const over = hit === undefined ? current.over : `${hit.id}:${hit.side}`
      if (carried.current !== undefined && over === current.over) {
        // Only the card moves: no render, which would redo the whole editor at every event.
        carried.current = { ...current, x, y }
        if (card.current !== null) card.current.style.transform = cardTransform(carried.current)
        return
      }
      let { preview, place } = current
      if (hit !== undefined && over !== current.over) {
        preview =
          hit.id === current.panelId
            ? current.base
            : moved(current.base, current.panelId, hit.id, hit.side)
        place = preview === current.base ? undefined : sideName(current.base, hit.id, hit.side)
      }
      update({ ...current, preview, place, over, x, y })
    }
    const drop = (event: PointerEvent) => {
      if (event.pointerId !== pressed.current?.pointerId) return
      const dropped = end()
      if (dropped !== undefined && dropped.preview !== dropped.base) {
        onDrop(dropped.preview, dropped.panelId)
      }
    }
    const cancel = (event: PointerEvent) => {
      if (event.pointerId === pressed.current?.pointerId) end()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
    }
  })

  return {
    drag,
    card,
    shown,
    grab: (panelId: string, event: ReactPointerEvent) => {
      if (event.button !== 0) return
      const { pointerId } = event
      // A second finger neither takes over a drag nor starts one of its own.
      const other = pressed.current !== undefined && pressed.current.pointerId !== pointerId
      if (other && (carried.current !== undefined || !event.isPrimary)) return
      // A finger's events would stay with what it touched, which the preview may take away.
      const target = event.target as Element
      if ('hasPointerCapture' in target && target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId)
      }
      const focus = document.activeElement
      const focused = event.currentTarget.contains(focus)
        ? focus?.getAttribute('data-focus') === 'move'
          ? 'move'
          : 'frame'
        : undefined
      pressed.current = { panelId, pointerId, x: event.clientX, y: event.clientY, focused }
    },
    /** Puts the page back; false when none was being carried. */
    cancel: () => end() !== undefined,
    /** Whether the click at hand is the end of a drag, not a press. */
    endedDrag: () => justDropped.current,
  }
}
