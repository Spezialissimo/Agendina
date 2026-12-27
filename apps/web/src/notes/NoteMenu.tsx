import { MoreIcon } from '../app/icons.tsx'
import { MenuButton } from '../app/MenuButton.tsx'

const NAME = 'More for this note'

/** What else can be done with a note, behind a "…". */
export function NoteMenu({
  disabled,
  onMove,
  onDelete,
}: {
  disabled: boolean
  onMove: () => void
  onDelete: () => void
}) {
  return (
    <MenuButton
      name={NAME}
      menuName={NAME}
      className="note-more"
      menuClassName="note-menu"
      align="right"
      disabled={disabled}
      items={[
        { key: 'move', label: 'Move to…', onChoose: onMove },
        { key: 'delete', label: 'Delete…', danger: true, onChoose: onDelete },
      ]}
    >
      <MoreIcon />
    </MenuButton>
  )
}
