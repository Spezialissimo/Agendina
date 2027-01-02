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
  type Edge,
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
import { useAnnouncer } from './useAnnouncer.ts'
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
  /** Its frame, its Move button, the one for its pinned note, or the arrangement that is pressed. */
  part: 'frame' | 'move' | 'pinned' | 'arrangement'
}

/** The accordion children around the page, by accordion id: open, they show it. */
function childrenAround(layout: Layout, panelId: string): Record<string, string> {
  const around: Record<string, string> = {}
  const walk = (node: LayoutNode) => {
    if (node.type === 'panel') return
    for (const child of node.children) {
      if (node.type === 'accordion' && holds(child.node, panelId)) around[node.id] = child.node.id
      walk(child.node)
    }
  }
  treesOf(layout).forEach(walk)
  return around
}

/**
 * Edits a layout on its own pages, read-only: one page is selected at a time, and only that one
 * has controls. Works on a draft, like the template editor (ADR 0005).
 */
export function LayoutEditor(props: Props) {
  const { draft, focus, weekRule, onRename, onChange, onSave, onClose } = props
  const { layout, name, original, choosePinned } = draft
  const root = useRef<HTMLElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(choosePinned)
  const [arrangeClosed, setArrangeClosed] = useState(false)
  const [opened, setOpened] = useState<Record<string, string>>(() =>
    choosePinned === undefined ? {} : childrenAround(layout, choosePinned),
  )
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [saved, setSaved] = useState<{ id: string }>()
  const focusRequest = useRef<FocusRequest | undefined>(
    choosePinned === undefined ? undefined : { panelId: choosePinned, part: 'pinned' },
  )

  /** Opens the accordion children around the page. */
  const reveal = (next: Layout, panelId: string) => {
    setOpened((current) => ({ ...current, ...childrenAround(next, panelId) }))
  }

  const { said, say } = useAnnouncer()
  /** A change to the layout; what was said about the one before is no longer so. */
  const change = (next: Layout, announcement = '') => {
    onChange(next)
    say(announcement)
  }

  const move = useKeyboardMove(
    layout,
    (next, panelId) => {
      // The page may be drawn anew elsewhere: the arrows stay with its Move button.
      focusRequest.current = { panelId, part: 'move' }
      onChange(next)
    },
    say,
  )
  const dragging = useDragPage(pages, layout, {
    onDrop: (next, panelId) => {
      reveal(next, panelId)
      change(next, 'Moved')
    },
    // The page's controls went when it was picked up, and may have had the focus.
    onEnd: (panelId, part) => {
      focusRequest.current = { panelId, part }
    },
  })
  const { drag, shown } = dragging

  const select = (panelId: string | undefined, next: Layout = layout) => {
    setSelected(panelId)
    setArrangeClosed(false)
    if (panelId !== move.panelId) move.end()
    if (panelId !== undefined) reveal(next, panelId)
  }
  const selectAdded = (next: Layout, announcement?: string) => {
    const added = newPage(layout, next)
    change(next, announcement)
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
    change,
    arrange: (next, panelId) => {
      // The group is drawn anew, and the pressed choice with it.
      focusRequest.current = { panelId, part: 'arrangement' }
      change(next)
    },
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
      select(undefined)
      change(removePanel(layout, panelId), `${pageName(layout, panelId)} removed`)
      if (neighbour !== undefined) focusRequest.current = { panelId: neighbour, part: 'frame' }
    },
    addDrawer: (edge) => {
      selectAdded(addDrawer(layout, edge), `${drawerName(edge)} added`)
    },
    removeDrawer: (edge) => {
      const next = removeDrawer(layout, edge)
      select(undefined)
      change(next, `${drawerName(edge)} removed`)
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
    const frame = frameOf(request.panelId)
    const element =
      request.part === 'arrangement'
        ? frame?.querySelector<HTMLElement>('.editor-arrange [aria-pressed="true"]')
        : (frame?.querySelector<HTMLElement>(`[data-focus="${request.part}"]`) ??
          frame?.querySelector<HTMLElement>('[data-focus="frame"]'))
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
  // While saving, and after a save that failed, leaving asks even about a layout nobody changed:
  // it is not saved yet.
  const guard = useLeaveGuard({
    atRisk: (changed || saving || saveFailed) && saved === undefined,
    staysHere,
  })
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

  // On opening, the focus is on the editor itself: a screen reader says where it is, the name is
  // one Tab on, and no keyboard comes up on a tablet. Unless it opened to choose a pinned note.
  useEffect(() => {
    if (root.current?.contains(document.activeElement) !== true) root.current?.focus()
  }, [])
  const unusable = layoutProblems(layout).length > 0
  const save = async () => {
    if (saving || unusable) return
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
      tabIndex={-1}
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
          {saving
            ? 'Saving your layout…'
            : drag !== undefined
              ? `Moving ${moving}. Drop it in the green area, or press Esc to cancel.`
              : move.panelId !== undefined
                ? `Moving ${moving}. Use the arrow keys, then press Enter, or Esc to cancel.`
                : 'Select a page to change it. Drag it to move it, or press Move and use the arrow keys.'}
        </p>
        <button
          type="button"
          className="button quiet"
          // While saving, the way out is Back, which asks: what is under way cannot be undone.
          aria-disabled={saving}
          onClick={() => {
            if (!saving) leave(draft.editing)
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button primary"
          // Not `disabled`, which would drop the focus.
          aria-disabled={saving || unusable}
          onClick={() => void save()}
        >
          Save layout
        </button>
      </header>
      <p className="visually-hidden" role="status">
        <span key={said.count}>{saving ? 'Saving your layout…' : said.text}</span>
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
          // While a save is under way it may still arrive: nothing is promised to be lost.
          {...(saving
            ? {
                title: 'Leave while saving?',
                text: 'The layout is still being saved. If you leave now and saving fails, your changes will be lost.',
                confirm: 'Leave anyway',
                cancel: 'Stay',
              }
            : {
                title: 'Leave without saving?',
                text: 'Your changes to the layout will be lost.',
                confirm: 'Leave without saving',
                cancel: 'Keep editing',
              })}
          onConfirm={guard.goAhead}
          onCancel={guard.stay}
        />
      )}
    </section>
  )
}

const drawerName = (edge: Edge) => (edge === 'left' ? 'Left drawer' : 'Right drawer')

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
