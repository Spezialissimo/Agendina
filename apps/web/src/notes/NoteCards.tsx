import type { Note } from '@agendina/contract'
import { useQuery } from '@tanstack/react-query'
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { MarkdownView } from '../editor/MarkdownView.tsx'
import { titleOf, UNTITLED } from './titleOf.ts'
import { noteChildrenQuery, useNoteTree } from './useNoteTree.ts'

/** More than a card has room for, and little enough to draw many of them. */
const PREVIEW_LINES = 20
const PREVIEW_LENGTH = 1500
/** How far outside the page a card is drawn already. */
const AHEAD = '600px'

/**
 * The notes directly inside note `noteKey`, each as a card that opens it. `onOpen` must be stable:
 * the cards are not drawn again while the note around them is written in.
 */
export function NoteCards({ noteKey, onOpen }: { noteKey: string; onOpen: (key: string) => void }) {
  const headingId = useId()
  const { data: notes, isError } = useQuery(noteChildrenQuery(useApi(), noteKey))
  const { tree } = useNoteTree()
  if (notes === undefined) {
    return isError ? <p role="alert">The notes inside could not be loaded.</p> : null
  }
  if (notes.length === 0) return null
  return (
    <section className="note-cards" aria-labelledby={headingId}>
      <h3>
        <span id={headingId}>Notes inside</span>{' '}
        <span className="note-cards-count">{notes.length}</span>
      </h3>
      <div className="note-cards-grid">
        {notes.map((note) => (
          <Card
            key={note.key}
            note={note}
            inside={tree?.childrenOf(note.key).length ?? 0}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  )
}

const Card = memo(function Card({
  note,
  inside,
  onOpen,
}: {
  note: Note
  inside: number
  onOpen: (key: string) => void
}) {
  const title = titleOf(note)
  return (
    <button
      type="button"
      className="note-card"
      data-holds-notes={inside > 0 || undefined}
      onClick={(event) => {
        // The second click of a double click may land on a card of the note that the first opened.
        if (event.detail <= 1) onOpen(note.key)
      }}
    >
      <strong data-untitled={title === UNTITLED || undefined}>{title}</strong>{' '}
      {note.content.trim() === '' ? (
        <span className="note-card-text">Nothing written yet</span>
      ) : (
        <Preview text={note.content} />
      )}{' '}
      {inside > 0 && (
        <span className="note-card-inside">
          {inside === 1 ? '1 note inside' : `${String(inside)} notes inside`}
        </span>
      )}
    </button>
  )
})

/** The beginning of `text`, from its first line with something on it, and whether there is more. */
function beginning(text: string): { start: string; more: boolean } {
  const written = text.replace(/^(?:[^\S\n]*\n)+/, '')
  const start = written
    .slice(0, PREVIEW_LENGTH)
    .split('\n', PREVIEW_LINES)
    .join('\n')
    // Half a character, if the cut went through one.
    .replace(/\p{Cs}$/u, '')
  return { start, more: start.length < written.trimEnd().length }
}

/** The formatted beginning of a note, which fades where there is more. Drawn once it is near. */
function Preview({ text }: { text: string }) {
  const room = useRef<HTMLSpanElement>(null)
  const drawn = useRef<HTMLSpanElement>(null)
  const { start, more } = useMemo(() => beginning(text), [text])
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [cut, setCut] = useState(false)

  useEffect(() => {
    const element = room.current
    if (near || element === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { root: element.closest('.page-body, .page'), rootMargin: AHEAD },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [near])

  useLayoutEffect(() => {
    const [outer, inner] = [room.current, drawn.current]
    if (outer === null || inner === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      setCut(inner.offsetHeight > outer.clientHeight)
    })
    observer.observe(outer)
    observer.observe(inner)
    return () => {
      observer.disconnect()
    }
  }, [])

  return (
    <span
      ref={room}
      className="note-card-text"
      data-fades={cut || more || undefined}
      // The card is the only control, and its name is the title.
      aria-hidden="true"
      inert
    >
      <span ref={drawn}>{near && <MarkdownView text={start} />}</span>
    </span>
  )
}
