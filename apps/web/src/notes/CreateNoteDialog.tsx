import { useState } from 'react'
import { NoteDialog } from './NoteDialog.tsx'
import { titleOf } from './titleOf.ts'
import { TreePicker } from './TreePicker.tsx'
import { useNoteTree } from './useNoteTree.ts'

const ALL_ALLOWED = () => undefined

/** Asks which note the new note `title` goes in; at first the one it would go in unasked. */
export function CreateNoteDialog({
  title,
  usualPlace,
  onCreate,
  onClose,
  giveBack,
}: {
  title: string
  usualPlace: string
  onCreate: (parentKey: string) => void
  onClose: () => void
  /** Gives the focus back as it closes. */
  giveBack: () => void
}) {
  const { tree } = useNoteTree()
  const [selected, setSelected] = useState(usualPlace)
  // The notes may change elsewhere while this is open.
  const place = tree?.get(selected)
  return (
    <NoteDialog
      title={`Where should “${title}” go?`}
      hint="Choose the note to put it in."
      error={undefined}
      confirm={place === undefined ? 'Create' : `Create in ${titleOf(place)}`}
      ready={place !== undefined}
      busy={false}
      onConfirm={() => {
        if (place !== undefined) onCreate(place.key)
      }}
      onClose={onClose}
      giveBack={giveBack}
    >
      {tree !== undefined && (
        <TreePicker
          tree={tree}
          selected={place?.key}
          startAt={usualPlace}
          onSelect={setSelected}
          refused={ALL_ALLOWED}
        />
      )}
    </NoteDialog>
  )
}
