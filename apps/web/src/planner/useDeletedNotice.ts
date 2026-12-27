import { useCallback, useEffect, useRef, useState } from 'react'
import type { PressedLink } from '../editor/openLinks.ts'

/** How long to wait for the page with the link to be back on screen. */
const PAGE_LIMIT_MS = 500

/** A link that was followed to a note: which one of the links to that in its panel. */
interface Followed {
  key: string
  panelId: string | undefined
  address: string
  nth: number
}

const linksTo = ({ panelId, address }: Pick<Followed, 'panelId' | 'address'>) => {
  const panel = [...document.querySelectorAll<HTMLElement>('[data-panel]')].find(
    ({ dataset }) => dataset.panel === panelId,
  )
  const links = [...(panel?.querySelectorAll<HTMLElement>('a.cm-link') ?? [])]
  return { panel, links: links.filter((link) => link.getAttribute('href') === address) }
}

/** The link on screen as it is drawn now: the page it is on may have been away meanwhile. */
function linkAgain(followed: Followed): { drawn: boolean; link?: PressedLink } {
  const { panel, links } = linksTo(followed)
  const element = links[followed.nth]
  if (panel === undefined || element === undefined) return { drawn: false }
  const box = element.getBoundingClientRect()
  const page = panel.getBoundingClientRect()
  const isInView =
    box.top >= Math.max(page.top, 0) && box.bottom <= Math.min(page.bottom, window.innerHeight)
  return isInView ? { drawn: true, link: { element, box } } : { drawn: true }
}

/** What `DeletedNotice` says, and when: also of a note that is found to be deleted once open. */
export function useDeletedNotice() {
  /** The link, if there is one, whose note was found to be deleted. */
  const [deleted, setDeleted] = useState<{ link?: PressedLink }>()
  const followed = useRef<Followed>(undefined)
  const frame = useRef(0)

  const sayDeleted = useCallback((link?: PressedLink) => {
    setDeleted(link === undefined ? {} : { link })
  }, [])
  const forgetDeleted = useCallback(() => {
    setDeleted(undefined)
  }, [])
  /** `link` opens note `key`, which lies at `address`. */
  const follow = useCallback((key: string, address: string, { element }: PressedLink) => {
    cancelAnimationFrame(frame.current)
    const panelId = element.closest<HTMLElement>('[data-panel]')?.dataset.panel
    const nth = linksTo({ panelId, address }).links.findIndex((link) => link === element)
    followed.current = { key, panelId, address, nth: Math.max(nth, 0) }
  }, [])
  /** Note `key` was taken off the screen: says so if a link led to it. */
  const onGone = useCallback(
    (key: string) => {
      const from = followed.current
      if (from?.key !== key) return
      followed.current = undefined
      const until = performance.now() + PAGE_LIMIT_MS
      const look = () => {
        const { drawn, link } = linkAgain(from)
        if (drawn || performance.now() > until) sayDeleted(link)
        else frame.current = requestAnimationFrame(look)
      }
      frame.current = requestAnimationFrame(look)
    },
    [sayDeleted],
  )
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
    },
    [],
  )
  return { deleted, sayDeleted, forgetDeleted, follow, onGone }
}
