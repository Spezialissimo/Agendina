import { panelContent, type Layout, type LayoutNode, type Panel } from '@agendina/core'
import { contentLabel } from '../planner/LayoutEditor.tsx'

/** A miniature of a layout: each page a box, in its place and at its size. Decorative. */
export function LayoutPreview({ layout }: { layout: Layout }) {
  return (
    <div className="layout-preview" aria-hidden="true">
      <PreviewNode node={layout.main} />
    </div>
  )
}

function PreviewNode({ node }: { node: LayoutNode }) {
  if (node.type === 'panel') {
    const label = previewLabel(node.panel)
    return (
      <div className="layout-preview-page" data-writable={label === 'Day' || label === 'Week'}>
        <span>{label}</span>
      </div>
    )
  }
  if (node.type === 'accordion') {
    // As it first shows: the first child open, a bar for each other one.
    return (
      <div className="layout-preview-accordion" data-direction={node.direction}>
        {node.children.map(({ node: child }, index) =>
          index === 0 ? (
            <div key={child.id} className="layout-preview-cell">
              <PreviewNode node={child} />
            </div>
          ) : (
            <div key={child.id} className="layout-preview-bar">
              {barLabel(child)}
            </div>
          ),
        )}
      </div>
    )
  }
  return (
    <div className="layout-preview-split" data-direction={node.direction}>
      {node.children.map((child) => (
        <div key={child.node.id} className="layout-preview-cell" style={{ flexGrow: child.size }}>
          <PreviewNode node={child.node} />
        </div>
      ))}
    </div>
  )
}

function previewLabel(panel: Panel): string {
  const content = panelContent(panel)
  if ('offset' in content && content.offset === 0) return content.kind === 'day' ? 'Day' : 'Week'
  return contentLabel(content)
}

function barLabel(node: LayoutNode): string {
  if (node.type === 'panel') return previewLabel(node.panel)
  return node.children.map((child) => barLabel(child.node)).join(' · ')
}
