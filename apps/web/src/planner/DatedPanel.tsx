import type { NoteView } from '@agendina/core'
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react'
import { CoveredPage } from '../notes/CoveredPage.tsx'
import { useOpenNotesHere } from '../notes/openNotes.ts'
import { NotePage } from './NotePage.tsx'
import { usePageFocus } from './pageFocus.ts'

/** The panel of a day or a week: its page, or the note that lies over it. */
export function DatedPanel({ panelId, view }: { panelId: string; view: NoteView }) {
  const { shown } = useOpenNotesHere()
  const cover = shown.get(panelId)
  const { store } = usePageFocus()
  const shows = cover === undefined ? 'page' : cover.editable ? 'note' : 'note to read'

  // One goes with the focus that it had, as after Back: it stays in the panel, but not in what can
  // be typed in.
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    const had = hadFocus.current
    hadFocus.current = false
    if (!had || store.get() !== undefined || document.activeElement !== document.body) return
    const panels = [...document.querySelectorAll<HTMLElement>('[data-panel]')]
    panels.find(({ dataset }) => dataset.panel === panelId)?.focus({ preventScroll: true })
  }, [shows, panelId, store])

  return (
    <Shown
      key={shows}
      onLeft={() => {
        hadFocus.current = store.panelWithFocus() === panelId
      }}
    >
      {cover === undefined ? (
        <NotePage panelId={panelId} view={view} />
      ) : (
        <CoveredPage panelId={panelId} view={view} cover={cover} />
      )}
    </Shown>
  )
}

/** Tells as `children` go, while they are still in the document: its cleanup is a layout effect's. */
function Shown({ onLeft, children }: { onLeft: () => void; children: ReactNode }) {
  const left = useEffectEvent(onLeft)
  useLayoutEffect(
    () => () => {
      left()
    },
    [],
  )
  return children
}
