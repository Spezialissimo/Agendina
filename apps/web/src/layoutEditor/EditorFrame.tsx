import {
  DRAWER_EDGES,
  setDrawerSize,
  setWeekStrip,
  weekDays,
  type DayKey,
  type Edge,
} from '@agendina/core'
import { useRef, useState } from 'react'
import { useLocale } from '../app/AppProviders.tsx'
import { PlusIcon } from '../app/icons.tsx'
import { Switch } from '../app/Switch.tsx'
import { DrawerSeparator, drawerTracks } from '../planner/DrawerFrame.tsx'
import { format, weekTitle } from '../planner/weeks.ts'
import { useEditor } from './editorContext.ts'
import { EditorNode, holds } from './EditorNode.tsx'
import { canRemoveDrawer } from './pageChoices.ts'

const EDGE_TITLES: Record<Edge, string> = { left: 'Left drawer', right: 'Right drawer' }

/** The screen around the pages: the week strip's row, and the drawers or the room for them. */
export function EditorFrame() {
  return (
    <>
      <TopRow />
      <Drawers />
    </>
  )
}

function TopRow() {
  const { layout, change, focus } = useEditor()
  return (
    <section className="editor-top" aria-label="Top" data-hidden={!layout.weekStrip || undefined}>
      <span className="editor-top-name">Top</span>
      {layout.weekStrip ? (
        <StripPicture focus={focus} />
      ) : (
        <span className="editor-top-hidden">Hidden, with Today and the calendar.</span>
      )}
      <span className="editor-top-switch">
        <span aria-hidden="true">Week strip</span>
        <Switch
          label="Week strip"
          checked={layout.weekStrip}
          onChange={(shown) => {
            change(setWeekStrip(layout, shown))
          }}
        />
      </span>
    </section>
  )
}

/** What the top bar's week strip shows, to look at. */
function StripPicture({ focus }: { focus: DayKey }) {
  const { weekRule } = useEditor()
  const locale = useLocale()
  return (
    <div className="editor-strip" aria-hidden="true">
      <strong>{weekTitle(focus, weekRule)}</strong>
      {weekDays(focus, weekRule).map((day) => (
        <span key={day} data-selected={day === focus || undefined}>
          {format(day, locale, { weekday: 'short' })}{' '}
          <b>{format(day, locale, { day: 'numeric' })}</b>
        </span>
      ))}
      <b>Today</b>
    </div>
  )
}

/**
 * The main area with the drawers around it, as on the planner (DrawerFrame.tsx) but each always
 * open at its size; an edge without a drawer offers to add one.
 */
function Drawers() {
  const { layout, selected, change, addDrawer, removeDrawer } = useEditor()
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
  /** The width of the pages area, which a drawer's size is a share of. */
  const extent = () => {
    const length = frame.current?.getBoundingClientRect().width ?? 0
    return length > 0 ? length : 1
  }

  return (
    <div ref={frame} className="drawer-frame layout-editor-frame" style={style}>
      <div className="drawer-main">
        <EditorNode node={layout.main} />
      </div>
      {DRAWER_EDGES.map((edge) => {
        const drawer = layout.drawers[edge]
        if (drawer === undefined) {
          return (
            <div key={edge} className="drawer" data-drawer={edge}>
              <button
                type="button"
                className="editor-add-drawer"
                onClick={() => {
                  addDrawer(edge)
                }}
              >
                <span>
                  <PlusIcon />
                  Add {edge} drawer
                </span>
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
            aria-label={EDGE_TITLES[edge]}
          >
            <div className="editor-drawer">
              <div className="editor-drawer-bar">
                <span>{EDGE_TITLES[edge]}</span>
                {holds(drawer.node, selected) && (
                  <button
                    type="button"
                    className="button quiet"
                    // Like removing a page: what is written in the drawer's pages is kept.
                    disabled={!canRemoveDrawer(layout, edge)}
                    onClick={() => {
                      removeDrawer(edge)
                    }}
                  >
                    Remove drawer
                  </button>
                )}
              </div>
              <div className="drawer-pages">
                <EditorNode node={drawer.node} />
              </div>
            </div>
            <DrawerSeparator
              edge={edge}
              size={sizeOf(edge)}
              extent={extent}
              onDrag={(size) => {
                setResizing(size === undefined ? undefined : { edge, size })
              }}
              onCommit={(size) => {
                setResizing(undefined)
                change(setDrawerSize(layout, edge, size))
              }}
            />
          </div>
        )
      })}
    </div>
  )
}
