import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { ListIcon } from '../app/icons.tsx'
import { placeList } from '../app/placePopup.ts'
import { TreePicker } from '../notes/TreePicker.tsx'
import { usePinnedNote } from '../notes/usePinnedNote.ts'
import { useNoteTree } from '../notes/useNoteTree.ts'
import { usePressElsewhere } from './usePressElsewhere.ts'

const WIDTH = 330
/** How far the tree stays from the window's edges. */
const MARGIN = 8

/**
 * Where the tree goes, from its button: on the side with more room, which it may fill. It stays
 * there while its parts open and close, so that nothing moves away from under the pointer.
 */
function placeAt(button: DOMRect): CSSProperties {
  const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN)
  const { left, top, height } = placeList({
    size: { width, height: window.innerHeight },
    button,
    bounds: {
      left: MARGIN,
      top: MARGIN,
      right: window.innerWidth - MARGIN,
      bottom: window.innerHeight - MARGIN,
    },
  })
  const isAbove = top + height <= button.top
  return {
    width,
    maxHeight: height,
    left: left - button.left,
    ...(isAbove ? { bottom: button.bottom - top - height } : { top: top - button.top }),
  }
}

interface Props {
  noteKey: string
  /** Whether another panel has the note pinned: it cannot be chosen. */
  isPinnedElsewhere: (key: string) => boolean
  onChoose: (key: string) => void
}

/** Which note is pinned: a button that says it, and opens the tree to choose another. */
export function ChoosePinned({ noteKey, isPinnedElsewhere, onChoose }: Props) {
  const { title } = usePinnedNote(noteKey)
  /** Where the tree is, while it is open. */
  const [place, setPlace] = useState<CSSProperties>()
  const isOpen = place !== undefined
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  const open = () => {
    if (button.current !== null) setPlace(placeAt(button.current.getBoundingClientRect()))
  }
  const leave = () => {
    setPlace(undefined)
  }
  /** Closes the tree with the focus back on its button. */
  const close = () => {
    button.current?.focus()
    leave()
  }
  usePressElsewhere(root, isOpen, leave)
  const placeAgain = useEffectEvent(open)
  useEffect(() => {
    if (!isOpen) return
    const onResize = () => {
      placeAgain()
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [isOpen])

  return (
    <div
      ref={root}
      className="page-shows"
      data-control
      onBlur={({ relatedTarget }) => {
        // Without one, the window lost the focus, or the row that had it is gone.
        if (relatedTarget !== null && root.current?.contains(relatedTarget) !== true) leave()
      }}
    >
      <button
        ref={button}
        type="button"
        className="button page-shows-button"
        data-focus="pinned"
        aria-label={title === undefined ? undefined : `Pinned note: ${title}. Choose another`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onMouseDown={(event) => {
          // It would take the focus from the tree, and the click give it back.
          if (isOpen) event.preventDefault()
        }}
        onClick={isOpen ? close : open}
      >
        <span>{title ?? 'Choose a note'}</span>
        <ListIcon />
      </button>
      {isOpen && (
        <NoteTreeDialog
          place={place}
          noteKey={noteKey}
          isPinnedElsewhere={isPinnedElsewhere}
          onChoose={(key) => {
            close()
            if (key !== noteKey) onChoose(key)
          }}
          onClose={close}
        />
      )}
    </div>
  )
}

function NoteTreeDialog({
  place,
  noteKey,
  isPinnedElsewhere,
  onChoose,
  onClose,
}: Props & { place: CSSProperties; onClose: () => void }) {
  const { tree, isError } = useNoteTree()
  const dialog = useRef<HTMLDivElement>(null)
  const isLoaded = tree !== undefined
  useLayoutEffect(() => {
    const row = dialog.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
    ;(row ?? dialog.current)?.focus({ preventScroll: true })
  }, [isLoaded])

  return (
    <div
      ref={dialog}
      className="popup choose-pinned"
      role="dialog"
      aria-label="Choose the pinned note"
      tabIndex={-1}
      style={place}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // The editor's own Escape waits for a key nobody took.
        event.preventDefault()
        onClose()
      }}
    >
      {tree === undefined ? (
        <p role={isError ? 'alert' : 'status'}>
          {isError ? 'The notes could not be loaded.' : 'Loading…'}
        </p>
      ) : (
        <TreePicker
          tree={tree}
          selected={noteKey}
          onSelect={onChoose}
          refused={(key) => (isPinnedElsewhere(key) ? 'Pinned already' : undefined)}
        />
      )}
    </div>
  )
}
