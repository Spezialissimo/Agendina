import {
  DRAWER_EDGES,
  MAX_LAYOUT_NAME,
  addDrawer,
  addPanel,
  arrangeGroup,
  contentKey,
  layoutProblems,
  movePanel,
  panelContent,
  panelsOf,
  removeDrawer,
  removePanel,
  setDrawerCloseOnBlur,
  setDrawerSize,
  setPanelContent,
  setSplitSizes,
  shiftPanel,
  type Arrangement,
  type Edge,
  type Layout,
  type LayoutNode,
  type PanelContent,
  type PanelNode,
  type PanelSide,
} from '@agendina/core'
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { DrawerSeparator, drawerTracks } from './DrawerFrame.tsx'
import { SplitView } from './LayoutView.tsx'
import { dropTarget, measurePanels, useGlidingPanels, type PanelRect } from './layoutDrag.ts'

interface Props {
  /** The layout as edited so far; nothing is saved until `onSave`. */
  layout: Layout
  /** The name the layout is saved with. */
  name: string
  onRename: (name: string) => void
  onChange: (layout: Layout) => void
  onCancel: () => void
  onSave: () => void
}

/** The pages offered in a panel's list: a few days and weeks around the selected one. */
const OFFSETS = {
  day: [-3, -2, -1, 0, 1, 2, 3],
  week: [-2, -1, 0, 1, 2],
}

/** How far the pointer travels with the button down before a page is picked up. */
const DRAG_THRESHOLD_PX = 6

/** How each edge is named: "Left drawer", "Add a drawer on the left". */
const EDGE_NAMES: Record<Edge, { title: string; where: string }> = {
  top: { title: 'Top drawer', where: 'at the top' },
  left: { title: 'Left drawer', where: 'on the left' },
  right: { title: 'Right drawer', where: 'on the right' },
  bottom: { title: 'Bottom drawer', where: 'at the bottom' },
}

/** Along a row for the left and right drawers: their size is a share of the width. */
const ROW: Record<Edge, boolean> = { top: false, left: true, right: true, bottom: false }

/** A page being carried to another place. */
interface Drag {
  panelId: string
  label: string
  /** The layout when the page was picked up, and where its pages were on the screen. */
  base: Layout
  rects: PanelRect[]
  /** The layout as it would be if the page were dropped now: shown while dragging. */
  preview: Layout
  /** The page and side under the pointer that `preview` was made for. */
  over: string | undefined
  x: number
  y: number
  /** The card that follows the pointer: its size, and where on it the pointer holds it (0 to 1). */
  card: { width: number; height: number; holdX: number; holdY: number }
}

/** The carried card is at most this big, so that the pages behind it stay in view. */
const CARD_MAX = { width: 340, height: 220 }

/** Where the carried card is on the screen. */
function cardRect({ x, y, card }: Drag) {
  return {
    left: x - card.holdX * card.width,
    top: y - card.holdY * card.height,
    width: card.width,
    height: card.height,
  }
}

function cardTransform(drag: Drag): string {
  const { left, top } = cardRect(drag)
  return `translate(${String(left)}px, ${String(top)}px) rotate(1.5deg)`
}

/** The buttons on each side of a page: add a page there, move the page that way. */
const SIDES: { side: PanelSide; arrow: string; add: string; move: string }[] = [
  { side: 'left', arrow: '←', add: 'Add page on the left', move: 'Move page left' },
  { side: 'right', arrow: '→', add: 'Add page on the right', move: 'Move page right' },
  { side: 'top', arrow: '↑', add: 'Add page above', move: 'Move page up' },
  { side: 'bottom', arrow: '↓', add: 'Add page below', move: 'Move page down' },
]

/** How a group can be arranged; the select's value is the type and direction. */
const ARRANGEMENTS: { value: string; label: string; arrangement: Arrangement }[] = [
  { value: 'split-row', label: 'Side by side', arrangement: { type: 'split', direction: 'row' } },
  { value: 'split-column', label: 'Stacked', arrangement: { type: 'split', direction: 'column' } },
  {
    value: 'accordion-column',
    label: 'One at a time, stacked',
    arrangement: { type: 'accordion', direction: 'column' },
  },
  {
    value: 'accordion-row',
    label: 'One at a time, side by side',
    arrangement: { type: 'accordion', direction: 'row' },
  },
]

/** For the panels: which one is being dragged, and how to pick one up. */
const DragContext = createContext<{
  dragging: string | undefined
  grab: (panelId: string, label: string, x: number, y: number) => void
}>({ dragging: undefined, grab: () => undefined })

export function contentLabel(content: PanelContent): string {
  if (content.kind === 'calendar') return 'Calendar'
  if (content.kind === 'weekStrip') return 'Week strip'
  const { kind, offset } = content
  if (offset === 0) return `Selected ${kind}`
  const side = offset < 0 ? 'before' : 'after'
  const distance = Math.abs(offset)
  if (distance === 1) return `${kind === 'day' ? 'Day' : 'Week'} ${side}`
  return `${String(distance)} ${kind}s ${side}`
}

function contentHint(content: PanelContent): string {
  if (content.kind === 'calendar') return 'A month to pick a day from.'
  if (content.kind === 'weekStrip') return 'The days of the week, to pick one.'
  return content.offset === 0
    ? `The ${content.kind} you select.`
    : `Written in where it is, next to the ${content.kind} you select.`
}

/** A change is offered only if the layout still works after it. */
function allowed(change: () => Layout): boolean {
  try {
    return layoutProblems(change()).length === 0
  } catch {
    return false
  }
}

/** The pages a panel showing `current` can be set to, grouped as in its list. */
function choicesFor(current: PanelContent): { group: string; contents: PanelContent[] }[] {
  const pagesOf = (kind: keyof typeof OFFSETS): PanelContent[] => {
    const offsets = OFFSETS[kind]
    // A page set elsewhere (the API) is still shown.
    const all =
      current.kind !== kind || offsets.includes(current.offset)
        ? offsets
        : [...offsets, current.offset].sort((a, b) => a - b)
    return all.map((offset) => ({ kind, offset }))
  }
  return [
    { group: 'Days', contents: pagesOf('day') },
    { group: 'Weeks', contents: pagesOf('week') },
    { group: 'Navigation', contents: [{ kind: 'weekStrip' }, { kind: 'calendar' }] },
  ]
}

/** Which of a panel's controls are offered. */
interface PanelChecks {
  /** The `contentKey`s of the pages it cannot be set to. */
  unavailable: Set<string>
  canDelete: boolean
  canShift: Record<PanelSide, boolean>
}

/**
 * Every panel's checks at once, once per layout: each one tries the change on a copy of the
 * layout, too slow to repeat on every render while a page is dragged.
 */
function checksOf(layout: Layout): Map<string, PanelChecks> {
  return new Map(
    panelsOf(layout).map((node) => {
      const current = panelContent(node.panel)
      const unavailable = new Set(
        choicesFor(current)
          .flatMap(({ contents }) => contents)
          .filter(
            (content) =>
              contentKey(content) !== contentKey(current) &&
              !allowed(() => setPanelContent(layout, node.id, content)),
          )
          .map(contentKey),
      )
      const canShift = Object.fromEntries(
        SIDES.map(({ side }) => [side, allowed(() => shiftPanel(layout, node.id, side))]),
      ) as Record<PanelSide, boolean>
      const canDelete = allowed(() => removePanel(layout, node.id))
      return [node.id, { unavailable, canDelete, canShift }]
    }),
  )
}

/**
 * Edits the layout in place of the pages: each page is a placeholder with its controls, splits
 * keep their splitters. Works on a draft, like the template editor (ADR 0005).
 */
export function LayoutEditor({ layout, name, onRename, onChange, onCancel, onSave }: Props) {
  const titleId = useId()
  const pages = useRef<HTMLDivElement>(null)
  const pressed = useRef<{ panelId: string; label: string; x: number; y: number } | undefined>(
    undefined,
  )
  // The drag as the pointer handlers see it (always current) and as it is rendered.
  const carried = useRef<Drag | undefined>(undefined)
  const [drag, setDrag] = useState<Drag | undefined>(undefined)
  const card = useRef<HTMLDivElement>(null)
  const shown = drag?.preview ?? layout
  const checks = useMemo(() => checksOf(shown), [shown])
  // Also when a drag starts or ends: the page then glides from the card into its place.
  const glideFrom = useGlidingPanels(pages, shown, drag?.panelId)

  useEffect(() => {
    const update = (next: Drag | undefined) => {
      carried.current = next
      setDrag(next)
    }
    const move = (event: PointerEvent) => {
      const start = pressed.current
      if (start === undefined) return
      const { clientX: x, clientY: y } = event
      let current = carried.current
      if (current === undefined) {
        if (Math.hypot(x - start.x, y - start.y) < DRAG_THRESHOLD_PX) return
        const rects = measurePanels(pages.current)
        const own = rects.find((r) => r.id === start.panelId)
        current = {
          panelId: start.panelId,
          label: start.label,
          base: layout,
          rects,
          preview: layout,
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
      let { preview } = current
      if (hit !== undefined && over !== current.over) {
        preview =
          hit.id === current.panelId
            ? current.base
            : moved(current.base, current.panelId, hit.id, hit.side)
      }
      update({ ...current, preview, over, x, y })
    }
    const drop = () => {
      const dropped = carried.current
      pressed.current = undefined
      if (dropped === undefined) return
      glideFrom(dropped.panelId, cardRect(dropped))
      update(undefined)
      if (dropped.preview !== dropped.base) onChange(dropped.preview)
    }
    const cancel = () => {
      pressed.current = undefined
      const dropped = carried.current
      if (dropped === undefined) return
      glideFrom(dropped.panelId, cardRect(dropped))
      update(undefined)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
    }
  }, [layout, onChange, glideFrom])

  return (
    <section
      className="layout-editor"
      aria-labelledby={titleId}
      data-dragging={drag !== undefined || undefined}
    >
      <header className="layout-editor-bar">
        <div>
          <h3 id={titleId}>Layout</h3>
          <p className="hint">
            Choose the pages on the screen and how they are arranged. Drag a page to move it, drag
            between two pages to resize them. Nothing changes until you save.
          </p>
          <label className="layout-editor-name">
            Name
            <input
              type="text"
              value={name}
              maxLength={MAX_LAYOUT_NAME}
              onChange={(event) => {
                onRename(event.target.value)
              }}
            />
          </label>
        </div>
        <div className="conflict-actions">
          <button type="button" className="link" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={layoutProblems(layout).length > 0}
            onClick={onSave}
          >
            Save layout
          </button>
        </div>
      </header>
      <div className="layout-editor-pages" ref={pages}>
        <DragContext
          value={{
            dragging: drag?.panelId,
            grab: (panelId, label, x, y) => {
              pressed.current = { panelId, label, x, y }
            },
          }}
        >
          <EditorFrame layout={shown} checks={checks} onChange={onChange} />
        </DragContext>
      </div>
      {drag !== undefined && (
        // The page being carried, under the pointer where it was taken.
        <div
          ref={card}
          className="layout-panel layout-drag-card"
          aria-hidden="true"
          style={{
            width: drag.card.width,
            height: drag.card.height,
            transform: cardTransform(drag),
          }}
        >
          <div className="layout-panel-body">
            <p className="layout-panel-title">{drag.label}</p>
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * `base` with the page `panelId` moved next to `targetId`, or `base` itself when that move would
 * not work (e.g. it would leave the main area without a page).
 */
function moved(base: Layout, panelId: string, targetId: string, side: PanelSide): Layout {
  const next = (() => {
    try {
      return movePanel(base, panelId, targetId, side)
    } catch {
      return undefined
    }
  })()
  return next !== undefined && layoutProblems(next).length === 0 ? next : base
}

/**
 * The main area with the drawers around it, as on the planner (DrawerFrame.tsx) but each always
 * open at its size, with its own controls; an edge without a drawer offers to add one.
 */
function EditorFrame({ layout, checks, onChange }: Omit<NodeProps, 'node'>) {
  const frame = useRef<HTMLDivElement>(null)
  // The size shown while a drawer's separator is dragged; the layout changes when it is let go.
  const [resizing, setResizing] = useState<{ edge: Edge; size: number } | undefined>()
  const sizeOf = (edge: Edge) =>
    resizing?.edge === edge ? resizing.size : (layout.drawers[edge]?.size ?? 0)
  const style = drawerTracks(
    Object.fromEntries(
      DRAWER_EDGES.filter((edge) => layout.drawers[edge] !== undefined).map((edge) => [
        edge,
        sizeOf(edge),
      ]),
    ),
  )
  /** The length of the pages area along the drawer's axis, which its size is a share of. */
  const extent = (edge: Edge) => {
    const rect = frame.current?.getBoundingClientRect()
    const length = (ROW[edge] ? rect?.width : rect?.height) ?? 0
    return length > 0 ? length : 1
  }

  return (
    <div ref={frame} className="drawer-frame layout-editor-frame" style={style}>
      <div className="drawer-main">
        <Node node={layout.main} layout={layout} checks={checks} onChange={onChange} />
      </div>
      {DRAWER_EDGES.map((edge) => {
        const drawer = layout.drawers[edge]
        const { title, where } = EDGE_NAMES[edge]
        if (drawer === undefined) {
          const add = `Add a drawer ${where}`
          return (
            <div key={edge} className="drawer" data-drawer={edge}>
              <button
                type="button"
                className="drawer-button"
                aria-label={add}
                title={add}
                onClick={() => {
                  onChange(addDrawer(layout, edge))
                }}
              >
                <span aria-hidden="true">+</span>
              </button>
            </div>
          )
        }
        return (
          <div
            key={edge}
            className="drawer"
            data-drawer={edge}
            data-open
            role="group"
            aria-label={title}
          >
            <div className="layout-drawer">
              <div className="layout-split-bar layout-drawer-bar">
                <span className="layout-drawer-title">{title}</span>
                <label>
                  <input
                    type="checkbox"
                    checked={drawer.closeOnBlur}
                    onChange={(event) => {
                      onChange(setDrawerCloseOnBlur(layout, edge, event.target.checked))
                    }}
                  />
                  Close when focus leaves it
                </label>
                <button
                  type="button"
                  className="link"
                  // Like deleting a page: what is written in the drawer's pages is kept.
                  disabled={!allowed(() => removeDrawer(layout, edge))}
                  onClick={() => {
                    onChange(removeDrawer(layout, edge))
                  }}
                >
                  Remove {edge} drawer
                </button>
              </div>
              <div className="drawer-pages">
                <Node node={drawer.node} layout={layout} checks={checks} onChange={onChange} />
              </div>
            </div>
            <DrawerSeparator
              edge={edge}
              size={sizeOf(edge)}
              extent={() => extent(edge)}
              onDrag={(size) => {
                setResizing(size === undefined ? undefined : { edge, size })
              }}
              onCommit={(size) => {
                setResizing(undefined)
                onChange(setDrawerSize(layout, edge, size))
              }}
            />
          </div>
        )
      })}
    </div>
  )
}

interface NodeProps extends Pick<Props, 'layout' | 'onChange'> {
  node: LayoutNode
  checks: Map<string, PanelChecks>
}

function Node({ node, layout, checks, onChange }: NodeProps) {
  if (node.type === 'panel') {
    return <Panel node={node} layout={layout} checks={checks} onChange={onChange} />
  }
  return (
    <div className="layout-split">
      <label className="layout-split-bar">
        Arrange pages
        <select
          value={`${node.type}-${node.direction}`}
          onChange={(event) => {
            const chosen = ARRANGEMENTS.find(({ value }) => value === event.target.value)
            if (chosen !== undefined) onChange(arrangeGroup(layout, node.id, chosen.arrangement))
          }}
        >
          {ARRANGEMENTS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <SplitView
        split={node}
        resizable={node.type === 'split'}
        onResize={(splitId, sizes) => {
          onChange(setSplitSizes(layout, splitId, sizes))
        }}
        renderChild={(child) => (
          <Node node={child} layout={layout} checks={checks} onChange={onChange} />
        )}
      />
    </div>
  )
}

function Panel({ node, layout, checks, onChange }: { node: PanelNode } & NodeProps) {
  const current = panelContent(node.panel)
  const label = contentLabel(current)
  const { dragging, grab } = useContext(DragContext)
  if (dragging === node.id) {
    // The page is in the air: this is the empty place it would land in.
    return (
      <div
        className="layout-panel layout-panel-slot"
        role="group"
        aria-label={`${label} panel`}
        data-panel-id={node.id}
      />
    )
  }
  const choices = choicesFor(current)
  const { unavailable, canDelete, canShift } = checks.get(node.id) ?? {
    unavailable: new Set<string>(),
    canDelete: false,
    canShift: { left: false, right: false, top: false, bottom: false },
  }
  return (
    <div
      className="layout-panel"
      role="group"
      aria-label={`${label} panel`}
      data-selected={('offset' in current && current.offset === 0) || undefined}
      data-panel-id={node.id}
      data-week-strip={current.kind === 'weekStrip' || undefined}
      // The whole page is picked up, from anywhere on it but its controls.
      onPointerDown={(event) => {
        if (event.button !== 0) return
        if ((event.target as Element).closest('select, button, label') !== null) return
        grab(node.id, label, event.clientX, event.clientY)
      }}
    >
      {/* Its own box, so that it keeps its shape while the page glides (layoutDrag.ts). */}
      <div className="layout-panel-body" data-panel-body>
        <div className="layout-panel-main">
          <div className="layout-panel-handle">
            <p className="layout-panel-title">{label}</p>
            <p className="hint">{contentHint(current)}</p>
          </div>
          <div className="layout-panel-center">
            <select
              aria-label="Shows"
              value={contentKey(current)}
              onChange={(event) => {
                const chosen = choices
                  .flatMap((choice) => choice.contents)
                  .find((content) => contentKey(content) === event.target.value)
                if (chosen !== undefined) onChange(setPanelContent(layout, node.id, chosen))
              }}
            >
              {choices.map(({ group, contents }) => (
                <optgroup key={group} label={group}>
                  {contents.map((content) => (
                    <option
                      key={contentKey(content)}
                      value={contentKey(content)}
                      disabled={unavailable.has(contentKey(content))}
                    >
                      {contentLabel(content)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button
              type="button"
              className="layout-panel-delete"
              // The note itself is not touched: only its place on the screen goes.
              title="Take this page off the layout (what is written in it is kept)"
              disabled={!canDelete}
              onClick={() => {
                onChange(removePanel(layout, node.id))
              }}
            >
              Delete page
            </button>
          </div>
        </div>
        {SIDES.map(({ side, arrow, add, move }) => (
          <div key={side} className={`layout-panel-edge layout-panel-edge-${side}`}>
            <button
              type="button"
              aria-label={add}
              title={add}
              onClick={() => {
                onChange(addPanel(layout, node.id, side))
              }}
            >
              <span aria-hidden="true">+</span>
            </button>
            <button
              type="button"
              aria-label={move}
              title={move}
              disabled={!canShift[side]}
              onClick={() => {
                onChange(shiftPanel(layout, node.id, side))
              }}
            >
              <span aria-hidden="true">{arrow}</span>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
