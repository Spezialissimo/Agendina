import { formatBinding, type KeymapEntry } from '@agendina/core'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { usePlatform, useScreen } from '../app/AppProviders.tsx'
import { isComposing } from '../app/composition.ts'
import { usePageFocus } from '../planner/pageFocus.ts'
import { giveFocusBack } from '../planner/writingPlace.ts'
import { COMMANDS, type CommandId } from './registry.ts'

interface Props {
  keymap: KeymapEntry[]
  /** Commands that cannot do anything right now are not listed. */
  isAvailable?: (id: CommandId) => boolean
  onRun: (id: CommandId) => void
  onClose: () => void
}

/**
 * ⌘K: find any command by name, see its shortcut, run it. Closed, it gives the focus back to where
 * it was, before the command runs: that then does what it does from its shortcut.
 */
export function CommandPalette({ keymap, isAvailable = () => true, onRun, onClose }: Props) {
  const platform = usePlatform()
  const phone = useScreen() === 'phone'
  const listId = useId()
  const { store } = usePageFocus()
  // Read before the field takes it.
  const [before] = useState(() => document.activeElement)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  // Whether a command is being chosen by key: a phone shows which one only then.
  const [arrowed, setArrowed] = useState(false)
  // Where the pointer was last seen. Safari says it moved when the list scrolls under it.
  const pointer = useRef<string>(undefined)
  const positionOf = (event: PointerEvent) => `${String(event.clientX)},${String(event.clientY)}`
  const matches = COMMANDS.filter(
    (c) =>
      c.id !== 'palette.open' &&
      isAvailable(c.id) &&
      // A phone shows one page at a time: there is none to move to.
      !(phone && c.id.startsWith('page.move')) &&
      c.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const selected = Math.min(active, matches.length - 1)

  const close = () => {
    giveFocusBack(before, store)
    onClose()
  }
  const run = (id: CommandId) => {
    close()
    onRun(id)
  }

  const onInputKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = (selected + step + matches.length) % Math.max(matches.length, 1)
      setActive(next)
      setArrowed(true)
      const option = document.getElementById(`${listId}-${String(next)}`)
      // jsdom has no layout, and no scrolling.
      if (option !== null && 'scrollIntoView' in option) option.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const command = matches[selected]
      if (command !== undefined) run(command.id)
    }
  }

  // Wherever the focus is in the palette, which is modal: it stays in it.
  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isComposing(event.nativeEvent)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input, button')]
      const at = stops.indexOf(document.activeElement as HTMLElement)
      stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus()
    }
  }

  return (
    // Keeps the side the user was writing on, for the navigation commands run from here.
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return
        // The press would move the focus on to what is under it.
        event.preventDefault()
        close()
      }}
      data-keeps-page-side=""
    >
      <div
        className="popup palette"
        role="dialog"
        aria-modal="true"
        aria-label="Commands"
        // Takes the focus of a click on what cannot, which would otherwise leave the palette.
        tabIndex={-1}
        data-choosing={arrowed || query !== '' || undefined}
        onKeyDown={onDialogKeyDown}
      >
        <div className="palette-bar">
          <input
            className={phone ? 'field-control' : undefined}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              matches[selected] === undefined ? undefined : `${listId}-${String(selected)}`
            }
            aria-label="Search commands"
            placeholder="Type a command…"
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
              const list = document.getElementById(listId)
              if (list !== null) list.scrollTop = 0
            }}
            onKeyDown={onInputKeyDown}
          />
          {phone && (
            // A full-screen palette has no backdrop to tap, and a phone keyboard has no Escape.
            <button type="button" className="button quiet" onClick={close}>
              Close
            </button>
          )}
        </div>
        <ul id={listId} role="listbox" aria-label="Commands">
          {matches.map((command, index) => {
            const binding = keymap.find((e) => e.commandId === command.id)?.binding
            return (
              <li
                key={command.id}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={index === selected}
                // Only a pointer that has moved: the arrows scroll the list under a resting one,
                // which must not take the selection back.
                onPointerEnter={(event) => {
                  pointer.current ??= positionOf(event)
                }}
                onPointerMove={(event) => {
                  const position = positionOf(event)
                  if (pointer.current === position) return
                  pointer.current = position
                  setActive(index)
                }}
                onClick={() => {
                  run(command.id)
                }}
              >
                <span>{command.title}</span>
                {binding !== undefined && !phone && <kbd>{formatBinding(binding, platform)}</kbd>}
              </li>
            )
          })}
          {matches.length === 0 && <li className="palette-empty">No matching command</li>}
        </ul>
      </div>
    </div>
  )
}
