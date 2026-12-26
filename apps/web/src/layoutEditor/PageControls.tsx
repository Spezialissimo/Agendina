import {
  contentKey,
  panelContent,
  setPanelContent,
  type PanelNode,
  type PanelSide,
} from '@agendina/core'
import { useMemo } from 'react'
import { GripIcon, PlusIcon } from '../app/icons.tsx'
import { ArrangeGroup } from './ArrangeGroup.tsx'
import { useEditor } from './editorContext.ts'
import { canRemovePage, choicesFor, contentLabel, unavailableFor } from './pageChoices.ts'
import { useKeptInWindow } from './useKeptInWindow.ts'

/** The buttons on each side of a page, which add a page there. */
const SIDES: { side: PanelSide; label: string }[] = [
  { side: 'top', label: 'Add a page above' },
  { side: 'bottom', label: 'Add a page below' },
  { side: 'left', label: 'Add a page on the left' },
  { side: 'right', label: 'Add a page on the right' },
]

/** The controls of the selected page: move, what it shows, remove, add, and arrange. */
export function PageControls({ node }: { node: PanelNode }) {
  const { layout, move, change, grab, addPage, removePage, arrangeClosed } = useEditor()
  const current = panelContent(node.panel)
  const choices = choicesFor(current)
  // Each tries the change on a copy of the layout: once per layout.
  const unavailable = useMemo(() => unavailableFor(layout, node.id), [layout, node.id])
  const canRemove = useMemo(() => canRemovePage(layout, node.id), [layout, node.id])
  const moving = move.panelId === node.id
  const toolbar = useKeptInWindow()

  return (
    <>
      <div ref={toolbar} className="editor-toolbar">
        <button
          type="button"
          className="button quiet editor-move"
          aria-label="Move this page: drag, or press and use the arrow keys"
          aria-pressed={moving}
          data-focus="move"
          data-handle
          onPointerDown={(event) => {
            grab(node.id, event)
          }}
          onClick={(event) => {
            // Safari does not focus a clicked button, and the arrows go to the focused one.
            event.currentTarget.focus()
            move.toggle(node.id)
          }}
          onKeyDown={move.onKeyDown}
          onBlur={move.end}
        >
          <GripIcon />
          Move
        </button>
        <select
          className="field-control"
          aria-label="Page shows"
          value={contentKey(current)}
          onChange={(event) => {
            const chosen = choices
              .flatMap((choice) => choice.contents)
              .find((content) => contentKey(content) === event.target.value)
            if (chosen !== undefined) change(setPanelContent(layout, node.id, chosen))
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
          className="button quiet editor-remove"
          // The note itself is not touched: only its place on the screen goes.
          title="Take this page off the layout (what is written in it is kept)"
          disabled={!canRemove}
          onClick={() => {
            removePage(node.id)
          }}
        >
          Remove
        </button>
      </div>
      {SIDES.map(({ side, label }) => (
        <button
          key={side}
          type="button"
          className={`editor-add editor-add-${side}`}
          aria-label={label}
          title={label}
          onClick={() => {
            addPage(node.id, side)
          }}
        >
          <PlusIcon />
        </button>
      ))}
      {!arrangeClosed && <ArrangeGroup panelId={node.id} />}
    </>
  )
}
