import type { AuthState } from '@agendina/contract'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { useAppApi } from '../app/AppProviders.tsx'

export const AUTH_QUERY = ['auth'] as const

/** After signing in or up. What an account reads is kept with its session (`Accounts`). */
export function enterAccount(authClient: QueryClient) {
  return authClient.invalidateQueries({ queryKey: AUTH_QUERY })
}

/**
 * Asks again who is signed in, as the server refused `userId`. One question at a time, and none
 * once it is known to be another one, or nobody: what is unsaved goes on being tried.
 */
export function askWhoIsSignedIn(authClient: QueryClient, userId: string): void {
  if (authClient.getQueryData<AuthState>(AUTH_QUERY)?.user?.id !== userId) return
  void authClient.refetchQueries({ queryKey: AUTH_QUERY }, { cancelRefetch: false })
}

/** The cache with who is signed in, where the one around holds what that account reads. */
export const AuthClientContext = createContext<QueryClient | undefined>(undefined)

export function useAuthClient(): QueryClient {
  const around = useQueryClient()
  return useContext(AuthClientContext) ?? around
}

export function useAuthState() {
  const api = useAppApi()
  return useQuery({ queryKey: AUTH_QUERY, queryFn: () => api.authState() }, useAuthClient())
}
