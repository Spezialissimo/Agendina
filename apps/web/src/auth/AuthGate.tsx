import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Outlet } from 'react-router'
import { useApi } from '../app/AppProviders.tsx'
import { AccountForm } from './AccountForm.tsx'
import { SignInScreen } from './SignInScreen.tsx'

export const AUTH_QUERY = ['auth'] as const

export function useAuthState() {
  const api = useApi()
  return useQuery({ queryKey: AUTH_QUERY, queryFn: () => api.authState() })
}

/** Shows first-run setup or sign-in until there is a session, then the requested page. */
export function AuthGate() {
  const auth = useAuthState()
  // fetch() rejects with a TypeError when there is no connection; server answers are ApiErrors.
  // Once the session check has answered, a failed refetch keeps the planner: unmounting the editor
  // would lose what was typed while offline, as no draft is kept locally.
  const offline = auth.isError && auth.data === undefined && auth.error instanceof TypeError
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

  if (auth.isPending) return <p className="splash">Agendina</p>
  if (offline) {
    return (
      <main className="auth">
        <p role="status">You're offline. Agendina will open when the connection is back.</p>
        <button type="button" className="button" onClick={() => void refetch()}>
          Try again
        </button>
      </main>
    )
  }
  if (auth.data === undefined) {
    return (
      <main className="auth">
        <p role="alert">Agendina could not reach its server.</p>
        <button type="button" className="button" onClick={() => void auth.refetch()}>
          Try again
        </button>
      </main>
    )
  }
  if (auth.data.setupRequired) return <AccountForm mode="setup" />
  if (auth.data.user === null) return <SignInScreen signupOpen={auth.data.signupOpen} />
  return <Outlet />
}
