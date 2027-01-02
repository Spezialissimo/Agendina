import { ROOT_TITLE } from '@agendina/core'
import { useQueryClient } from '@tanstack/react-query'
import { useContext, useMemo } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { useSession } from '../auth/session.ts'
import type { PageDocument } from '../editor/pageDocument.ts'
import type { NewNoteHere } from '../editor/slashMenu.ts'
import { linkedNotesOf } from './linkedNotes.ts'
import { OpenPageContext } from './useOpenPage.ts'

/**
 * "New note here" on a day or a week, whose text is `document`. Those hold no notes: it goes in the
 * top one, and opens where a link in panel `panelId` would open it. Outside the planner it is not there.
 */
export function useNewNoteFrom(panelId: string, document: PageDocument): NewNoteHere | undefined {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const openPage = useContext(OpenPageContext)
  return useMemo(() => {
    if (openPage === undefined) return undefined
    return {
      where: `in ${ROOT_TITLE}`,
      make: () => {
        const key = linkedNotesOf({ api, queryClient, session }).makeUntitled(document)
        openPage({ kind: 'note', key }, { panelId }, { inTitle: true })
      },
    }
  }, [api, queryClient, session, openPage, panelId, document])
}
