import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Outlet } from 'react-router'
import { useApi } from '../app/AppProviders.tsx'
import { AccountForm } from './AccountForm.tsx'
import { AuthCard } from './AuthCard.tsx'
import { Accounts } from './session.ts'
import { SignedIn } from './SignedIn.tsx'
import { SignInScreen } from './SignInScreen.tsx'

export const AUTH_QUERY = ['auth'] as const

/** After signing in or up: what was read for whoever was signed in before is forgotten. */
export function enterAccount(queryClient: QueryClient) {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== AUTH_QUERY[0] })
  return queryClient.invalidateQueries({ queryKey: AUTH_QUERY })
}

export function useAuthState() {
  const api = useApi()
  return useQuery({ queryKey: AUTH_QUERY, queryFn: () => api.authState() })
}

/** Shows first-run setup or sign-in until there is a session, then the requested page. */
export function AuthGate() {
  const auth = useAuthState()
  const [accounts] = useState(() => new Accounts())
  // Once the session check has answered, a failed refetch keeps the planner: unmounting the editor
  // would lose what was typed while offline, as no draft is kept locally.
  // Before that, what failed is remembered while it is tried again: the card stays, and with it
  // the focus on its button.
  const [failure, setFailure] = useState<Error>()
  // Forgotten once it has answered: signing out asks again, with no answer for a moment.
  if (auth.data !== undefined && failure !== undefined) setFailure(undefined)
  if (auth.isError && auth.data === undefined && failure !== auth.error) setFailure(auth.error)
  const failed = auth.data === undefined && failure !== undefined
  // fetch() rejects with a TypeError when there is no connection; server answers are ApiErrors.
  const offline = failed && failure instanceof TypeError
  const { refetch } = auth

  useEffect(() => {
    if (!offline) return
    const retry = () => {
      void refetch()
    }
    window.addEventListener('online', retry)
    return () => {
      window.removeEventListener('online', retry)
    }
  }, [offline, refetch])

  if (failed) {
    return (
      <AuthCard>
        <p className="auth-brand">Agendina</p>
        {offline ? (
          <div role="status">
            <h1>You are offline</h1>
            <p className="auth-text">
              Agendina needs a connection to open your pages. Everything already saved is safe.
            </p>
          </div>
        ) : (
          <div role="alert">
            <h1>Agendina could not reach its server.</h1>
          </div>
        )}
        {/* Not `disabled`, which would drop the focus. */}
        <button
          type="button"
          className="button primary"
          aria-disabled={auth.isFetching}
          onClick={() => {
            if (!auth.isFetching) void refetch()
          }}
        >
          {auth.isFetching ? 'Trying again…' : 'Try again'}
        </button>
      </AuthCard>
    )
  }
  if (auth.data === undefined) return <p className="splash">Agendina</p>
  if (auth.data.setupRequired) return <AccountForm mode="setup" />
  if (auth.data.user === null) return <SignInScreen signupOpen={auth.data.signupOpen} />
  return (
    <SignedIn userId={auth.data.user.id} accounts={accounts}>
      <Outlet />
    </SignedIn>
  )
}
