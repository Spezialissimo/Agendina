import { setSplitSizes, type AccordionNode, type LayoutNode } from '@agendina/core'
import { SplitView } from '../planner/LayoutView.tsx'
import { useEditor } from './editorContext.ts'
import { EditorPanel } from './EditorPanel.tsx'
import { listNames, namesIn } from './placeName.ts'

/** A node of the layout: a page, or a group of them as it is arranged. */
export function EditorNode({ node }: { node: LayoutNode }) {
  const { layout, change } = useEditor()
  if (node.type === 'panel') return <EditorPanel node={node} />
  if (node.type === 'accordion') return <EditorAccordion accordion={node} />
  return (
    <SplitView
      split={node}
      onResize={(splitId, sizes) => {
        change(setSplitSizes(layout, splitId, sizes))
      }}
      renderChild={(child) => <EditorNode node={child} />}
    />
  )
}

export function holds(node: LayoutNode, panelId: string | undefined): boolean {
  if (node.type === 'panel') return node.id === panelId
  return node.children.some((child) => holds(child.node, panelId))
}

/** One child open and a bar for each other one, as on the planner; a bar opens its child. */
function EditorAccordion({ accordion }: { accordion: AccordionNode }) {
  const { layout, selected, drag, opened, select, open } = useEditor()
  const active = drag?.panelId ?? selected
  const openId = (
    accordion.children.find((c) => holds(c.node, active)) ??
    accordion.children.find((c) => c.node.id === opened[accordion.id]) ??
    accordion.children[0]
  )?.node.id
  return (
    <div className={`accordion accordion-${accordion.direction}`}>
      {accordion.children.map(({ node }) => {
        if (node.id === openId) {
          return (
            <div key={node.id} className="accordion-child">
              <EditorNode node={node} />
            </div>
          )
        }
        if (node.type === 'panel') return <EditorPanel key={node.id} node={node} bar />
        const names = listNames(namesIn(layout, node))
        return (
          <button
            key={node.id}
            type="button"
            className="accordion-bar"
            aria-expanded="false"
            onClick={() => {
              // What is selected would hold the accordion on its own child.
              if (holds(accordion, selected)) select(undefined)
              open(accordion.id, node.id)
            }}
          >
            <span className="accordion-bar-label">
              <span className="accordion-bar-title">{names}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
