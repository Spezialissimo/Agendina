import { openChildId, type OpenChildren, type ResolvedLayout, type WeekRule } from '@agendina/core'
import type { ReactNode } from 'react'
import { useLocale } from '../app/AppProviders.tsx'
import { usePlannerContext } from './PlannerContext.tsx'
import { pageLabel } from './weeks.ts'

type Accordion = Extract<ResolvedLayout, { type: 'accordion' }>

interface Props {
  accordion: Accordion
  open: OpenChildren
  onOpen: (accordionId: string, childId: string) => void
  renderChild: (node: ResolvedLayout) => ReactNode
}

/** One child open in the accordion's room; each other one a title bar in its place, to open it. */
export function AccordionView({ accordion, open, onOpen, renderChild }: Props) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const openId = openChildId(accordion, open)
  return (
    <div className={`accordion accordion-${accordion.direction}`}>
      {accordion.children.map(({ node }) =>
        node.id === openId ? (
          <div
            key={node.id}
            className="accordion-child"
            data-accordion={accordion.id}
            data-accordion-child={node.id}
          >
            {renderChild(node)}
          </div>
        ) : (
          <button
            key={node.id}
            type="button"
            className="accordion-bar"
            aria-expanded="false"
            onClick={() => {
              onOpen(accordion.id, node.id)
            }}
          >
            {title(node, locale, weekRule)}
          </button>
        ),
      )}
    </div>
  )
}

/** What a closed child shows on its bar: its pages' names. */
function title(node: ResolvedLayout, locale: string, rule: WeekRule): string {
  if (node.type !== 'panel')
    return node.children.map((c) => title(c.node, locale, rule)).join(' · ')
  const { view } = node
  if (view.type === 'calendar') return 'Calendar'
  if (view.type === 'weekStrip') return 'Week strip'
  return pageLabel(view.kind, view.key, locale, rule)
}
