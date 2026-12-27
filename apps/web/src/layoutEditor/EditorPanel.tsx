import { panelContent, resolveNode, type PanelNode } from '@agendina/core'
import type { PointerEvent } from 'react'
import { useLocale } from '../app/AppProviders.tsx'
import { titleOf } from '../notes/titleOf.ts'
import { useNoteTree } from '../notes/useNoteTree.ts'
import { PagePreview } from '../planner/PagePreview.tsx'
import { viewTitle } from '../planner/weeks.ts'
import { useEditor } from './editorContext.ts'
import { PageControls } from './PageControls.tsx'
import { contentLabel } from './pageChoices.ts'

/**
 * A page in the layout editor: the page as the planner draws it, under a button that selects it;
 * the selected one has its controls. Closed in an accordion (`bar`), it is its title bar.
 */
export function EditorPanel({ node, bar = false }: { node: PanelNode; bar?: boolean }) {
  const { focus, weekRule, selected, drag, select, grab } = useEditor()
  const locale = useLocale()
  const { tree } = useNoteTree()
  const label = contentLabel(panelContent(node.panel))
  // There can be several pinned notes.
  const pinned = node.panel.type === 'pinnedNote' ? tree?.get(node.panel.noteKey) : undefined
  const fullLabel = pinned === undefined ? label : `${label}: ${titleOf(pinned)}`
  const name = `${fullLabel} panel`

  if (drag?.panelId === node.id) {
    // The page is in the air: this is the place it would land in.
    return (
      <div
        className="editor-page editor-slot"
        role="group"
        aria-label={name}
        data-panel-id={node.id}
      >
        <p>{drag.place}</p>
      </div>
    )
  }
  const resolved = resolveNode(node, focus, weekRule)
  if (resolved.type !== 'panel') return null
  const { view } = resolved
  const title = pinned === undefined ? viewTitle(view, locale, weekRule) : titleOf(pinned)
  const isSelected = selected === node.id
  // The whole page is picked up, from anywhere on it but its controls.
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Element
    if (
      target.closest('[data-handle]') === null &&
      target.closest('button, label, [data-control]') !== null
    ) {
      return
    }
    grab(node.id, event)
  }
  const cover = {
    type: 'button' as const,
    'aria-label': isSelected ? `${fullLabel}, selected` : fullLabel,
    'data-focus': 'frame',
    'data-handle': true,
    onClick: () => {
      select(node.id)
    },
  }

  return (
    <div
      className={bar ? 'editor-page editor-bar' : 'editor-page'}
      role="group"
      aria-label={name}
      data-panel-id={node.id}
      data-selected={isSelected || undefined}
      onPointerDown={onPointerDown}
    >
      {bar ? (
        <button {...cover} className="accordion-bar">
          <span className="accordion-bar-label">
            <span className="accordion-bar-title">{title}</span>
          </span>
          {title !== label && <span className="editor-bar-label">{label}</span>}
        </button>
      ) : (
        // Its own box, so that it keeps its shape while the page glides (layoutDrag.ts).
        <div className="editor-page-body" data-panel-body>
          <PagePreview view={view} label={label} selected={isSelected} />
          <button {...cover} className="editor-page-select" />
        </div>
      )}
      {isSelected && !bar && drag === undefined && <PageControls node={node} />}
    </div>
  )
}
