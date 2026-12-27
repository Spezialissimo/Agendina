import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { NavigationType } from 'react-router'
import { useOnNavigation } from '../app/AppProviders.tsx'
import type { PressedLink } from '../editor/openLinks.ts'
import { placeList } from '../app/placePopup.ts'

/** Between a link and what is said of it. */
const GAP = 12
/** How far it stays from the window's edges. */
const MARGIN = 8

/**
 * Says that the note a link leads to was deleted: beside the link, or under the top bar where there
 * is none. The region is always there, as only what changes in it is read out.
 */
export function DeletedNotice({
  about,
  onClose,
}: {
  /** A new object each time it is to be said; `link` is missing for an address. */
  about: { link?: PressedLink } | undefined
  onClose: () => void
}) {
  return (
    <div role="status" className="deleted-notice-region">
      {about !== undefined && <Notice link={about.link} onClose={onClose} />}
    </div>
  )
}

function Notice({ link, onClose }: { link: PressedLink | undefined; onClose: () => void }) {
  const notice = useRef<HTMLParagraphElement>(null)
  const close = useEffectEvent(onClose)

  useLayoutEffect(() => {
    const element = notice.current
    if (element === null || link === undefined) return
    const { offsetWidth: width, offsetHeight: height } = element
    const { right, top, bottom } = link.box
    const place =
      right + GAP + width + MARGIN <= window.innerWidth
        ? { left: right + GAP, top: Math.max(MARGIN, (top + bottom - height) / 2) }
        : placeList({
            size: { width, height },
            button: link.box,
            bounds: {
              left: MARGIN,
              top: MARGIN,
              right: window.innerWidth - MARGIN,
              bottom: window.innerHeight - MARGIN,
            },
          })
    element.style.left = `${String(place.left)}px`
    element.style.top = `${String(place.top)}px`
  }, [link])

  const onNavigation = useOnNavigation()
  useEffect(() => {
    const leave = () => {
      close()
    }
    const pressed = (event: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) close()
    }
    // What moves the link away from it closes it too.
    window.addEventListener('pointerdown', leave, true)
    window.addEventListener('keydown', pressed, true)
    window.addEventListener('beforeinput', leave, true)
    window.addEventListener('scroll', leave, true)
    window.addEventListener('resize', leave)
    const stop = onNavigation(({ historyAction }) => {
      if (historyAction !== NavigationType.Replace) close()
    })
    return () => {
      window.removeEventListener('pointerdown', leave, true)
      window.removeEventListener('keydown', pressed, true)
      window.removeEventListener('beforeinput', leave, true)
      window.removeEventListener('scroll', leave, true)
      window.removeEventListener('resize', leave)
      stop()
    }
  }, [onNavigation])

  return (
    <p ref={notice} className="popup deleted-notice" data-beside={link !== undefined || undefined}>
      This note was deleted.
    </p>
  )
}
