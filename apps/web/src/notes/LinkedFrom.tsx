import type { PageRef } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import { createContext, Fragment, memo, useContext, useId } from 'react'
import { useApi, useLocale, useToday } from '../app/AppProviders.tsx'
import type { LinkLine } from '../editor/linkLines.ts'
import { useOpenLink } from '../planner/openLink.ts'
import { usePlannerContext } from '../planner/PlannerContext.tsx'
import { pageName } from '../planner/weeks.ts'
import { backlinksQuery, nameOf, type Backlink } from './backlinks.ts'
import { titleOf, UNTITLED } from './titleOf.ts'

/** Whether pages end with the pages that link to them: the switch in Settings. */
export const LinkedFromContext = createContext(false)

/**
 * The pages that link to a page, each a button that opens it. Quiet: while none are known, there
 * is nothing. Not drawn again while the page is written in.
 */
export const LinkedFrom = memo(function LinkedFrom({ kind, pageKey }: ListProps) {
  return useContext(LinkedFromContext) ? <List kind={kind} pageKey={pageKey} /> : null
})

interface ListProps {
  kind: PageRef['kind']
  /** For a week, its first day as shown. */
  pageKey: string
}

function List({ kind, pageKey }: ListProps) {
  const headingId = useId()
  const { data: pages = [] } = useQuery(backlinksQuery(useApi(), { kind, key: pageKey }))
  if (pages.length === 0) return null
  return (
    <section className="linked-from" aria-labelledby={headingId}>
      <h3 id={headingId}>Linked from</h3>
      {pages.map((page) => (
        <Entry key={nameOf(page)} page={page} />
      ))}
    </section>
  )
}

const Entry = memo(function Entry({ page }: { page: Backlink }) {
  const locale = useLocale()
  const today = useToday()
  const { weekRule } = usePlannerContext()
  const openLink = useOpenLink()
  const { kind, key, lines } = page
  const title = kind === 'note' ? titleOf(page) : pageName(kind, key, locale, weekRule, today)
  return (
    <button
      type="button"
      onClick={({ detail, currentTarget: element }) => {
        // The second click of a double click may land on an entry of the page that the first opened.
        if (detail > 1) return
        const link = { element, box: element.getBoundingClientRect() }
        openLink?.({ type: 'page', page: { kind, key } }, { newTab: false, link })
      }}
    >
      <strong data-untitled={title === UNTITLED || undefined}>{title}</strong>
      {lines.map((line, i) => (
        <span key={i}>
          <Line line={line} />
        </span>
      ))}
    </button>
  )
})

/** Text only, whatever is in it, with the words of the links in ink. */
function Line({ line: { text, words } }: { line: LinkLine }) {
  return (
    <>
      {words.map(({ from, to }, i) => (
        <Fragment key={from}>
          {text.slice(words[i - 1]?.to ?? 0, from)}
          <mark>{text.slice(from, to)}</mark>
        </Fragment>
      ))}
      {text.slice(words.at(-1)?.to ?? 0)}
    </>
  )
}
