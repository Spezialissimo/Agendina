import type { MergeChunk } from '@agendina/core'
import { type MouseEvent, useId, useMemo, useRef, useState } from 'react'
import { type Choice, conflictViews, type Item, resolvedText, type View } from './conflictViews.ts'
import { MarkdownView } from './MarkdownView.tsx'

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
}

const choicesLeft = (left: number) =>
  left === 0
    ? 'All choices made'
    : `${String(left)} ${left === 1 ? 'choice' : 'choices'} to make on this page`

/**
 * Shown when this page and another version changed the same lines. The page is shown formatted;
 * each clash is decided separately. "Keep both" is the default, so saving never loses text.
 */
export function ConflictResolver({ chunks, onResolve, onDiscard, texts: custom = {} }: Props) {
  const texts = { ...PAGE_TEXTS, ...custom }
  const titleId = useId()
  const items = useMemo(() => conflictViews(chunks), [chunks])
  const total = chunks.filter((c) => c.type === 'conflict').length
  const [choices, setChoices] = useState<Choice[]>(() => Array<Choice>(total).fill('both'))
  // The clashes the person has decided, the one chosen from the start included.
  const [decided, setDecided] = useState<ReadonlySet<number>>(new Set<number>())

  let conflictIndex = 0
  return (
    <section className="conflict" role="group" aria-labelledby={titleId}>
      <div className="conflict-notice">
        <h3 id={titleId}>{texts.title}</h3>
        <p>{texts.hint}</p>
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
              label={`Change ${String(index + 1)} of ${String(total)}`}
              texts={texts}
              choice={choices[index] ?? 'both'}
              onChoose={(choice) => {
                setChoices((current) => current.map((c, j) => (j === index ? choice : c)))
                setDecided((current) => new Set(current).add(index))
              }}
            />
          )
        })}
      </div>
      <div className="conflict-actions">
        {texts.counted && (
          <p className="conflict-count" aria-live="polite" aria-atomic="true">
            {choicesLeft(total - decided.size)}
          </p>
        )}
        <button type="button" className="button quiet conflict-discard" onClick={onDiscard}>
          {texts.discard}
        </button>
        <button
          type="button"
          className="button primary conflict-save"
          onClick={() => {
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
}

function Clash({ spaced, item, label, texts, choice, onChoose }: ClashProps) {
  const id = useId()
  const options: { value: Choice; label: string; views: (View | null)[] }[] = [
    { value: 'mine', label: texts.mine, views: [item.mine] },
    { value: 'theirs', label: texts.theirs, views: [item.theirs] },
    { value: 'both', label: 'Keep both', views: item.both },
  ]
  return (
    <div
      className="clash"
      data-spaced={spaced || undefined}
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
          views={option.views}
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
  views: (View | null)[]
  checked: boolean
  onChoose: (choice: Choice) => void
}

function Option({ name, value, label, views, checked, onChoose }: OptionProps) {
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
        }}
      />
      <div className="clash-body">
        <span className="clash-name" id={nameId}>
          {label}
        </span>
        <div className="clash-text" id={textId}>
          <Sides views={views} />
        </div>
      </div>
    </div>
  )
}

/** The lines of an option, or what stands for them where there is nothing to see. */
function Sides({ views }: { views: (View | null)[] }) {
  const sides = views.filter((view) => view !== null)
  if (sides.length === 0) {
    return <p className="clash-nothing">Nothing: these lines were removed</p>
  }
  if (sides.every((view) => view.text.slice(view.part.from, view.part.to).trim() === '')) {
    return <p className="clash-nothing">Blank lines only</p>
  }
  return sides.map((view, i) => <MarkdownView key={i} {...view} stated />)
}
