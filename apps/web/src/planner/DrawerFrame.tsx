import {
  DRAWER_EDGES,
  MAX_DRAWER_SIZE,
  MIN_DRAWER_SIZE,
  type Edge,
  type ResolvedLayout,
  type ResolvedNode,
} from '@agendina/core'
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { arrowStep, KEYBOARD_STEP, useSeparatorDrag } from './separator.ts'

interface Props {
  layout: ResolvedLayout
  /** The drawers on show; edges without a drawer in `layout` are ignored. */
  openDrawers: readonly Edge[]
  /** The drawer's button was pressed. */
  onToggle: (edge: Edge) => void
  /** Focus or a pointer press landed in the pages outside a drawer that closes then. */
  onClose: (edge: Edge) => void
  /** Whether the drawers can be resized (a preset's keep the size it ships with). */
  resizable: boolean
  /** Called with a drawer's new size when the user finishes resizing it. */
  onResizeDrawer: (edge: Edge, size: number) => void
  /** `parent`: how a drawer lies beside the main area (left and right in a row); none for it. */
  renderNode: (node: ResolvedNode, parent?: 'row' | 'column') => ReactNode
}

/** Along a row for the left and right drawers; which way their size grows on screen. */
const ROW: Record<Edge, boolean> = { top: false, left: true, right: true, bottom: false }
const GROWS: Record<Edge, 1 | -1> = { top: 1, left: 1, right: -1, bottom: -1 }

/**
 * The main area with the layout's drawers around it, each pushing it aside when open: top and
 * bottom ones across the whole width, left and right ones between them. A closed drawer is a strip
 * with its button; its pages are not rendered.
 */
export function DrawerFrame({
  layout,
  openDrawers,
  onToggle,
  onClose,
  resizable,
  onResizeDrawer,
  renderNode,
}: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const id = useId()
  const isOpen = (edge: Edge) => layout.drawers[edge] !== undefined && openDrawers.includes(edge)

  const key = DRAWER_EDGES.map((edge) => layout.drawers[edge]?.size).join()
  const [dragged, setDragged] = useState<{ key: string; edge: Edge; size: number } | undefined>()
  // A size coming from settings (e.g. saved on another device) ends what was shown while dragging.
  if (dragged !== undefined && dragged.key !== key) setDragged(undefined)
  const sizeOf = (edge: Edge) =>
    dragged?.edge === edge ? dragged.size : (layout.drawers[edge]?.size ?? 0)

  const closeOutside = useEffectEvent((target: EventTarget | null) => {
    if (!(target instanceof Node) || frame.current?.contains(target) !== true) return
    for (const edge of DRAWER_EDGES) {
      if (!isOpen(edge) || layout.drawers[edge]?.closeOnBlur !== true) continue
      const drawer = frame.current.querySelector(`:scope > [data-drawer="${edge}"]`)
      if (drawer !== null && !drawer.contains(target)) onClose(edge)
    }
  })
  useEffect(() => {
    // Only presses and focus in the pages count: pop-ups are inside the drawer they come from,
    // and dialogs and the top bar are outside the frame.
    const listener = (event: Event) => {
      closeOutside(event.target)
    }
    document.addEventListener('focusin', listener, true)
    document.addEventListener('pointerdown', listener, true)
    return () => {
      document.removeEventListener('focusin', listener, true)
      document.removeEventListener('pointerdown', listener, true)
    }
  }, [])

  /** The length of the pages area along the drawer's axis, which its size is a share of. */
  const extent = (edge: Edge) => {
    const rect = frame.current?.getBoundingClientRect()
    const length = (ROW[edge] ? rect?.width : rect?.height) ?? 0
    return length > 0 ? length : 1
  }

  const hasDrawers = DRAWER_EDGES.some((edge) => layout.drawers[edge] !== undefined)
  const style = drawerTracks(
    Object.fromEntries(DRAWER_EDGES.filter(isOpen).map((edge) => [edge, sizeOf(edge)])),
    DRAWER_EDGES.filter((edge) => {
      const node = layout.drawers[edge]?.node
      return node?.type === 'panel' && node.view.type === 'weekStrip'
    }),
  )

  return (
    <div ref={frame} className="drawer-frame" style={style}>
      <div
        className="drawer-main"
        style={hasDrawers ? { viewTransitionName: 'drawer-main' } : undefined}
      >
        {renderNode(layout.main)}
      </div>
      {DRAWER_EDGES.map((edge) => {
        const drawer = layout.drawers[edge]
        if (drawer === undefined) return null
        const open = isOpen(edge)
        const pagesId = `${id}-${edge}-drawer`
        return (
          <div
            key={edge}
            className="drawer"
            data-drawer={edge}
            data-open={open || undefined}
            style={{ viewTransitionName: `drawer-${edge}` }}
          >
            {open && (
              <div id={pagesId} className="drawer-pages">
                {renderNode(drawer.node, ROW[edge] ? 'row' : 'column')}
              </div>
            )}
            <button
              type="button"
              className="drawer-button"
              aria-label={`${open ? 'Close' : 'Open'} ${edge} drawer`}
              title={`${open ? 'Close' : 'Open'} ${edge} drawer`}
              aria-expanded={open}
              aria-controls={open ? pagesId : undefined}
              onClick={() => {
                onToggle(edge)
              }}
            >
              <span className="drawer-glyph" aria-hidden="true">
                »
              </span>
            </button>
            {open && resizable && (
              <DrawerSeparator
                edge={edge}
                size={sizeOf(edge)}
                extent={() => extent(edge)}
                onDrag={(size) => {
                  setDragged(size === undefined ? undefined : { key, edge, size })
                }}
                onCommit={(size) => {
                  setDragged({ key, edge, size })
                  onResizeDrawer(edge, size)
                }}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * The tracks of a `.drawer-frame` grid: each drawer in `open` takes its share of the room, the main
 * area what is left; the other edges take only what they need (a closed strip, or nothing).
 */
export function drawerTracks(
  open: Partial<Record<Edge, number>>,
  /** Edges whose drawer is never smaller than its content (a week strip, which must not be cut). */
  fitContent: readonly Edge[] = [],
): CSSProperties {
  const track = (edge: Edge) => {
    const size = open[edge]
    if (size === undefined) return 'auto'
    return `minmax(${fitContent.includes(edge) ? 'min-content' : '0'}, ${String(size)}fr)`
  }
  const rest = (a: Edge, b: Edge) => `minmax(0, ${String(1 - (open[a] ?? 0) - (open[b] ?? 0))}fr)`
  return {
    gridTemplateColumns: `${track('left')} ${rest('left', 'right')} ${track('right')}`,
    gridTemplateRows: `${track('top')} ${rest('top', 'bottom')} ${track('bottom')}`,
  }
}

/** The separator on an open drawer's inner side, resizing it within its bounds. */
export function DrawerSeparator({
  edge,
  size,
  extent,
  onDrag,
  onCommit,
}: {
  edge: Edge
  size: number
  /** The length the size is a share of, in pixels. */
  extent: () => number
  /** Shows `size` while dragging; undefined goes back to the size in the layout. */
  onDrag: (size: number | undefined) => void
  onCommit: (size: number) => void
}) {
  const row = ROW[edge]
  const resized = (from: number, distance: number, length: number) =>
    clamp(from + (GROWS[edge] * distance) / length)
  const drag = useSeparatorDrag<{ from: number; length: number }>(row, {
    move: ({ from, length }, distance) => {
      onDrag(resized(from, distance, length))
    },
    end: ({ from, length }, distance) => {
      onCommit(resized(from, distance, length))
    },
    cancel: () => {
      onDrag(undefined)
    },
  })
  const onKeyDown = (event: KeyboardEvent) => {
    const step = arrowStep(event, row)
    if (step === 0) return
    event.preventDefault()
    onCommit(clamp(size + GROWS[edge] * step * KEYBOARD_STEP))
  }
  return (
    <div
      role="separator"
      aria-label={`Resize ${edge} drawer`}
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(size * 100)}
      aria-valuemin={Math.round(MIN_DRAWER_SIZE * 100)}
      aria-valuemax={Math.round(MAX_DRAWER_SIZE * 100)}
      tabIndex={0}
      className="separator"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        drag.start(event, { from: size, length: extent() })
      }}
      {...drag.handlers}
    />
  )
}

/** Within the drawer's bounds, rounded like split sizes to keep the settings readable. */
function clamp(size: number): number {
  return Math.round(Math.min(MAX_DRAWER_SIZE, Math.max(MIN_DRAWER_SIZE, size)) * 10000) / 10000
}
