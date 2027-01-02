import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { ApiContext, useApi } from '../app/AppProviders.tsx'
import { forgetWrittenIn } from '../editor/focusedEditor.ts'
import { askWhoIsSignedIn, AuthClientContext } from './authClient.ts'
import { Accounts, SessionContext } from './session.ts'

/** What is inside talks to the server for `userId` only, and no longer once signed out. */
export function SignedIn({
  userId,
  accounts,
  children,
}: {
  userId: string
  /** Those signed in to before, to go on with what was left unsaved when a login expired. */
  accounts?: Accounts
  children: ReactNode
}) {
  const api = useApi()
  const authClient = useQueryClient()
  // Of the account it was mounted for: what was written here is that account's.
  const [{ session, api: own, queryClient }] = useState(() =>
    (accounts ?? new Accounts()).enter(userId, api, () => {
      askWhoIsSignedIn(authClient, userId)
    }),
  )
  useEffect(() => {
    // What is left from before the login expired: now, not at its next try.
    void session.saveAll()
    return () => {
      forgetWrittenIn()
      // The planner may have asked for something again, on its way off the screen.
      if (session.hasEnded()) queryClient.clear()
    }
  }, [session, queryClient])
  // For every page with something to save, on screen or left behind.
  useEffect(() => {
    const online = () => void session.saveAll()
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (session.saveOnClosing()) event.preventDefault()
    }
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [session])
  return (
    <ApiContext value={own}>
      <AuthClientContext value={authClient}>
        <QueryClientProvider client={queryClient}>
          <SessionContext value={session}>{children}</SessionContext>
        </QueryClientProvider>
      </AuthClientContext>
    </ApiContext>
  )
}
