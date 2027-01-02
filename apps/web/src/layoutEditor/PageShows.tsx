import { contentKey, type PanelContent } from '@agendina/core'
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react'
import { CheckIcon, ListIcon } from '../app/icons.tsx'
import { choicesFor, contentExplanation, contentLabel } from './pageChoices.ts'
import { placeList } from '../app/placePopup.ts'

const NAME = 'Page shows'
/** How far the list stays from the window's edges. */
const MARGIN = 8
/** Letters typed with no longer pause than this are one word. */
const SAME_WORD_MS = 700

const positionOf = (event: MouseEvent) => `${String(event.clientX)},${String(event.clientY)}`

interface Props {
  current: PanelContent
  /** The `contentKey`s of the choices that would not work now. */
  unavailable: ReadonlySet<string>
  onChoose: (content: PanelContent) => void
}

/** What a page shows: a button that says it, and opens the list of what else it can show. */
export function PageShows({ current, unavailable, onChoose }: Props) {
  const [open, setOpen] = useState(false)
  // Where the pointer was when it opened the list, if it did.
  const [openedAt, setOpenedAt] = useState<string>()
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const label = contentLabel(current)

  // Also a finger's tap on something that does not take the focus.
  useEffect(() => {
    if (!open) return
    const pressed = (event: PointerEvent) => {
      if (root.current?.contains(event.target as Node) !== true) setOpen(false)
    }
    window.addEventListener('pointerdown', pressed, true)
    return () => {
      window.removeEventListener('pointerdown', pressed, true)
    }
  }, [open])

  /** Closes the list with the focus back on its button. */
  const close = () => {
    button.current?.focus()
    setOpen(false)
  }

  return (
    <div ref={root} className="page-shows" data-control>
      <button
        ref={button}
        type="button"
        className="button page-shows-button"
        aria-label={`${NAME}: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onMouseDown={(event) => {
          // Taking the focus from the list would close it, and the click open it again.
          if (open) event.preventDefault()
        }}
        onClick={(event) => {
          if (open) {
            close()
            return
          }
          // A click made with a key has no place.
          setOpenedAt(event.detail === 0 ? undefined : positionOf(event))
          setOpen(true)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          setOpenedAt(undefined)
          setOpen(true)
        }}
      >
        <span>{label}</span>
        <ListIcon />
      </button>
      {open && (
        <ChoiceList
          current={current}
          unavailable={unavailable}
          button={button}
          openedAt={openedAt}
          onChoose={(content) => {
            close()
            if (contentKey(content) !== contentKey(current)) onChoose(content)
          }}
          onClose={close}
          onLeave={() => {
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}

/** The open list, which has the focus: `aria-activedescendant` is the choice the keys are on. */
function ChoiceList({
  current,
  unavailable,
  button,
  openedAt,
  onChoose,
  onClose,
  onLeave,
}: Props & {
  button: RefObject<HTMLButtonElement | null>
  openedAt: string | undefined
  onClose: () => void
  /** The focus went elsewhere. */
  onLeave: () => void
}) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const sections = choicesFor(current)
  // Those the keys go to: a choice that is not available is passed over.
  const available = sections.flat().filter((content) => !unavailable.has(contentKey(content)))
  const [active, setActive] = useState(contentKey(current))
  const at = available.findIndex((content) => contentKey(content) === active)
  const typed = useRef({ word: '', time: 0 })
  // Where the pointer was last seen: only one that has moved takes the choice from the keys. Safari
  // says it moved when the list scrolls under it.
  const pointer = useRef(openedAt)

  const place = useEffectEvent(() => {
    const element = list.current
    const anchor = button.current?.getBoundingClientRect()
    if (element === null || anchor === undefined) return
    element.style.translate = ''
    const own = element.getBoundingClientRect()
    if (own.width === 0) return
    const borders = own.height - element.clientHeight
    const { left, top, height } = placeList({
      size: { width: own.width, height: element.scrollHeight + borders },
      button: anchor,
      bounds: {
        left: MARGIN,
        top: MARGIN,
        right: window.innerWidth - MARGIN,
        bottom: window.innerHeight - MARGIN,
      },
    })
    element.style.height = `${String(height)}px`
    element.style.translate = `${String(left - own.left)}px ${String(top - own.top)}px`
  })
  useLayoutEffect(() => {
    place()
    list.current?.focus({ preventScroll: true })
    const onResize = () => {
      place()
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])
  useLayoutEffect(() => {
    const option = document.getElementById(`${id}-${active}`)
    // jsdom has no layout, and no scrolling.
    if (option !== null && 'scrollIntoView' in option) option.scrollIntoView({ block: 'nearest' })
  }, [id, active])

  const goTo = (content: PanelContent | undefined) => {
    if (content !== undefined) setActive(contentKey(content))
  }

  /** The word being typed at `time`; empty when the next letter begins one. */
  const wordAt = (time: number) =>
    time - typed.current.time > SAME_WORD_MS ? '' : typed.current.word

  const onLetter = (letter: string, time: number) => {
    const word = wordAt(time) + letter.toLowerCase()
    typed.current = { word, time }
    // One letter, also again and again, goes on to the next choice that begins with it; a word
    // that goes on may stay where it is.
    const first = word.charAt(0)
    const repeated = word === first.repeat(word.length)
    const start = repeated ? at + 1 : at
    const inOrder = [...available.slice(start), ...available.slice(0, start)]
    const prefix = repeated ? first : word
    goTo(inOrder.find((content) => contentLabel(content).toLowerCase().startsWith(prefix)))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const { key } = event
    // A space in a word, as in "day after", does not choose.
    if (key.length === 1 && (key !== ' ' || wordAt(event.timeStamp) !== '')) {
      onLetter(key, event.timeStamp)
      event.preventDefault()
      return
    }
    // Any other key ends the word, but Shift is part of typing one.
    if (key !== 'Shift') typed.current = { word: '', time: 0 }
    if (key === 'ArrowDown') goTo(available[at + 1])
    else if (key === 'ArrowUp') goTo(available[at - 1])
    else if (key === 'Home') goTo(available[0])
    else if (key === 'End') goTo(available.at(-1))
    else if (key === 'Escape') onClose()
    else if (key === 'Enter' || key === ' ') {
      const chosen = available[at]
      if (chosen !== undefined) onChoose(chosen)
    } else return
    // The editor's own Escape waits for a key nobody took.
    event.preventDefault()
  }

  return (
    <ul
      ref={list}
      className="popup page-shows-list"
      role="listbox"
      aria-label={NAME}
      aria-activedescendant={`${id}-${active}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // The window losing the focus is not the user leaving the list.
        if (document.activeElement !== event.currentTarget) onLeave()
      }}
    >
      {sections.map((contents, section) => (
        <Fragment key={section}>
          {section > 0 && <li role="presentation" />}
          {contents.map((content) => {
            const key = contentKey(content)
            const explanation = contentExplanation(content)
            const disabled = unavailable.has(key)
            const selected = key === contentKey(current)
            return (
              <li
                key={key}
                id={`${id}-${key}`}
                role="option"
                aria-labelledby={`${id}-${key}-name`}
                aria-describedby={explanation === undefined ? undefined : `${id}-${key}-about`}
                aria-selected={selected}
                aria-disabled={disabled || undefined}
                data-active={key === active || undefined}
                onPointerEnter={(event) => {
                  pointer.current ??= positionOf(event)
                }}
                onPointerMove={(event) => {
                  const position = positionOf(event)
                  if (pointer.current === position) return
                  pointer.current = position
                  if (!disabled) setActive(key)
                }}
                onClick={() => {
                  if (!disabled) onChoose(content)
                }}
              >
                <span>
                  <span id={`${id}-${key}-name`}>{contentLabel(content)}</span>
                  {explanation !== undefined && (
                    <small id={`${id}-${key}-about`}>{explanation}</small>
                  )}
                </span>
                {selected && <CheckIcon />}
              </li>
            )
          })}
        </Fragment>
      ))}
    </ul>
  )
}
