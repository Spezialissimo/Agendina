import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { useAppApi } from '../app/AppProviders.tsx'

export const AUTH_QUERY = ['auth'] as const

/** After signing in or up. What an account reads is kept with its session (`Accounts`). */
export function enterAccount(authClient: QueryClient) {
  return authClient.invalidateQueries({ queryKey: AUTH_QUERY })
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
