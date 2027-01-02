import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createContext, useContext, useState, type ReactNode } from 'react'
import type { NavigationType } from 'react-router'
import type { Platform, Screen } from '@agendina/core'
import { Api } from '../api/client.ts'
import { UI_LOCALE } from '../locale.ts'
import { dayKeyFromDate } from '../time.ts'
import { screenOf } from './screen.ts'

interface Environment {
  api: Api
  /** The clock; injectable so tests control "today". */
  now: () => Date
  locale: string
  /** Decides whether `Mod` means Cmd or Ctrl. */
  platform: Platform
  /** Phone or desktop, by the device's screen rather than the window. */
  screen: Screen
  /**
   * The router's current path, read at call time. React renders a navigation slightly later, so
   * handlers that run right after one (e.g. a shortcut pressed just after clicking a day) must
   * read this instead of rendered props.
   */
  currentPath: () => string
  /** The state of the router's current history entry, also read at call time. */
  currentState: () => unknown
  /** Calls `listener` after each change of the router's state, before React renders it. */
  onNavigation: (listener: (change: { historyAction: NavigationType }) => void) => () => void
}

const EnvironmentContext = createContext<Environment | undefined>(undefined)
/** Another API client than the environment's, for a part of the app. */
export const ApiContext = createContext<Api | undefined>(undefined)

export const newQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  })

export function AppProviders({
  api = new Api(),
  now = () => new Date(),
  locale = UI_LOCALE,
  platform = detectPlatform(),
  screen = screenOf(window.screen),
  currentPath = () => window.location.pathname,
  currentState = () => undefined,
  onNavigation = () => () => undefined,
  children,
}: Partial<Environment> & { children: ReactNode }) {
  const [queryClient] = useState(newQueryClient)
  const [environment] = useState<Environment>(() => ({
    api,
    now,
    locale,
    platform,
    screen,
    currentPath,
    currentState,
    onNavigation,
  }))
  return (
    <EnvironmentContext value={environment}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </EnvironmentContext>
  )
}

function useEnvironment(): Environment {
  const environment = useContext(EnvironmentContext)
  if (environment === undefined) throw new Error('Missing <AppProviders>')
  return environment
}

/** For what belongs to no account, such as who is signed in. */
export const useAppApi = () => useEnvironment().api

/** The signed-in account's, inside `SignedIn`. */
export function useApi(): Api {
  const { api } = useEnvironment()
  return useContext(ApiContext) ?? api
}
export const useLocale = () => useEnvironment().locale
export const useToday = () => dayKeyFromDate(useEnvironment().now())
export const usePlatform = () => useEnvironment().platform
export const useScreen = () => useEnvironment().screen
export const useCurrentPath = () => useEnvironment().currentPath
export const useCurrentState = () => useEnvironment().currentState
export const useOnNavigation = () => useEnvironment().onNavigation

function detectPlatform(): Platform {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent) ? 'mac' : 'other'
}
