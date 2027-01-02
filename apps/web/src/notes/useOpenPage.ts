import type { PageRef } from '@agendina/core'
import { createContext, useContext } from 'react'

/**
 * Shows a page: a day or a week as the week strip does, a note where the layout has room for it
 * (`whereNoteOpens`), `from` a panel. With `replace`, Back does not return to what is open now;
 * with `inTitle`, the cursor goes in the title of the note, also by touch.
 */
export type OpenPage = (
  page: PageRef,
  from?: { panelId: string },
  options?: { replace?: boolean; inTitle?: boolean },
) => void

export const OpenPageContext = createContext<OpenPage | undefined>(undefined)

export function useOpenPage(): OpenPage {
  const openPage = useContext(OpenPageContext)
  if (openPage === undefined) throw new Error('Missing <OpenPageContext>')
  return openPage
}
