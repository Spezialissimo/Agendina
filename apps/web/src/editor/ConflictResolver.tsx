import type { MergeChunk } from '@agendina/core'
import {
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type Choice, conflictViews, type Item, resolvedText, type View } from './conflictViews.ts'
import { MarkdownView } from './MarkdownView.tsx'
import type { Answers } from './unresolved.ts'

interface ResolverTexts {
  title: string
  hint: string
  mine: string
  theirs: string
  discard: string
  save: string
  /** Whether to say how many choices are left, in words about a page. */
  counted: boolean
}

const PAGE_TEXTS: ResolverTexts = {
  title: 'This page also changed on another device',
  hint: 'The same lines are different. Choose what to keep.',
  mine: 'Keep mine',
  theirs: 'Keep the other version',
  discard: 'Discard my version',
  save: 'Save page',
  counted: true,
}

interface Props {
  chunks: MergeChunk[]
  onResolve: (text: string) => void
  onDiscard: () => void
  /** Wording for other clashes than two devices editing a page, e.g. a page and its template. */
  texts?: Partial<ResolverTexts>
  /** The choices to start with, made when the screen was last shown. */
  answers?: Answers | undefined
  onAnswer?: (answers: Answers) => void
  /** Asked as the screen comes up: whether it takes the focus of what it takes the place of. */
  takeFocus?: () => boolean
}

/** jsdom, unlike a browser, cannot scroll. */
function bringIntoView(element: Element | null | undefined) {
  if (element != null && typeof element.scrollIntoView === 'function') {
    element.scrollIntoView({ block: 'nearest' })
  }
}

const choicesLeft = (left: number) =>
  left === 0
    ? 'All choices made'
    : `${String(left)} ${left === 1 ? 'choice' : 'choices'} to make on this page`

/**
 * Shown when this page and another version changed the same lines. The page is shown formatted;
 * each clash is decided separately. "Keep both" is the default, so saving never loses text.
 */
export function ConflictResolver({
  chunks,
  onResolve,
  onDiscard,
  texts: custom = {},
  answers,
  onAnswer,
  takeFocus,
}: Props) {
  const texts = { ...PAGE_TEXTS, ...custom }
  const titleId = useId()
  const items = useMemo(() => conflictViews(chunks), [chunks])
  const total = chunks.filter((c) => c.type === 'conflict').length
  const [choices, setChoices] = useState<Choice[]>(
    () => answers?.choices ?? Array<Choice>(total).fill('both'),
  )
  // The clashes the person has decided, the one chosen from the start included.
  const [decided, setDecided] = useState<ReadonlySet<number>>(() => new Set(answers?.decided))

  const section = useRef<HTMLElement>(null)
  const actions = useRef<HTMLDivElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  const focusIfAsked = useEffectEvent(() => {
    if (takeFocus?.() === true) notice.current?.focus()
  })
  useLayoutEffect(() => {
    focusIfAsked()
  }, [])
  // The bar is higher on a phone and where its parts wrap: a choice is scrolled clear of it.
  useEffect(() => {
    const bar = actions.current
    if (bar === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      section.current?.style.setProperty('--bar-height', `${String(bar.offsetHeight)}px`)
    })
    observer.observe(bar)
    return () => {
      observer.disconnect()
    }
  }, [])

  /** The clash the focus was last in, from which "next" goes on. */
  const at = useRef(-1)
  const goToOpen = () => {
    const open = Array.from({ length: total }, (_, i) => i).filter((i) => !decided.has(i))
    const index = open.find((i) => i > at.current) ?? open[0]
    if (index === undefined) return
    const clash = section.current?.querySelectorAll('.clash')[index]
    const radio = clash?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
    bringIntoView(clash)
    radio?.focus({ preventScroll: true })
    bringIntoView(radio)
  }

  let conflictIndex = 0
  return (
    <section ref={section} className="conflict" role="group" aria-labelledby={titleId}>
      <div ref={notice} className="conflict-notice" tabIndex={-1}>
        <h3 id={titleId}>{texts.title}</h3>
        <p>{texts.hint}</p>
        {/* What a table that scrolls sideways is called (livePreview.ts). */}
        <span className="conflict-table-name" id={`${titleId}-table`} hidden>
          Table, scrolls sideways
        </span>
      </div>
      <div className="conflict-page">
        {items.map((item, i) => {
          if (item.type === 'context') {
            return <MarkdownView key={i} {...item.view} stated />
          }
          // A blank line above is the space over the choice already.
          const above = items[i - 1]
          const spaced =
            above?.type === 'context' &&
            /(^|\n)[ \t\r]*$/.test(above.view.text.slice(above.view.part.from, above.view.part.to))
          const index = conflictIndex++
          return (
            <Clash
              key={i}
              spaced={spaced}
              item={item}
              onFocus={() => {
                at.current = index
              }}
              label={`Change ${String(index + 1)} of ${String(total)}`}
              texts={texts}
              choice={choices[index] ?? 'both'}
              onChoose={(choice) => {
                const chosen = choices.map((c, j) => (j === index ? choice : c))
                const made = new Set(decided).add(index)
                setChoices(chosen)
                setDecided(made)
                onAnswer?.({ choices: chosen, decided: [...made] })
              }}
            />
          )
        })}
      </div>
      <div ref={actions} className="conflict-actions">
        {texts.counted && (
          <p className="conflict-count" aria-live="polite" aria-atomic="true">
            {decided.size < total ? (
              <button type="button" className="conflict-next" onClick={goToOpen}>
                {choicesLeft(total - decided.size)}
              </button>
            ) : (
              choicesLeft(0)
            )}
          </p>
        )}
        <button
          type="button"
          className="button quiet conflict-discard"
          onClick={(event) => {
            // Safari does not focus a clicked button, and where the focus was is what tells
            // whether the editor takes it.
            event.currentTarget.focus()
            onDiscard()
          }}
        >
          {texts.discard}
        </button>
        <button
          type="button"
          className="button primary conflict-save"
          onClick={(event) => {
            event.currentTarget.focus()
            onResolve(resolvedText(chunks, choices))
          }}
        >
          {texts.save}
        </button>
      </div>
    </section>
  )
}

interface ClashProps {
  spaced: boolean
  item: Extract<Item, { type: 'clash' }>
  label: string
  texts: ResolverTexts
  choice: Choice
  onChoose: (choice: Choice) => void
  onFocus: () => void
}

function Clash({ spaced, item, label, texts, choice, onChoose, onFocus }: ClashProps) {
  const id = useId()
  const options: { value: Choice; label: string; view: View | null; warning?: string }[] = [
    { value: 'mine', label: texts.mine, view: item.mine },
    { value: 'theirs', label: texts.theirs, view: item.theirs },
    {
      value: 'both',
      label: 'Keep both',
      view: item.both,
      ...(item.broken ? { warning: 'Keeping both breaks this table.' } : {}),
    },
  ]
  return (
    <div
      className="clash"
      data-spaced={spaced || undefined}
      onFocus={onFocus}
      role="radiogroup"
      aria-label={label}
      aria-describedby={item.note === undefined ? undefined : `${id}-note`}
    >
      {item.note !== undefined && (
        <p className="clash-note" id={`${id}-note`}>
          {item.note}
        </p>
      )}
      {options.map((option) => (
        <Option
          key={option.value}
          name={id}
          value={option.value}
          label={option.label}
          view={option.view}
          warning={option.warning}
          checked={choice === option.value}
          onChoose={onChoose}
        />
      ))}
    </div>
  )
}

interface OptionProps {
  name: string
  value: Choice
  label: string
  view: View | null
  warning: string | undefined
  checked: boolean
  onChoose: (choice: Choice) => void
}

function Option({ name, value, label, view, warning, checked, onChoose }: OptionProps) {
  const radio = useRef<HTMLInputElement>(null)
  const nameId = `${name}-${value}-name`
  const textId = `${name}-${value}-text`
  const choose = () => {
    onChoose(value)
  }
  // The text picks its option too, unless it is being selected, to be copied.
  const onClick = (event: MouseEvent) => {
    if (event.target === radio.current || window.getSelection()?.isCollapsed === false) return
    radio.current?.focus({ preventScroll: true })
    radio.current?.click()
  }
  return (
    <div className="clash-option" data-checked={checked || undefined} onClick={onClick}>
      <input
        ref={radio}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        aria-labelledby={nameId}
        aria-describedby={textId}
        onChange={choose}
        // Also for the option already chosen, which changes nothing: a click says so, but a browser
        // gives none for the space bar on a radio that is checked.
        onClick={choose}
        onKeyUp={(event) => {
          if (event.key === ' ') choose()
          // WebKit can leave the radio an arrow key went to partly out of view.
          if (event.key.startsWith('Arrow')) bringIntoView(event.currentTarget)
        }}
      />
      <div className="clash-body">
        <span className="clash-name" id={nameId}>
          {label}
        </span>
        <div className="clash-text" id={textId}>
          {warning !== undefined && <p className="clash-warning">{warning}</p>}
          <Lines view={view} />
        </div>
      </div>
    </div>
  )
}

/** The lines of an option, or what stands for them where there is nothing to see. */
function Lines({ view }: { view: View | null }) {
  if (view === null) {
    return <p className="clash-nothing">Nothing: these lines were removed</p>
  }
  if (view.text.slice(view.part.from, view.part.to).trim() === '') {
    return <p className="clash-nothing">Blank lines only</p>
  }
  return <MarkdownView {...view} stated />
}
