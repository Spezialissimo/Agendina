import {
  DRAWER_EDGES,
  MAX_DRAWER_SIZE,
  MIN_DRAWER_SIZE,
  type Edge,
  type ResolvedLayout,
  type ResolvedNode,
} from '@agendina/core'
import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '../app/icons.tsx'
import { arrowStep, KEYBOARD_STEP, useSeparatorDrag } from './separator.ts'

interface Props {
  layout: ResolvedLayout
  /** The drawers on show; edges without a drawer in `layout` are ignored. */
  openDrawers: readonly Edge[]
  /** The drawer's button was pressed. */
  onToggle: (edge: Edge) => void
  /** Whether the drawers can be resized (a preset's keep the size it ships with). */
  resizable: boolean
  /** Called with a drawer's new size when the user finishes resizing it. */
  onResizeDrawer: (edge: Edge, size: number) => void
  renderNode: (node: ResolvedNode) => ReactNode
  /** Names the pages in `node`, for the strip of a closed drawer. */
  nameOf: (node: ResolvedNode) => string
}

/** Which way a drawer's size grows on screen, along the row. */
const GROWS: Record<Edge, 1 | -1> = { left: 1, right: -1 }

/**
 * The main area with the layout's drawers on its left and right, each pushing it aside when open.
 * A closed drawer is a strip with its button; its pages are not rendered. A drawer stays open or closed as the user left it.
 */
export function DrawerFrame({
  layout,
  openDrawers,
  onToggle,
  resizable,
  onResizeDrawer,
  renderNode,
  nameOf,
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

  /** The width of the pages area, which a drawer's size is a share of. */
  const extent = () => {
    const length = frame.current?.getBoundingClientRect().width ?? 0
    return length > 0 ? length : 1
  }

  const hasDrawers = DRAWER_EDGES.some((edge) => layout.drawers[edge] !== undefined)
  const style = drawerTracks(
    Object.fromEntries(DRAWER_EDGES.filter(isOpen).map((edge) => [edge, sizeOf(edge)])),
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
        const inside = nameOf(drawer.node)
        const name = open ? `Hide ${edge} drawer` : `Show ${edge} drawer: ${inside}`
        // Towards where the drawer's edge goes when pressed.
        const Chevron = (edge === 'left') === open ? ChevronLeftIcon : ChevronRightIcon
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
                {renderNode(drawer.node)}
              </div>
            )}
            <button
              type="button"
              className="drawer-handle"
              aria-label={name}
              title={name}
              aria-expanded={open}
              aria-controls={open ? pagesId : undefined}
              onClick={() => {
                onToggle(edge)
              }}
            >
              <Chevron />
              {!open && <span className="drawer-name">{inside}</span>}
            </button>
            {open && resizable && (
              <DrawerSeparator
                edge={edge}
                size={sizeOf(edge)}
                extent={extent}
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
 * The columns of a `.drawer-frame` grid: each drawer in `open` takes its share of the room, the
 * main area what is left; the other edges take only what they need (a closed strip, or nothing).
 */
export function drawerTracks(open: Partial<Record<Edge, number>>): CSSProperties {
  const track = (edge: Edge) => {
    const size = open[edge]
    return size === undefined ? 'auto' : `minmax(0, ${String(size)}fr)`
  }
  const rest = 1 - (open.left ?? 0) - (open.right ?? 0)
  return {
    gridTemplateColumns: `${track('left')} minmax(0, ${String(rest)}fr) ${track('right')}`,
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
  const resized = (from: number, distance: number, length: number) =>
    clamp(from + (GROWS[edge] * distance) / length)
  const drag = useSeparatorDrag<{ from: number; length: number }>(true, {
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
    const step = arrowStep(event, true)
    if (step === 0) return
    event.preventDefault()
    onCommit(clamp(size + GROWS[edge] * step * KEYBOARD_STEP))
  }
  return (
    <div
      role="separator"
      aria-label={`Resize ${edge} drawer`}
      aria-orientation="vertical"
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
