import { noteSetId, type NoteTree } from '@agendina/core'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApi, useScreen } from '../app/AppProviders.tsx'
import { useHiddenParts } from '../app/visiblePart.ts'
import { useSession } from '../auth/session.ts'
import { useUnresolvedPages } from '../editor/unresolved.ts'
import { conflictsIn, deleteNote, dropDeleted, type Desk } from './deleteNote.ts'
import { treeNow, useNoteTree } from './useNoteTree.ts'
import { useNoteModal } from './useNoteModal.ts'

const FAILED = 'The note could not be deleted.'

/** What the user is asked to agree to. */
interface Question {
  /** The note, first, and everything inside it. */
  keys: readonly string[]
  /** How many are directly inside. */
  inside: number
  /** Those in conflict with another device. */
  conflicts: readonly string[]
}

function questionAbout(desk: Desk, tree: NoteTree, key: string): Question {
  const keys = tree.within(key)
  return { keys, inside: tree.childrenOf(key).length, conflicts: conflictsIn(desk, keys) }
}

const notes = (count: number) => (count === 1 ? '1 note' : `${String(count)} notes`)

function explanation(title: string, { keys, inside }: Question): string {
  const deeper = keys.length - 1 - inside
  const within = inside === 1 ? 'the note inside it' : `the ${String(inside)} notes inside it`
  const which =
    inside === 0
      ? `“${title}” has no notes inside it.`
      : deeper === 0
        ? `“${title}” and ${within}.`
        : `“${title}”, ${within} and ${String(deeper)} deeper down.`
  const them = keys.length === 1 ? 'it' : 'them'
  return `${which} Links to ${them} keep their words, but no longer open anything.`
}

/** Asks whether to delete note `noteKey` and everything inside it, and does so. */
export function DeleteNoteDialog({
  noteKey,
  title,
  onClose,
}: {
  noteKey: string
  title: string
  onClose: () => void
}) {
  const desk = {
    api: useApi(),
    queryClient: useQueryClient(),
    session: useSession(),
    unresolved: useUnresolvedPages(),
  }
  const { tree, isError } = useNoteTree()
  // As it was when asked: a number that changes under the pointer would not be agreed to.
  const [question, setQuestion] = useState<Question>()
  if (question === undefined && tree?.has(noteKey) === true) {
    setQuestion(questionAbout(desk, tree, noteKey))
  }
  /** `saving` can still be stopped, `deleting` cannot. */
  const [doing, setDoing] = useState<'asking' | 'saving' | 'deleting'>('asking')
  const [problem, setProblem] = useState<string>()
  /** The server was asked, and may have done it after all. */
  const [sent, setSent] = useState(false)
  const isOpen = useRef(false)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])

  const id = useId()
  const backdrop = useRef<HTMLDivElement>(null)
  const screen = useScreen()
  const hiddenParts = useHiddenParts()
  const keepButton = useRef<HTMLButtonElement>(null)
  const keep = () => {
    if (doing !== 'deleting') onClose()
  }
  useNoteModal(backdrop, { first: () => keepButton.current, onClose: keep })

  // Deleted on another device, or here by a request whose answer was lost.
  const isGone = doing === 'asking' && tree !== undefined && !tree.has(noteKey)
  const goneMeanwhile = useEffectEvent(async () => {
    if (sent && question !== undefined) await dropDeleted(desk, question.keys, true)
    onClose()
  })
  useLayoutEffect(() => {
    if (isGone) void goneMeanwhile()
  }, [isGone])

  const go = async ({ keys, conflicts }: Question) => {
    setDoing('saving')
    setProblem(undefined)
    const outcome = await deleteNote(desk, keys, conflicts, () => {
      if (!isOpen.current) return false
      setDoing('deleting')
      setSent(true)
      return true
    })
    if (!isOpen.current) return
    if (outcome === 'deleted' || outcome === 'stopped') {
      onClose()
      return
    }
    setDoing('asking')
    const now = treeNow(desk.queryClient)
    const next = now?.has(noteKey) === true ? questionAbout(desk, now, noteKey) : undefined
    const isOther = next !== undefined && noteSetId(next.keys) !== noteSetId(keys)
    if (outcome === 'notes changed' && isOther) {
      setQuestion(next)
      setProblem('The notes inside it changed meanwhile. Nothing was deleted.')
      // A second press on the other button would agree to notes not read about yet.
      keepButton.current?.focus({ preventScroll: true })
    } else setProblem(FAILED)
  }

  const busy = doing !== 'asking'
  return createPortal(
    // Keeps the note in use, to go back to.
    <div
      ref={backdrop}
      className="confirm-backdrop"
      data-screen={screen}
      style={hiddenParts}
      data-keeps-page-side=""
    >
      <div
        className="popup confirm delete-note"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
      >
        <h2 id={`${id}-title`}>
          {question === undefined ? `Delete “${title}”?` : `Delete ${notes(question.keys.length)}?`}
        </h2>
        <p id={`${id}-text`}>
          {question !== undefined
            ? explanation(title, question)
            : isError
              ? 'The notes could not be loaded.'
              : 'Loading…'}
        </p>
        {problem !== undefined && !isGone && (
          <p className="delete-note-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="delete-note-actions">
          <button
            type="button"
            ref={keepButton}
            className="button"
            // Not `disabled`, which would drop the focus.
            aria-disabled={doing === 'deleting' || undefined}
            onClick={keep}
          >
            Keep
          </button>
          <button
            type="button"
            className="button danger"
            aria-disabled={question === undefined || busy || undefined}
            aria-busy={busy || undefined}
            onClick={() => {
              if (question !== undefined && !busy) void go(question)
            }}
          >
            {question === undefined ? 'Delete' : `Delete ${notes(question.keys.length)}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
