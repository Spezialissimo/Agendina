import {
  MAX_LAYOUT_NAME,
  addDrawer,
  addPanel,
  layoutProblems,
  panelContent,
  panelsOf,
  removeDrawer,
  removePanel,
  resolveNode,
  treesOf,
  type DayKey,
  type Layout,
  type LayoutNode,
  type WeekRule,
} from '@agendina/core'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import { ConfirmDialog } from '../app/ConfirmDialog.tsx'
import { useLeaveGuard } from '../app/useLeaveGuard.ts'
import { PagePreview } from '../planner/PagePreview.tsx'
import { PlannerContext } from '../planner/PlannerContext.tsx'
import { layoutEditPath } from '../settings/settingsPath.ts'
import { EditorContext, type Editor } from './editorContext.ts'
import { EditorFrame } from './EditorFrame.tsx'
import { holds } from './EditorNode.tsx'
import { contentLabel, newPage, pageName } from './pageChoices.ts'
import { cardTransform, useDragPage, type Drag } from './useDragPage.ts'
import { useKeyboardMove } from './useKeyboardMove.ts'
import type { LayoutDraft } from './useLayoutDraft.ts'

interface Props {
  /** The layout as edited so far; nothing is saved until `onSave`. */
  draft: LayoutDraft
  /** The day whose pages are shown. */
  focus: DayKey
  weekRule: WeekRule
  onRename: (name: string) => void
  onChange: (layout: Layout) => void
  /** Saves, and returns the saved layout's id; undefined when that failed. */
  onSave: () => Promise<string | undefined>
  /** Leaves the editor, for the card of layout `id`. */
  onClose: (id: string | undefined) => void
}

/** What the focus is to be put on once the change that was made is on show. */
interface FocusRequest {
  panelId: string
  part: 'frame' | 'move'
}

/**
 * Edits a layout on its own pages, read-only: one page is selected at a time, and only that one
 * has controls. Works on a draft, like the template editor (ADR 0005).
 */
export function LayoutEditor(props: Props) {
  const { draft, focus, weekRule, onRename, onChange, onSave, onClose } = props
  const { layout, name, original } = draft
  const root = useRef<HTMLElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string>()
  const [arrangeClosed, setArrangeClosed] = useState(false)
  const [opened, setOpened] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [saved, setSaved] = useState<{ id: string }>()
  const focusRequest = useRef<FocusRequest>(undefined)

  /** Opens the accordion children around the page. */
  const reveal = (next: Layout, panelId: string) => {
    const openings: Record<string, string> = {}
    const walk = (node: LayoutNode) => {
      if (node.type === 'panel') return
      for (const child of node.children) {
        if (node.type === 'accordion' && holds(child.node, panelId)) {
          openings[node.id] = child.node.id
        }
        walk(child.node)
      }
    }
    treesOf(next).forEach(walk)
    setOpened((current) => ({ ...current, ...openings }))
  }

  const move = useKeyboardMove(layout, (next, panelId) => {
    // The page may be drawn anew elsewhere: the arrows stay with its Move button.
    focusRequest.current = { panelId, part: 'move' }
    onChange(next)
  })
  const dragging = useDragPage(pages, layout, (next, panelId) => {
    reveal(next, panelId)
    onChange(next)
  })
  const { drag, shown } = dragging

  const select = (panelId: string | undefined, next: Layout = layout) => {
    setSelected(panelId)
    setArrangeClosed(false)
    if (panelId !== move.panelId) move.end()
    if (panelId !== undefined) reveal(next, panelId)
  }
  const selectAdded = (next: Layout) => {
    const added = newPage(layout, next)
    onChange(next)
    select(added, next)
    if (added !== undefined) focusRequest.current = { panelId: added, part: 'frame' }
  }

  const editor: Editor = {
    layout: shown,
    focus,
    weekRule,
    selected,
    arrangeClosed,
    drag,
    opened,
    move,
    change: onChange,
    select: (panelId) => {
      if (panelId !== undefined) {
        // The click that ends a drag is not a press.
        if (dragging.endedDrag()) return
        focusRequest.current = { panelId, part: 'frame' }
      }
      select(panelId)
    },
    open: (accordionId, childId) => {
      setOpened((current) => ({ ...current, [accordionId]: childId }))
    },
    grab: dragging.grab,
    addPage: (panelId, side) => {
      selectAdded(addPanel(layout, panelId, side))
    },
    removePage: (panelId) => {
      const ids = panelsOf(layout).map((p) => p.id)
      const index = ids.indexOf(panelId)
      const neighbour = ids[index - 1] ?? ids[index + 1]
      onChange(removePanel(layout, panelId))
      select(undefined)
      if (neighbour !== undefined) focusRequest.current = { panelId: neighbour, part: 'frame' }
    },
    addDrawer: (edge) => {
      selectAdded(addDrawer(layout, edge))
    },
    removeDrawer: (edge) => {
      const next = removeDrawer(layout, edge)
      onChange(next)
      select(undefined)
      const first = panelsOf(next)[0]
      if (first !== undefined) focusRequest.current = { panelId: first.id, part: 'frame' }
    },
  }

  const frameOf = (panelId: string) =>
    [...(pages.current?.querySelectorAll<HTMLElement>('[data-panel-id]') ?? [])].find(
      (element) => element.dataset.panelId === panelId,
    )

  // After a change that took away what had the focus, or moved it.
  useLayoutEffect(() => {
    const request = focusRequest.current
    if (request === undefined) return
    const element = frameOf(request.panelId)?.querySelector<HTMLElement>(
      `[data-focus="${request.part}"]`,
    )
    if (element === undefined || element === null) return
    focusRequest.current = undefined
    element.focus()
  })

  // One thing per press, and never out of the editor. A question that is open takes the key
  // before this (ConfirmDialog).
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    if (dragging.cancel()) return
    if (move.panelId !== undefined) {
      move.cancel()
      return
    }
    if (selected === undefined) return
    const frame = frameOf(selected)
    const inside = frame?.contains(document.activeElement) === true
    if (!arrangeClosed && frame?.querySelector('.editor-arrange') != null) {
      setArrangeClosed(true)
    } else {
      select(undefined)
    }
    // Its controls may be gone: the focus stays on the page.
    if (inside) frame.querySelector<HTMLElement>('[data-focus="frame"]')?.focus()
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onEscape(event)
    }
    document.addEventListener('keydown', listener)
    return () => {
      document.removeEventListener('keydown', listener)
    }
  }, [])

  const changed =
    name !== original.name || JSON.stringify(layout) !== JSON.stringify(original.layout)
  const here = layoutEditPath(focus)
  const staysHere = useCallback((path: string) => path.replace(/\/$/, '') === here, [here])
  const guard = useLeaveGuard({ atRisk: changed && saved === undefined, staysHere })
  const leave = (id: string | undefined) => {
    guard.release()
    onClose(id)
  }
  // Saved: on to Settings, unless the user asked to go elsewhere meanwhile (the guard goes there).
  const afterSave = useEffectEvent((id: string) => {
    if (!guard.asking) leave(id)
  })
  useEffect(() => {
    if (saved !== undefined) afterSave(saved.id)
  }, [saved])
  const save = async () => {
    setSaving(true)
    setSaveFailed(false)
    const id = await onSave()
    if (id === undefined) {
      setSaveFailed(true)
      setSaving(false)
    } else {
      setSaved({ id })
    }
  }

  const deselectOnEmptySpace = (event: MouseEvent) => {
    const onSomething = (event.target as Element).closest(
      '[data-panel-id], button, input, select, label, [role="separator"]',
    )
    if (onSomething === null && !dragging.endedDrag()) select(undefined)
  }

  const moving = drag !== undefined ? pageName(drag.base, drag.panelId) : move.name
  return (
    // Deselecting by pointer only: the keyboard has Escape.
    <section
      ref={root}
      className="layout-editor"
      aria-label="Layout"
      data-dragging={drag !== undefined || undefined}
      onClick={deselectOnEmptySpace}
    >
      <header className="layout-editor-bar">
        <label className="layout-editor-name">
          Layout
          <input
            className="field-control"
            type="text"
            value={name}
            maxLength={MAX_LAYOUT_NAME}
            readOnly={saving}
            onChange={(event) => {
              onRename(event.target.value)
            }}
          />
        </label>
        <p className="layout-editor-hint">
          {drag !== undefined
            ? `Moving ${moving}. Drop it in the green area, or press Esc to cancel.`
            : move.panelId !== undefined
              ? `Moving ${moving}. Use the arrow keys, then press Enter, or Esc to cancel.`
              : 'Select a page to change it. Drag it to move it, or press Move and use the arrow keys.'}
        </p>
        <button
          type="button"
          className="button quiet"
          onClick={() => {
            leave(draft.editing)
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button primary"
          disabled={saving || layoutProblems(layout).length > 0}
          onClick={() => void save()}
        >
          Save layout
        </button>
      </header>
      <p className="visually-hidden" role="status">
        <span key={move.said.count}>{move.said.text}</span>
      </p>
      {saveFailed && (
        <p className="layout-editor-failed" role="alert">
          Your layout could not be saved. Check your connection and try again.
        </p>
      )}
      <PlannerContext value={{ weekRule }}>
        <EditorContext value={editor}>
          <div className="layout-editor-pages" ref={pages} inert={saving}>
            <EditorFrame />
          </div>
        </EditorContext>
        {drag !== undefined && <DragCard drag={drag} card={dragging.card} {...props} />}
      </PlannerContext>
      {guard.asking && (
        <ConfirmDialog
          title="Leave without saving?"
          text="Your changes to the layout will be lost."
          confirm="Leave without saving"
          cancel="Keep editing"
          onConfirm={guard.goAhead}
          onCancel={guard.stay}
        />
      )}
    </section>
  )
}

/** The page being carried, under the pointer where it was taken. */
function DragCard({
  drag,
  card,
  focus,
  weekRule,
}: Pick<Props, 'focus' | 'weekRule'> & {
  drag: Drag
  card: ReturnType<typeof useDragPage>['card']
}) {
  const node = panelsOf(drag.base).find((p) => p.id === drag.panelId)
  if (node === undefined) return null
  const resolved = resolveNode(node, focus, weekRule)
  if (resolved.type !== 'panel') return null
  return (
    <div
      ref={card}
      className="layout-drag-card"
      aria-hidden="true"
      style={{ width: drag.card.width, height: drag.card.height, transform: cardTransform(drag) }}
    >
      <PagePreview view={resolved.view} label={contentLabel(panelContent(node.panel))} />
    </div>
  )
}
