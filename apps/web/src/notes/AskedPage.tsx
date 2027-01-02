import { linkTarget } from '@agendina/core'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { z } from 'zod'
import { useCurrentPath, useCurrentState } from '../app/AppProviders.tsx'
import { useNoteTree } from './useNoteTree.ts'
import { useOpenPage } from './useOpenPage.ts'

/** What an address of a page that is not a day leaves in the history entry of the day it goes to. */
const Asked = z.object({ asked: z.string() })

/** Opens the page whose address was typed, shared or opened in a tab, once the planner shows. */
export function AskedPage({
  isGone,
  sayDeleted,
}: {
  isGone: (key: string) => boolean
  sayDeleted: () => void
}) {
  const openPage = useOpenPage()
  const { tree, isError } = useNoteTree()
  const navigate = useNavigate()
  const location = useLocation()
  const currentPath = useCurrentPath()
  const currentState = useCurrentState()
  const settled = tree !== undefined || isError
  useEffect(() => {
    // Not from the render: it is opened once.
    const state = Asked.safeParse(currentState()).data
    if (state === undefined) return
    const target = linkTarget(state.asked)
    const page = target?.type === 'page' ? target.page : undefined
    if (page?.kind === 'note' && !settled) return
    void navigate(currentPath(), {
      replace: true,
      state: { ...(currentState() as object), asked: undefined },
    })
    if (page === undefined) return
    if (page.kind === 'note' && isGone(page.key)) sayDeleted()
    else openPage(page, undefined, { replace: true })
  }, [location, settled, isGone, sayDeleted, openPage, navigate, currentPath, currentState])
  return null
}
