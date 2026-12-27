import type { PageRef } from '@agendina/core'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useApi, useLocale, useToday } from '../app/AppProviders.tsx'
import { useSession } from '../auth/session.ts'
import { usualPlace, type Linking } from '../editor/linkMenu.ts'
import type { PageDocument } from '../editor/pageDocument.ts'
import { usePlannerContext } from '../planner/PlannerContext.tsx'
import { linkedNotesOf } from './linkedNotes.ts'

/** What "[[" does on `page`, whose text is `document`. */
export function useLinking({ kind, key }: PageRef, document: PageDocument): Linking {
  const api = useApi()
  const queryClient = useQueryClient()
  const session = useSession()
  const today = useToday()
  const locale = useLocale()
  const { weekRule } = usePlannerContext()
  return useMemo(() => {
    const notes = linkedNotesOf({ api, queryClient, session })
    return {
      ...{ today, weekRule, locale },
      parentKey: usualPlace({ kind, key }),
      make: (note, typed) => notes.make(note, document, typed),
      linked: (page, link) => {
        if (page.kind === 'note') notes.linked(page.key, document, link)
      },
      whenNotMade: (listener) => notes.whenNotMade(document, listener),
    }
  }, [api, queryClient, session, document, today, locale, weekRule, kind, key])
}
