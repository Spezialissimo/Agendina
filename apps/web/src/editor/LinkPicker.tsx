import { addDays, type NoteChoice } from '@agendina/core'
import type { EditorView } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useScreen } from '../app/AppProviders.tsx'
import { DateIcon, NoteIcon, PlusIcon } from '../app/icons.tsx'
import { placeList } from '../app/placePopup.ts'
import { CreateNoteDialog } from '../notes/CreateNoteDialog.tsx'
import { titleOf } from '../notes/titleOf.ts'
import { pageSubtitle } from '../planner/weeks.ts'
import {
  chooseParent,
  chooseRow,
  optionId,
  pointAt,
  stopAsking,
  type Asked,
  type Linking,
  type LinkMenu,
  type LinkRow,
} from './linkMenu.ts'

/** How far the list stays from the edges of what is visible. */
const MARGIN = { phone: 14, desktop: 6 }
/** Between the letters and the list, beside what every list keeps from its button. */
const LINE_GAP = 6

/** What of the window shows, with the on-screen keyboard over the rest. */
function visiblePart(margin: number) {
  const seen = window.visualViewport
  const [left, top] = [seen?.offsetLeft ?? 0, seen?.offsetTop ?? 0]
  return {
    left: left + margin,
    top: top + margin,
    right: left + (seen?.width ?? window.innerWidth) - margin,
    bottom: top + (seen?.height ?? window.innerHeight) - margin,
  }
}

/** The list that "[[" opens, and the question where a new note goes. */
export function LinkPicker({
  id,
  menu,
  asked,
  linking,
  editor,
}: {
  id: string
  menu: LinkMenu | undefined
  asked: Asked | undefined
  linking: Linking
  editor: () => EditorView | undefined
}) {
  const count = menu?.rows.length ?? 0
  const withEditor = (act: (view: EditorView) => void) => {
    const view = editor()
    if (view?.dom.isConnected === true) act(view)
  }
  return (
    <>
      {createPortal(
        // Always there, as only what changes in it is read out.
        <div className="visually-hidden" aria-live="polite">
          {menu === undefined || menu.query === ''
            ? ''
            : count === 1
              ? '1 result'
              : `${String(count)} results`}
        </div>,
        document.body,
      )}
      {menu !== undefined && count > 0 && (
        <LinkList id={id} menu={menu} linking={linking} editor={editor} />
      )}
      {asked !== undefined && (
        <CreateNoteDialog
          title={asked.title}
          usualPlace={linking.parentKey}
          onCreate={(parentKey) => {
            withEditor((view) => {
              chooseParent(view, parentKey)
            })
          }}
          onClose={() => {
            withEditor(stopAsking)
          }}
          // Also by touch: the user is in the middle of writing.
          giveBack={() => {
            withEditor((view) => {
              view.focus()
            })
          }}
        />
      )}
    </>
  )
}

function LinkList({
  id,
  menu,
  linking,
  editor,
}: {
  id: string
  menu: LinkMenu
  linking: Linking
  editor: () => EditorView | undefined
}) {
  const list = useRef<HTMLUListElement>(null)
  const { rows, active, to } = menu
  const phone = useScreen() === 'phone'

  const place = useRef(() => {})
  useLayoutEffect(() => {
    place.current = () => {
      const [view, element] = [editor(), list.current]
      const cursor = view?.coordsAtPos(to)
      if (view === undefined || element === null || cursor == null) return
      // Its own height, whatever it was given before.
      element.style.height = ''
      const bounds = visiblePart(phone ? MARGIN.phone : MARGIN.desktop)
      element.style.maxWidth = `${String(bounds.right - bounds.left)}px`
      const { offsetWidth: width, offsetHeight: height } = element
      const { left, right } = view.contentDOM.getBoundingClientRect()
      const at = placeList({
        size: { width, height },
        button: { left, right, top: cursor.top - LINE_GAP, bottom: cursor.bottom + LINE_GAP },
        bounds,
      })
      const page = view.dom.closest('.page-body, [data-panel]')?.getBoundingClientRect()
      const isInView = page === undefined || (cursor.bottom > page.top && cursor.top < page.bottom)
      element.style.left = `${String(at.left)}px`
      element.style.top = `${String(at.top)}px`
      if (at.height < height) element.style.height = `${String(at.height)}px`
      element.style.visibility = isInView ? '' : 'hidden'
    }
    place.current()
  }, [editor, to, rows, phone])
  useEffect(() => {
    const again = (event: Event) => {
      if (event.target !== list.current) place.current()
    }
    const seen = window.visualViewport
    window.addEventListener('scroll', again, true)
    window.addEventListener('resize', again)
    seen?.addEventListener('resize', again)
    seen?.addEventListener('scroll', again)
    return () => {
      window.removeEventListener('scroll', again, true)
      window.removeEventListener('resize', again)
      seen?.removeEventListener('resize', again)
      seen?.removeEventListener('scroll', again)
    }
  }, [])
  useLayoutEffect(() => {
    const element = list.current
    const row = element?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (element == null || row == null) return
    const [over, under] = [
      element.scrollTop - row.offsetTop,
      row.offsetTop + row.offsetHeight - (element.scrollTop + element.clientHeight),
    ]
    if (over > 0) element.scrollTop -= over
    else if (under > 0) element.scrollTop += under
  }, [active, rows])

  const act = (what: (view: EditorView, index: number) => void, index: number) => {
    const view = editor()
    if (view !== undefined) what(view, index)
  }
  return createPortal(
    <ul
      ref={list}
      id={id}
      className="popup link-list"
      role="listbox"
      aria-label="Link to"
      // The cursor stays in the text.
      onMouseDown={(event) => {
        event.preventDefault()
      }}
    >
      {rows.flatMap((row, index) => [
        ...(row.type === 'create' && !row.asks && index > 0
          ? [<li key="line" role="presentation" className="link-list-line" />]
          : []),
        <li
          key={rowKey(row)}
          id={optionId(id, index)}
          role="option"
          aria-selected={index === active}
          onPointerMove={({ pointerType }) => {
            if (pointerType === 'mouse' && index !== active) act(pointAt, index)
          }}
          onClick={() => {
            act(chooseRow, index)
          }}
        >
          <RowContent row={row} place={placeOf(row, { rows, menu, linking, phone })} />
        </li>,
      ])}
    </ul>,
    document.body,
  )
}

const rowKey = (row: LinkRow) =>
  row.type === 'create'
    ? `create ${String(row.asks)}`
    : `${row.choice.page.kind}/${row.choice.page.key}`

function RowContent({ row, place }: { row: LinkRow; place: string }) {
  const icon =
    row.type === 'note' ? <NoteIcon /> : row.type === 'date' ? <DateIcon /> : <PlusIcon />
  return (
    <>
      {icon}
      <span className="link-list-label">{labelOf(row)}</span>
      {place !== '' && <span className="link-list-place">{place}</span>}
    </>
  )
}

function labelOf(row: LinkRow): ReactNode {
  if (row.type === 'create') return `Create “${row.title}”${row.asks ? '…' : ''}`
  const { label, match } = row.choice
  if (match === undefined) return label
  return (
    <>
      {label.slice(0, match.from)}
      <strong>{label.slice(match.from, match.to)}</strong>
      {label.slice(match.to)}
    </>
  )
}

/** What tells a row from others of the same name: where a note is, or the dates. */
function placeOf(
  row: LinkRow,
  {
    rows,
    menu,
    linking: { locale, parentKey },
    phone,
  }: { rows: readonly LinkRow[]; menu: LinkMenu; linking: Linking; phone: boolean },
): string {
  if (row.type === 'create') {
    if (row.asks) return 'Choose where'
    return `in ${titleOf(menu.tree?.get(parentKey) ?? { title: null })}`
  }
  if (row.type === 'date') {
    const { kind, key } = row.choice.page
    if (kind === 'note') return ''
    // Over two years, Intl names both, for which there is no room.
    const isSplit = kind === 'week' && key.slice(0, 4) !== addDays(key, 6).slice(0, 4)
    if (!isSplit) return pageSubtitle(kind, key, locale, { year: !phone })
    const ends = [key, addDays(key, 6)]
    return ends.map((day) => pageSubtitle('day', day, locale, { year: false })).join(' – ')
  }
  const { choice } = row
  const place = shortPath(choice, phone)
  const isShared = rows.some(
    (other) =>
      other.type === 'note' &&
      other.choice !== choice &&
      other.choice.label === choice.label &&
      shortPath(other.choice, phone) === place,
  )
  return isShared ? choice.above.map(titleOf).join(' › ') : place
}

/** The first and the last level; on the phone, where there is less room, only the last. */
function shortPath({ above }: NoteChoice, phone: boolean): string {
  const levels = above.map(titleOf)
  const [first = '', last = ''] = [levels[0], levels.at(-1)]
  if (phone) return levels.length > 1 ? `… › ${last}` : last
  return levels.length > 3 ? `${first} › … › ${last}` : levels.join(' › ')
}
