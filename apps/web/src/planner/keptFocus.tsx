import {
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { isWritingField } from '../editor/focusedEditor.ts'
import { useOpenNotesHere } from '../notes/openNotes.ts'
import { useFocusRequest, usePageFocus, type PageFocus } from './pageFocus.ts'

/** What had the focus in a panel as that went off the screen. */
interface Left {
  /** The note whose title or text it was. */
  writtenIn: string | undefined
  /** The selection in the title, if it was that. */
  title: [start: number, end: number] | undefined
}

function whatIsLeft(): Left {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || !isWritingField(field)) {
    return { writtenIn: undefined, title: undefined }
  }
  const { pageKind, pageKey } = field.closest<HTMLElement>('[data-page-kind]')?.dataset ?? {}
  return {
    writtenIn: pageKind === 'note' ? pageKey : undefined,
    title:
      field instanceof HTMLTextAreaElement ? [field.selectionStart, field.selectionEnd] : undefined,
  }
}

/** Puts the cursor in the title of note `key`, in the panel where it can be written in. */
function focusTitle(key: string, selection: [start: number, end: number]): void {
  const titles = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-page-title]')]
  const title = titles.find(
    (each) => each.closest<HTMLElement>('[data-page-key]')?.dataset.pageKey === key,
  )
  title?.focus({ preventScroll: true })
  title?.setSelectionRange(...selection)
}

/**
 * Keeps the focus in panel `panelId` when what had it there goes because the panel `shows` something
 * else now, as after Back: on the panel, not in what can be typed in. If that is a note that is only
 * `read` here from now on, and was being written in, the cursor goes where it is written in instead.
 * Returns what to tell as something in the panel goes (`WhileShown`).
 */
export function useKeptFocus(panelId: string, shows: string, read?: string): () => void {
  const { store } = usePageFocus()
  const { currentDay } = useOpenNotesHere()
  const left = useRef<Left>(undefined)
  const keep = useEffectEvent((had: Left) => {
    if (store.get() !== undefined || document.activeElement !== document.body) return
    if (read !== undefined && had.writtenIn === read) {
      if (had.title === undefined) store.request({ kind: 'note', key: read }, currentDay())
      else focusTitle(read, had.title)
      return
    }
    const panels = [...document.querySelectorAll<HTMLElement>('[data-panel]')]
    panels.find(({ dataset }) => dataset.panel === panelId)?.focus({ preventScroll: true })
  })
  useLayoutEffect(() => {
    const had = left.current
    left.current = undefined
    if (had !== undefined) keep(had)
  }, [shows, panelId])
  return useCallback(() => {
    // A question about the note, which goes with it, would give the focus back to it.
    const isAsked = document.activeElement?.closest('[aria-modal="true"]') != null
    const panel = isAsked ? store.panelInUse() : store.panelWithFocus()
    if (panel === panelId) left.current = whatIsLeft()
  }, [store, panelId])
}

/** Tells as `children` go, while they are still in the document: its cleanup is a layout effect's. */
export function WhileShown({ onLeft, children }: { onLeft: () => void; children: ReactNode }) {
  const left = useEffectEvent(onLeft)
  useLayoutEffect(
    () => () => {
      left()
    },
    [],
  )
  return children
}

/**
 * For a panel in which note `key` is not written in: a move to the panel ends on `section`, not in
 * another panel that has the note, and the next one goes on from here.
 */
export function useMoveEndsHere(
  section: RefObject<HTMLElement | null>,
  key: string,
  panelId: string,
): PageFocus {
  const { store } = usePageFocus()
  const request = useFocusRequest({ kind: 'note', key }, panelId)
  const isForThis = store.get()?.panel === panelId
  useLayoutEffect(() => {
    if (request === undefined || !isForThis || !request.pending()) return
    section.current?.focus({ preventScroll: true })
    request.done()
  }, [section, request, isForThis])
  return store
}
