import { useEffect, useState, type ReactNode } from 'react'
import { ApiContext, useApi } from '../app/AppProviders.tsx'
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
  // Of the account it was mounted for: what was written here is that account's.
  const [{ session, api: own }] = useState(() => (accounts ?? new Accounts()).enter(userId, api))
  useEffect(() => {
    // What is left from before the login expired: now, not at its next try.
    void session.saveAll()
  }, [session])
  return (
    <ApiContext value={own}>
      <SessionContext value={session}>{children}</SessionContext>
    </ApiContext>
  )
}
