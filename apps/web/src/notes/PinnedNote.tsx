import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useRef } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { noteQuery } from '../editor/useNoteDocument.ts'
import { useKeptFocus, useMoveEndsHere, WhileShown } from '../planner/keptFocus.tsx'
import { CoveredEdge } from './CoveredPage.tsx'
import { NotePanel } from './NotePanel.tsx'
import { NoteReader } from './NoteReader.tsx'
import { useOpenNotesActions, useOpenNotesHere } from './openNotes.ts'
import { PinnedMark } from './PinnedMark.tsx'
import { useOpenPage } from './useOpenPage.ts'
import { usePinnedNote } from './usePinnedNote.ts'

/** Opens the layout editor to pin another note in a panel; undefined where there is none. */
export const ChoosePinnedContext = createContext<((panelId: string) => void) | undefined>(undefined)

/**
 * The panel of a pinned note: that note, or that it was deleted, or the note that lies over it. The
 * first and the last are one `NotePanel`, which knows what was made in it.
 */
export function PinnedNote({ panelId, noteKey }: { panelId: string; noteKey: string }) {
  const { shown, deletedPins, setPinDeleted, onGone } = useOpenNotesHere()
  const { now, showAt, uncover, dropCover, takeBack } = useOpenNotesActions()
  const openPage = useOpenPage()
  const here = shown.get(panelId)
  const isCovered = here?.role === 'cover'
  const isDeleted = !isCovered && deletedPins.has(noteKey)
  const key = isCovered ? here.note : noteKey
  const isRead = here?.editable === false
  const shows = isDeleted ? 'deleted' : isRead ? 'note to read' : 'note'
  const onLeft = useKeptFocus(
    panelId,
    isCovered ? `${shows} over it` : shows,
    isRead ? key : undefined,
  )
  const place = { over: panelId }
  /** Where the browser stood before a note made here showed in it. */
  const browserBefore = useRef(noteKey)

  // It can come back: text for it that was typed on another device brings it.
  const { title } = usePinnedNote(noteKey)
  const { data: note } = useQuery(noteQuery(useApi(), 'note', noteKey))
  const isBack = note != null && deletedPins.has(noteKey)
  useEffect(() => {
    if (isBack) setPinDeleted(noteKey, false)
  }, [isBack, noteKey, setPinDeleted])

  const open = (to: string) => {
    openPage({ kind: 'note', key: to }, { panelId })
  }
  return (
    <div className={isCovered ? 'covered' : 'not-covered'}>
      {isCovered && (
        <WhileShown onLeft={onLeft}>
          <CoveredEdge
            panelId={panelId}
            page={{ kind: 'note', key: noteKey }}
            title="Pinned note"
            detail={title}
            onUncover={uncover}
          />
        </WhileShown>
      )}
      <WhileShown key={shows} onLeft={onLeft}>
        {isDeleted ? (
          <DeletedNote panelId={panelId} noteKey={noteKey} />
        ) : isRead ? (
          <NoteReader panelId={panelId} noteKey={key} onOpen={open} />
        ) : (
          <NotePanel
            panelId={panelId}
            noteKey={key}
            place={isCovered ? undefined : <PinnedMark />}
            onOpen={open}
            showMade={(made) => {
              if (isCovered) {
                showAt(place, made)
                return
              }
              // In the browser if there is one, else over this one.
              browserBefore.current = now().browser
              openPage({ kind: 'note', key: made }, { panelId }, { inTitle: true })
            }}
            takeBack={(made, before) => {
              if (now().browser !== made) return takeBack(place, made, before)
              takeBack('browser', made, browserBefore.current)
              return before
            }}
            onGone={() => {
              if (!isCovered) setPinDeleted(noteKey, true)
              else if (dropCover(panelId, key)) onGone(key)
              return undefined
            }}
          />
        )}
      </WhileShown>
    </div>
  )
}

/** In place of a pinned note that was deleted. */
function DeletedNote({ panelId, noteKey }: { panelId: string; noteKey: string }) {
  const choosePinned = useContext(ChoosePinnedContext)
  const section = useRef<HTMLElement>(null)
  useMoveEndsHere(section, noteKey, panelId)
  return (
    <section
      ref={section}
      className="page note-page"
      aria-label="Pinned note"
      data-panel={panelId}
      tabIndex={-1}
    >
      <header className="note-header">
        <PinnedMark />
        <h2 className="note-title">This note was deleted</h2>
      </header>
      {choosePinned !== undefined && (
        <div className="pinned-deleted">
          <p>Choose another note for this panel in the layout editor.</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              choosePinned(panelId)
            }}
          >
            Edit layout
          </button>
        </div>
      )}
    </section>
  )
}
