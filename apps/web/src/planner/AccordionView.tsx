import { openChildId, type OpenChildren, type ResolvedNode, type WeekRule } from '@agendina/core'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { useLocale, useScreen } from '../app/AppProviders.tsx'
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon } from '../app/icons.tsx'
import { focusedEditor } from '../editor/focusedEditor.ts'
import { showCursorIn } from '../editor/scroller.ts'
import { usePlannerContext } from './PlannerContext.tsx'
import { nodeTitle, pageLabel, pageSubtitle, pageTitle, viewTitle } from './weeks.ts'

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
  const openIndex = accordion.children.findIndex((c) => c.node.id === openId)
  // Where the open page's bar was: above or below the page that was open before.
  const [last, setLast] = useState({ openIndex, fromAbove: false })
  if (last.openIndex !== openIndex) {
    setLast({ openIndex, fromAbove: openIndex < last.openIndex })
  }
  // Where the phone's parts scroll, for want of height, the open one comes into view: when it
  // opens, and when they start to. After that, where the user scrolls is left alone.
  const parts = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (phone) showOpenPart(parts.current)
  }, [openId, phone])
  useEffect(() => {
    if (!phone || typeof window.matchMedia !== 'function') return
    const low = window.matchMedia(PARTS_SCROLL)
    const turned = () => {
      if (!low.matches) return
      showOpenPart(parts.current)
      showCursor(parts.current)
    }
    low.addEventListener('change', turned)
    return () => {
      low.removeEventListener('change', turned)
    }
  }, [phone])
  /** Points from a bar towards the room its page would open in. */
  const chevron = (index: number) => {
    const before = index < openIndex
    if (accordion.direction === 'column') return before ? <ChevronDownIcon /> : <ChevronUpIcon />
    return before ? <ChevronRightIcon /> : <ChevronLeftIcon />
  }
  return (
    <div ref={parts} className={`accordion accordion-${accordion.direction}`}>
      {accordion.children.map(({ node }, index) =>
        node.id === openId ? (
          <div
            key={node.id}
            className="accordion-child"
            style={
              phone
                ? pageMotion(accordion.id, node.id, last.fromAbove)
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
            aria-label={barName(node, locale, weekRule)}
            onClick={() => {
              onOpen(accordion.id, node.id)
            }}
          >
            <BarLabel node={node} phone={phone} />
            {chevron(index)}
          </button>
        ),
      )}
    </div>
  )
}

/** Where the parts of the phone scroll, as in styles.css. */
const PARTS_SCROLL = '(max-height: 500px)'

function showOpenPart(parts: HTMLElement | null): void {
  const part = parts?.querySelector(':scope > .accordion-child')
  if (parts === null || part == null) return
  parts.scrollTop += part.getBoundingClientRect().top - parts.getBoundingClientRect().top
}

/** The line being written, if that is in `parts`. */
function showCursor(parts: HTMLElement | null): void {
  const editor = focusedEditor()
  if (parts !== null && editor?.hasFocus === true && parts.contains(editor.dom)) {
    showCursorIn(editor, parts)
  }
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
 * fades in sliding from the side its bar was on.
 */
function pageMotion(accordionId: string, childId: string, fromAbove: boolean): CSSProperties {
  return {
    viewTransitionName: `${slotName(accordionId, childId)}-page`,
    viewTransitionClass: fromAbove ? 'phone-page from-above' : 'phone-page',
  }
}

function barMotion(accordionId: string, childId: string): CSSProperties {
  return {
    viewTransitionName: `${slotName(accordionId, childId)}-bar`,
    viewTransitionClass: 'phone-bar',
  }
}

/** A single page's bar says its title and date; a group's, the names of its pages. */
function BarLabel({ node, phone }: { node: ResolvedNode; phone: boolean }) {
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  const view = node.type === 'panel' && node.view.type === 'note' ? node.view : undefined
  return (
    <span className="accordion-bar-label">
      <span className="accordion-bar-title">
        {view === undefined
          ? nodeTitle(node, locale, weekRule)
          : pageTitle(view.kind, view.key, locale, weekRule)}
      </span>
      {view !== undefined && (
        <span className="accordion-bar-subtitle">
          {pageSubtitle(view.kind, view.key, locale, { year: !phone })}
        </span>
      )}
    </span>
  )
}

/** A bar's accessible name: the whole date of a day page. */
function barName(node: ResolvedNode, locale: string, rule: WeekRule): string {
  if (node.type !== 'panel') {
    return node.children.map((c) => barName(c.node, locale, rule)).join(', ')
  }
  const { view } = node
  return view.type === 'note'
    ? pageLabel(view.kind, view.key, locale, rule)
    : viewTitle(view, locale, rule)
}
