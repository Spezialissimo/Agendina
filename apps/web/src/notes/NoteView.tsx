import { ROOT_NOTE, ROOT_TITLE } from '@agendina/core'
import { useQuery } from '@tanstack/react-query'
import {
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { isComposing } from '../app/composition.ts'
import { PlusIcon } from '../app/icons.tsx'
import type { SaveStatus } from '../editor/autosave.ts'
import { rememberTitle, WRITTEN_IN } from '../editor/focusedEditor.ts'
import { noteQuery, useNoteDocument } from '../editor/useNoteDocument.ts'
import {
  useFocusRequest,
  usePageFocus,
  useWritingPage,
  type EditorFocusRequest,
} from '../planner/pageFocus.ts'
import { PageText, PageTools } from '../planner/PageText.tsx'
import { useTextSize } from '../planner/textSize.ts'
import { DeleteNoteDialog } from './DeleteNoteDialog.tsx'
import { LinkedFrom } from './LinkedFrom.tsx'
import { NoteCards } from './NoteCards.tsx'
import { MoveNoteDialog } from './MoveNoteDialog.tsx'
import { isDraft } from './newNote.ts'
import { NoteMenu } from './NoteMenu.tsx'
import { cleanTitle, useTitleUnsaved } from './noteTitle.ts'
import { titleOf, UNTITLED } from './titleOf.ts'
import { useNoteTitle } from './useNoteTitle.ts'
import { isOutdated, useKnownNote, useNoteTree, useReadAgain } from './useNoteTree.ts'

interface Props {
  panelId: string
  noteKey: string
  /** It lies over the page of the selected day or week, and stands for that. */
  selected?: boolean
  /** What the header starts with, above the title: where the note is. */
  place?: ReactNode
  /** Something to say about the note on show. */
  notice?: ReactNode
  /** The cursor starts in the title. */
  startsInTitle: boolean
  /** A note inside was chosen. */
  onOpen: (key: string) => void
  onNewNote: () => void
  /** The note is not there (any more), with nothing typed in it that is still to be saved. */
  onGone: () => void
}

/** The worst of what the text and the title have to say comes first. */
const STATUSES: SaveStatus[] = ['conflict', 'offline', 'saving', 'dirty', 'loading', 'saved']

/**
 * A panel showing a note: its header, its text and the notes inside. The panel stays when it
 * shows another note, and everything in it is made anew: what is typed cannot get into the other.
 */
export function NoteView(props: Props) {
  const { panelId, noteKey, selected = false, onNewNote } = props
  const page = { kind: 'note', key: noteKey } as const
  const section = useRef<HTMLElement>(null)
  const { store } = usePageFocus()
  const textSize = useTextSize('note')
  const saved = useQuery(noteQuery(useApi(), 'note', noteKey))
  const { tree } = useNoteTree()
  const title = useNoteTitle(noteKey)
  const draft = isDraft(saved.data)
  // For the command, which can come at any time: what the button does now.
  const latestNewNote = useRef(onNewNote)
  useLayoutEffect(() => {
    latestNewNote.current = onNewNote
  }, [onNewNote])
  const newNote = useCallback(() => {
    latestNewNote.current()
  }, [])
  // The note that the user is asked about: the question goes with it.
  const [moving, setMoving] = useState<string>()
  if (moving !== undefined && moving !== noteKey) setMoving(undefined)
  const move = useCallback(() => {
    setMoving(noteKey)
  }, [noteKey])
  // Not closed with the note: while it is being deleted, the question stays until the outcome.
  const [deleting, setDeleting] = useState<{ key: string; title: string }>()
  const latestLabel = useRef('')
  const remove = useCallback(() => {
    setDeleting({ key: noteKey, title: latestLabel.current })
  }, [noteKey])
  const canGo = !draft && noteKey !== ROOT_NOTE
  const writing = useWritingPage({
    ...page,
    panel: panelId,
    selected,
    // Nothing can be made inside a note that is not made yet itself.
    newNote: draft ? undefined : newNote,
    move: canGo ? move : undefined,
    remove: canGo ? remove : undefined,
  })
  const titleUnsaved = useTitleUnsaved(noteKey)

  // The title that this tab remembers may be out of date by now, as may the tree's: until the note
  // is loaded and nothing newer is known, or it is known to be gone, only one typed here counts.
  const known = useKnownNote(noteKey, saved)
  const outdated = known != null && !draft && isOutdated(known, tree)
  useReadAgain(noteKey, outdated, saved)
  const loaded = titleUnsaved || draft || (known !== undefined && !outdated)
  const inTree = tree?.get(noteKey)?.title
  const treeIsNewer = (tree?.get(noteKey)?.revision ?? 0) > (known?.revision ?? 0)
  // The tree says that there is no such note, and the note itself is still being asked for.
  const unknown = !loaded && known === undefined && tree !== undefined && inTree === undefined
  const shownTitle =
    unknown || (!loaded && treeIsNewer)
      ? (inTree ?? '')
      : title.status === 'loading'
        ? (known?.title ?? inTree ?? '')
        : title.title
  const label = !loaded && shownTitle === '' ? 'Note' : titleOf({ title: shownTitle })
  useLayoutEffect(() => {
    latestLabel.current = label
  }, [label])

  // The focus was in the note shown before: it stays in the panel, but not in what can be typed in.
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    const element = section.current
    if (element === null) return
    element.scrollTop = 0
    const had = hadFocus.current
    hadFocus.current = false
    if (had && !element.contains(document.activeElement) && store.get() === undefined) {
      element.focus({ preventScroll: true })
    }
  }, [noteKey, store])

  return (
    <>
      <section
        ref={section}
        className="page note-page"
        aria-label={label}
        data-writing={writing || undefined}
        data-page-kind="note"
        data-page-key={noteKey}
        data-panel={panelId}
        data-text-size={textSize}
        tabIndex={-1}
        onFocus={(event) => {
          if (event.target.closest(WRITTEN_IN) !== null) store.wroteIn({ ...page, panel: panelId })
        }}
      >
        <NoteContent
          key={noteKey}
          {...props}
          title={{ ...title, title: shownTitle }}
          label={label}
          titleLoaded={loaded}
          draft={draft}
          writing={writing}
          section={section}
          onRemovedWithFocus={() => {
            hadFocus.current = true
          }}
          onMove={move}
          onDelete={remove}
        />
      </section>
      {moving === noteKey && (
        <MoveNoteDialog
          noteKey={noteKey}
          title={label}
          onClose={() => {
            setMoving(undefined)
          }}
        />
      )}
      {deleting !== undefined && (
        <DeleteNoteDialog
          noteKey={deleting.key}
          title={deleting.title}
          onClose={() => {
            setDeleting(undefined)
          }}
        />
      )}
    </>
  )
}

function NoteContent({
  panelId,
  noteKey,
  place,
  notice,
  startsInTitle,
  onOpen,
  onNewNote,
  onGone,
  title,
  label,
  titleLoaded,
  draft,
  writing,
  section,
  onRemovedWithFocus,
  onMove,
  onDelete,
}: Props & {
  title: ReturnType<typeof useNoteTitle>
  label: string
  /** Whether the title can be written in: one that is not loaded would be overwritten unseen. */
  titleLoaded: boolean
  draft: boolean
  writing: boolean
  section: RefObject<HTMLElement | null>
  onRemovedWithFocus: () => void
  onMove: () => void
  onDelete: () => void
}) {
  const page = { kind: 'note', key: noteKey } as const
  const document = useNoteDocument('note', noteKey)
  const focusRequest = useFocusRequest(page, panelId)
  const isForTitle = focusRequest !== undefined && (focusRequest.inTitle ?? false) !== false
  // Where the save status goes, in the header.
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null)

  const gone = useEffectEvent(onGone)
  useLayoutEffect(() => {
    if (document.gone) gone()
  }, [document.gone])
  const removed = useEffectEvent(() => {
    if (section.current?.contains(window.document.activeElement) === true) onRemovedWithFocus()
  })
  // A layout effect: its cleanup runs while the note is still in the document.
  useLayoutEffect(
    () => () => {
      removed()
    },
    [],
  )

  const newNote = (event: MouseEvent) => {
    // The second press of a double click is not for the note that the first one made.
    if (!draft && event.detail <= 1) onNewNote()
  }
  return (
    <>
      <header className="note-header" data-top={place === undefined || undefined}>
        {place}
        {noteKey === ROOT_NOTE ? (
          <h2 className="note-title">{ROOT_TITLE}</h2>
        ) : (
          <TitleField
            title={title.title}
            state={titleLoaded ? 'loaded' : document.isError ? 'failed' : 'loading'}
            autoFocus={startsInTitle}
            focusRequest={isForTitle ? focusRequest : undefined}
            onChange={title.edit}
            onEnter={() => {
              section.current?.querySelector<HTMLElement>('[data-editor] .cm-content')?.focus()
            }}
          />
        )}
        <button
          type="button"
          className="button note-new"
          aria-disabled={draft || undefined}
          onClick={newNote}
        >
          <PlusIcon />
          New note here
        </button>
        <PageTools kind="note" writing={writing} statusSlot={setStatusSlot} />
        {noteKey !== ROOT_NOTE && <NoteMenu disabled={draft} onMove={onMove} onDelete={onDelete} />}
      </header>
      {notice}
      <PageText
        page={page}
        document={document}
        status={STATUSES.find((each) => each === document.status || each === title.status)}
        label={label}
        placeholder="Write something…"
        focusRequest={isForTitle ? undefined : focusRequest}
        writing={writing}
        statusSlot={statusSlot}
        newNote={draft ? undefined : { make: onNewNote }}
      >
        {!draft && <NoteCards noteKey={noteKey} onOpen={onOpen} />}
        {!draft && document.status !== 'loading' && <LinkedFrom kind="note" pageKey={noteKey} />}
      </PageText>
    </>
  )
}

/** What an empty title says. */
const HINTS = { loaded: UNTITLED, loading: 'Loading…', failed: 'Not loaded' }

/** A title to write in. It is one line of text, and wraps: a copy under it gives it its height. */
function TitleField({
  title,
  state,
  autoFocus,
  focusRequest,
  onChange,
  onEnter,
}: {
  title: string
  /** Until it is loaded, it can hold the cursor but not be changed. */
  state: keyof typeof HINTS
  autoFocus: boolean
  focusRequest: EditorFocusRequest | undefined
  onChange: (title: string) => void
  onEnter: () => void
}) {
  const hint = HINTS[state]
  const field = useRef<HTMLTextAreaElement>(null)
  // Where the cursor goes after a title that is not kept as typed, which would move it to the end.
  const cursor = useRef<number>(undefined)
  // The selection, for when a title from elsewhere takes the place of this one.
  const selected = useRef<[start: number, end: number]>(undefined)
  const [focusFirst] = useState(autoFocus)
  useLayoutEffect(() => {
    if (focusFirst) field.current?.focus({ preventScroll: true })
  }, [focusFirst])
  useLayoutEffect(() => {
    if (focusRequest?.pending() !== true) return
    const { inTitle } = focusRequest
    const end = field.current?.value.length ?? 0
    field.current?.focus({ preventScroll: true })
    field.current?.setSelectionRange(
      ...(typeof inTitle === 'object' ? inTitle : ([end, end] as const)),
    )
    focusRequest.done()
  }, [focusRequest])
  useLayoutEffect(() => {
    if (cursor.current === undefined) return
    field.current?.setSelectionRange(cursor.current, cursor.current)
    cursor.current = undefined
  })
  const typed = useRef(title)
  useLayoutEffect(() => {
    if (typed.current === title) return
    typed.current = title
    const element = field.current
    if (element === null || element !== document.activeElement) return
    if (selected.current !== undefined) element.setSelectionRange(...selected.current)
  }, [title])
  return (
    <h2 className="note-title">
      <textarea
        ref={field}
        aria-label="Title"
        // Shortcuts work in it, as in the page's text (commands/useShortcuts.ts).
        data-page-title=""
        onFocus={(event) => {
          rememberTitle(event.target)
        }}
        placeholder={hint}
        // Not `disabled`, which would drop the focus.
        readOnly={state !== 'loaded'}
        aria-busy={state === 'loading'}
        rows={1}
        enterKeyHint="next"
        value={title}
        onChange={(event) => {
          const { value, selectionStart } = event.target
          if (cleanTitle(value) !== value) {
            cursor.current = cleanTitle(value.slice(0, selectionStart)).length
          }
          typed.current = cleanTitle(value)
          onChange(value)
        }}
        onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => {
          selected.current = [selectionStart, selectionEnd]
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposing(event.nativeEvent)) return
          event.preventDefault()
          onEnter()
        }}
      />
      <span className="note-title-copy" aria-hidden="true">
        {title === '' ? hint : title}{' '}
      </span>
    </h2>
  )
}
