import { PinIcon } from '../app/icons.tsx'

/** Says that a note is a pinned one, where others say where they are. */
export function PinnedMark() {
  return (
    <p className="pinned-mark">
      <PinIcon />
      Pinned
    </p>
  )
}
