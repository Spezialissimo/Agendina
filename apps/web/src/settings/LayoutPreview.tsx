import {
  DRAWER_EDGES,
  openChildId,
  panelContent,
  type Layout,
  type LayoutNode,
  type Panel,
} from '@agendina/core'
import { drawerTracks } from '../planner/DrawerFrame.tsx'
import { contentLabel } from '../layoutEditor/pageChoices.ts'

/**
 * A miniature of a layout: each page a box, in its place and at its size, and each drawer a band
 * on its edge, drawn open as on the planner (DrawerFrame.tsx), below the week strip if the layout
 * shows it. Decorative.
 */
export function LayoutPreview({ layout }: { layout: Layout }) {
  const edges = DRAWER_EDGES.filter((edge) => layout.drawers[edge] !== undefined)
  return (
    <div
      className="layout-preview"
      aria-hidden="true"
      style={drawerTracks(
        Object.fromEntries(edges.map((edge) => [edge, layout.drawers[edge]?.size])),
      )}
    >
      {layout.weekStrip && <div className="layout-preview-strip">Week strip</div>}
      <div className="layout-preview-main">
        <PreviewNode node={layout.main} />
      </div>
      {edges.map((edge) => {
        const drawer = layout.drawers[edge]
        return (
          drawer !== undefined && (
            <div key={edge} className="layout-preview-drawer" data-drawer={edge}>
              <PreviewNode node={drawer.node} />
            </div>
          )
        )
      })}
    </div>
  )
}

function PreviewNode({ node }: { node: LayoutNode }) {
  if (node.type === 'panel') {
    return (
      <div className="layout-preview-page">
        <span>{previewLabel(node.panel)}</span>
      </div>
    )
  }
  if (node.type === 'accordion') {
    // As it first shows: one child open, a bar for each other one.
    const openId = openChildId(node, {})
    return (
      <div className="layout-preview-accordion" data-direction={node.direction}>
        {node.children.map(({ node: child }) =>
          child.id === openId ? (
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
  if (content.kind === 'notesBrowser') return 'Notes'
  return contentLabel(content)
}

function barLabel(node: LayoutNode): string {
  if (node.type === 'panel') return previewLabel(node.panel)
  return node.children.map((child) => barLabel(child.node)).join(' · ')
}
