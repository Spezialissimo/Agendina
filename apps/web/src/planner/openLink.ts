import { pageAddress, type LinkTarget, type PageRef } from '@agendina/core'
import { createContext, useContext } from 'react'
import type { OpenLink, PressedLink } from '../editor/openLinks.ts'
import type { OpenPage } from '../notes/useOpenPage.ts'

/** What the planner can do for a link. */
interface Desk {
  openPage: OpenPage
  /** Whether a note is known to be deleted; not while the notes are not known. */
  isGone: (key: string) => boolean
  /** Says so beside the link. */
  sayDeleted: (link: PressedLink) => void
  /** Told that `link` opens note `key`, for when that turns out to be deleted. */
  follow: (key: string, address: string, link: PressedLink) => void
}

/** In a tab that cannot reach this one, and is not told where it was opened from. */
function openTab(address: string): void {
  window.open(address, '_blank', 'noopener,noreferrer')
}

const isGoneNote = ({ kind, key }: PageRef, desk: Desk) => kind === 'note' && desk.isGone(key)

/**
 * Where a link of the text opens: the one place that decides it. A `LinkTarget` comes only from
 * `linkTarget`, which lets no unsafe address through.
 */
export function openLinkOn(
  desk: Desk,
  target: LinkTarget,
  { newTab, link }: Parameters<OpenLink>[1],
): void {
  if (target.type === 'web') openTab(target.url)
  else if (newTab) openTab(pageAddress(target.page))
  else if (isGoneNote(target.page, desk)) desk.sayDeleted(link)
  else {
    const { page } = target
    if (page.kind === 'note') desk.follow(page.key, pageAddress(page), link)
    const panelId = link.element.closest<HTMLElement>('[data-panel]')?.dataset.panel
    desk.openPage(page, panelId === undefined ? undefined : { panelId })
  }
}

/** Opens the links of the pages inside; without it they lead nowhere. */
export const OpenLinkContext = createContext<OpenLink | undefined>(undefined)

export const useOpenLink = () => useContext(OpenLinkContext)
