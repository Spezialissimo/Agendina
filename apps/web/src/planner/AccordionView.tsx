import { openChildId, type OpenChildren, type ResolvedNode, type WeekRule } from '@agendina/core'
import type { CSSProperties, ReactNode } from 'react'
import { useLocale, useScreen } from '../app/AppProviders.tsx'
import { usePlannerContext } from './PlannerContext.tsx'
import { pageLabel } from './weeks.ts'

type Accordion = Extract<ResolvedNode, { type: 'accordion' }>

interface Props {
  accordion: Accordion
  open: OpenChildren
  onOpen: (accordionId: string, childId: string) => void
  renderChild: (node: ResolvedNode) => ReactNode
}

/** One child open in the accordion's room; each other one a title bar in its place, to open it. */
export function AccordionView({ accordion, open, onOpen, renderChild }: Props) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const openId = openChildId(accordion, open)
  const phone = useScreen() === 'phone'
  return (
    <div className={`accordion accordion-${accordion.direction}`}>
      {accordion.children.map(({ node }, index) =>
        node.id === openId ? (
          <div
            key={node.id}
            className="accordion-child"
            style={
              phone
                ? pageMotion(accordion.id, node.id, index)
                : { viewTransitionName: slotName(accordion.id, node.id) }
            }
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
            style={
              phone
                ? barMotion(accordion.id, node.id)
                : { viewTransitionName: slotName(accordion.id, node.id) }
            }
            aria-expanded="false"
            onClick={() => {
              onOpen(accordion.id, node.id)
            }}
          >
            <span className="accordion-bar-label">{title(node, locale, weekRule)}</span>
          </button>
        ),
      )}
    </div>
  )
}

/**
 * The same name for a child's bar and its open page, so that one slides into the other. Unique
 * on the screen, as every node id is unique in its layout.
 */
function slotName(accordionId: string, childId: string): string {
  return `accordion-${accordionId}-${childId}`.replace(/[^\w-]/g, '_')
}

/**
 * On the phone, a page and its bar have names of their own, so that neither grows into the other:
 * resizing a slot runs on the main thread and stutters there. The bars fade, and the page opening
 * fades in sliding from the side its bar was on (the first page from above, the others from below).
 */
function pageMotion(accordionId: string, childId: string, index: number): CSSProperties {
  return {
    viewTransitionName: `${slotName(accordionId, childId)}-page`,
    viewTransitionClass: index === 0 ? 'phone-page first' : 'phone-page',
  }
}

function barMotion(accordionId: string, childId: string): CSSProperties {
  return {
    viewTransitionName: `${slotName(accordionId, childId)}-bar`,
    viewTransitionClass: 'phone-bar',
  }
}

/** What a closed child shows on its bar: its pages' names. */
function title(node: ResolvedNode, locale: string, rule: WeekRule): string {
  if (node.type !== 'panel')
    return node.children.map((c) => title(c.node, locale, rule)).join(' · ')
  const { view } = node
  if (view.type === 'calendar') return 'Calendar'
  if (view.type === 'weekStrip') return 'Week strip'
  return pageLabel(view.kind, view.key, locale, rule)
}
