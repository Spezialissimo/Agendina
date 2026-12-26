import { useState, type ReactNode } from 'react'
import { ApiContext, useApi } from '../app/AppProviders.tsx'
import { Session, SessionContext } from './session.ts'

/** What is inside talks to the server for `userId` only, and no longer once signed out. */
export function SignedIn({ userId, children }: { userId: string; children: ReactNode }) {
  const api = useApi()
  // Of the account it was mounted for: what was written here is that account's.
  const [{ session, own }] = useState(() => {
    const session = new Session()
    return { session, own: api.forAccount(userId, () => session.open) }
  })
  return (
    <ApiContext value={own}>
      <SessionContext value={session}>{children}</SessionContext>
    </ApiContext>
  )
}
