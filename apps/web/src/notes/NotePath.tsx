import type { TreeNote } from '@agendina/core'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { MoreIcon } from '../app/icons.tsx'
import { MenuButton } from '../app/MenuButton.tsx'
import { titleOf } from './titleOf.ts'

/**
 * Where a note is: the levels above it, each a button. Where they do not fit, the first and the
 * last stay, and a button lists the ones between.
 */
export function NotePath({
  levels,
  onOpen,
}: {
  levels: readonly TreeNote[]
  onOpen: (key: string) => void
}) {
  const nav = useRef<HTMLElement>(null)
  const whole = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(true)
  useLayoutEffect(() => {
    const [room, needed] = [nav.current, whole.current]
    if (room === null || needed === null) return
    const measure = () => {
      setFits(needed.offsetWidth <= room.clientWidth)
    }
    measure()
    // jsdom has no layout to observe.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(room)
    observer.observe(needed)
    return () => {
      observer.disconnect()
    }
  }, [])

  const hidden = fits ? [] : levels.slice(1, -1)
  const shown = hidden.length === 0 ? levels : [levels[0], levels.at(-1)]
  return (
    <nav ref={nav} className="note-path" aria-label="Where this note is">
      <ol>
        {shown.map(
          (level, i) =>
            level !== undefined && (
              <Fragment key={level.key}>
                {i > 0 && <li aria-hidden="true">›</li>}
                {i > 0 && hidden.length > 0 && (
                  <>
                    <li>
                      <MenuButton
                        name="Show the hidden levels"
                        menuName="Hidden levels"
                        items={hidden.map((each) => ({
                          key: each.key,
                          label: titleOf(each),
                          onChoose: () => {
                            onOpen(each.key)
                          },
                        }))}
                      >
                        <MoreIcon />
                      </MenuButton>
                    </li>
                    <li aria-hidden="true">›</li>
                  </>
                )}
                <li className="note-path-level">
                  <button
                    type="button"
                    onClick={() => {
                      onOpen(level.key)
                    }}
                  >
                    <span>{titleOf(level)}</span>
                  </button>
                </li>
              </Fragment>
            ),
        )}
      </ol>
      {/* All levels in one line, unseen, to tell whether they fit. */}
      <span className="note-path-measure" aria-hidden="true">
        <span ref={whole}>
          {levels.map((level, i) => (
            <Fragment key={level.key}>
              {i > 0 && <span>›</span>}
              <span className="note-path-measured">{titleOf(level)}</span>
            </Fragment>
          ))}
        </span>
      </span>
    </nav>
  )
}
