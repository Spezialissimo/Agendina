import { ROOT_NOTE, type NoteTree } from '@agendina/core'
import {
  memo,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { isComposing } from '../app/composition.ts'
import { CheckIcon, ListIcon } from '../app/icons.tsx'
import { useTypeAhead } from '../app/typeAhead.ts'
import { titleOf, UNTITLED } from './titleOf.ts'

/** How far each level is indented. */
const INDENT = 24
/** What a row keeps for itself however deep it is, as in styles.css: then the tree scrolls sideways. */
const LEAST_ROW = 240

interface Row {
  key: string
  title: string
  level: number
  /** The levels whose line goes on below this row. */
  lines: readonly number[]
  /** Its place among the notes beside it, from 1, and how many they are. */
  position: number
  siblings: number
  /** Undefined for a note with nothing inside. */
  open: boolean | undefined
}

/** The rows on show, from the top. Does not recurse: a tree can be as deep as it has notes. */
function rowsOf(tree: NoteTree, open: ReadonlySet<string>): Row[] {
  const rows: Row[] = []
  const waiting: Omit<Row, 'title' | 'open'>[] = [
    { key: ROOT_NOTE, level: 0, lines: [], position: 1, siblings: 1 },
  ]
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const { key, level, lines } = next
    const inside = tree.childrenOf(key)
    const isOpen = inside.length === 0 ? undefined : open.has(key)
    rows.push({ ...next, title: titleOf(tree.get(key) ?? { title: null }), open: isOpen })
    if (isOpen !== true) continue
    for (let i = inside.length - 1; i >= 0; i--) {
      const child = inside[i]
      if (child === undefined) continue
      waiting.push({
        key: child.key,
        level: level + 1,
        lines: i === inside.length - 1 ? lines : [...lines, level + 1],
        position: i + 1,
        siblings: inside.length,
      })
    }
  }
  return rows
}

/**
 * The tree of notes, to choose one from. `refused` has the words beside a note that cannot be
 * chosen. The way to `startAt`, by default the selected note, is open at first. Arrows, letters,
 * Home and End go through the tree; Enter, Space or a click chooses.
 */
export function TreePicker({
  tree,
  selected,
  startAt = selected,
  onSelect,
  refused,
  disabled = false,
}: {
  tree: NoteTree
  selected: string | undefined
  startAt?: string | undefined
  onSelect: (key: string) => void
  refused: (key: string) => string | undefined
  /** For a while nothing can be chosen; the keys still go through the tree. */
  disabled?: boolean
}) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set([
        ROOT_NOTE,
        ...(startAt === undefined ? [] : tree.pathTo(startAt).map(({ key }) => key)),
      ]),
  )
  const [current, setCurrent] = useState(startAt ?? ROOT_NOTE)
  const rows = useMemo(() => rowsOf(tree, open), [tree, open])
  const indexes = useMemo(() => new Map(rows.map(({ key }, index) => [key, index])), [rows])
  // The note the keys are on; where it does not show (any more), the nearest one above it.
  const shown = [
    current,
    ...tree
      .pathTo(current)
      .map(({ key }) => key)
      .reverse(),
  ]
  const active = shown.find((key) => indexes.has(key)) ?? ROOT_NOTE
  const at = indexes.get(active) ?? 0

  // Whether the focus is in the tree, also when the row that had it is gone.
  const focused = useRef(false)
  const rowOf = (key: string) =>
    list.current?.querySelector<HTMLElement>(`[role="treeitem"][data-key="${key}"]`)
  const goTo = (key: string) => {
    setCurrent(key)
    const element = rowOf(key)
    if (element == null) return
    element.focus({ preventScroll: true })
    scrollTo(element)
  }
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) {
      rowOf(active)?.focus({ preventScroll: true })
    }
  })
  useLayoutEffect(() => {
    const element = list.current?.querySelector<HTMLElement>('[tabindex="0"]')
    if (element != null) scrollTo(element)
  }, [])

  const setRowOpen = (key: string, isOpen: boolean) => {
    const next = new Set(open)
    if (isOpen) next.add(key)
    else next.delete(key)
    setOpen(next)
  }
  const choose = (key: string) => {
    if (!disabled && refused(key) === undefined) onSelect(key)
  }

  const typeAhead = useTypeAhead()
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || isComposing(event.nativeEvent)) return
    const { typed, to } = typeAhead(
      event,
      rows.map(({ title }) => title),
      at,
    )
    const row = rows[at]
    if (row === undefined) return
    let target = to === undefined ? undefined : rows[to]?.key
    if (!typed) {
      switch (event.key) {
        case 'ArrowDown':
          target = rows[at + 1]?.key
          break
        case 'ArrowUp':
          target = rows[at - 1]?.key
          break
        case 'Home':
          target = rows[0]?.key
          break
        case 'End':
          target = rows.at(-1)?.key
          break
        case 'ArrowRight':
          if (row.open === false) setRowOpen(row.key, true)
          else if (row.open === true) target = rows[at + 1]?.key
          break
        case 'ArrowLeft':
          if (row.open === true) setRowOpen(row.key, false)
          else target = tree.parentOf(row.key)
          break
        case 'Enter':
        case ' ':
          choose(row.key)
          break
        default:
          return
      }
    }
    event.preventDefault()
    if (target !== undefined) goTo(target)
  }

  const onClick = (event: MouseEvent) => {
    const { target } = event
    if (!(target instanceof Element)) return
    const key = target.closest<HTMLElement>('[role="treeitem"]')?.dataset.key
    if (key === undefined) return
    goTo(key)
    if (target.closest('button') === null) choose(key)
    else setRowOpen(key, !open.has(key))
  }

  return (
    <div className="tree-picker">
      <ul
        ref={list}
        role="tree"
        aria-label="Notes"
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
        }}
      >
        {rows.map((row) => (
          <TreeRow
            key={row.key}
            id={`${id}-${row.key}`}
            noteKey={row.key}
            title={row.title}
            level={row.level}
            lines={row.lines.join(' ')}
            position={row.position}
            siblings={row.siblings}
            open={row.open}
            selected={row.key === selected}
            refused={refused(row.key)}
            active={row.key === active}
          />
        ))}
      </ul>
    </div>
  )
}

/** Only plain values, so that going through a large tree renders the rows it is about. */
const TreeRow = memo(function TreeRow({
  id,
  noteKey,
  title,
  level,
  lines,
  position,
  siblings,
  open,
  selected,
  refused,
  active,
}: {
  id: string
  noteKey: string
  title: string
  level: number
  lines: string
  position: number
  siblings: number
  open: boolean | undefined
  selected: boolean
  refused: string | undefined
  active: boolean
}) {
  return (
    <li
      role="treeitem"
      className="tree-row"
      data-key={noteKey}
      aria-labelledby={`${id}-title`}
      aria-describedby={refused === undefined ? undefined : `${id}-refused`}
      aria-level={level + 1}
      aria-posinset={position}
      aria-setsize={siblings}
      aria-expanded={open}
      aria-selected={selected}
      aria-disabled={refused === undefined ? undefined : true}
      tabIndex={active ? 0 : -1}
      style={{ '--indent': `${String(level * INDENT)}px` } as CSSProperties}
    >
      {level > 0 && (
        <span
          className="tree-lines"
          data-last={position === siblings || undefined}
          style={{ width: level * INDENT, background: linesAt(lines) }}
        />
      )}
      <span
        id={`${id}-title`}
        className="tree-title"
        data-untitled={title === UNTITLED || undefined}
      >
        {title}
      </span>
      {refused !== undefined && (
        <span id={`${id}-refused`} className="tree-refused">
          {refused}
        </span>
      )}
      {selected && <CheckIcon />}
      {open === undefined ? (
        <span className="tree-no-toggle" />
      ) : (
        <button
          type="button"
          className="tree-toggle"
          tabIndex={-1}
          aria-label={`${open ? 'Close' : 'Open'} ${title}`}
        >
          <ListIcon />
        </button>
      )}
    </li>
  )
})

/** The lines beside a row, as one background: a deep tree would need many elements for them. */
function linesAt(levels: string): string | undefined {
  if (levels === '') return undefined
  return levels
    .split(' ')
    .map((level) => {
      const left = Number(level) * INDENT - 8
      return `linear-gradient(var(--edge), var(--edge)) ${String(left)}px 0 / 1px 100% no-repeat`
    })
    .join(', ')
}

/** Scrolls the tree as little as it takes to show the row, sideways to where it begins. */
function scrollTo(row: HTMLElement): void {
  const view = row.closest('.tree-picker')
  if (view === null) return
  const [outer, inner] = [view.getBoundingClientRect(), row.getBoundingClientRect()]
  const over = outer.top - inner.top
  const under = inner.bottom - (outer.top + view.clientHeight)
  if (over > 0) view.scrollTop -= over
  else if (under > 0) view.scrollTop += under
  const before = outer.left - (inner.left - Math.min(INDENT, row.offsetLeft))
  const after = inner.left + LEAST_ROW - (outer.left + view.clientWidth)
  if (before > 0) view.scrollLeft -= before
  else if (after > 0) view.scrollLeft += after
}
