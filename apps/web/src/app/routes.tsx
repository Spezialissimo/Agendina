import { linkTarget } from '@agendina/core'
import { Navigate, useLocation, type RouteObject } from 'react-router'
import { AuthGate } from '../auth/AuthGate.tsx'
import { PlannerPage } from '../planner/PlannerPage.tsx'
import { useToday } from './AppProviders.tsx'

function GoToToday() {
  return <Navigate to={`/day/${useToday()}`} replace />
}

/**
 * The address of a note or a week, which the planner opens (`AskedPage`): a note today, a week on the
 * day it names. It is as unsafe as one in the text, and an unknown one leads to today.
 */
function GoToPage() {
  const today = useToday()
  const asked = useLocation().pathname.replace(/\/$/, '')
  const target = linkTarget(asked)
  if (target?.type !== 'page') return <GoToToday />
  const { kind, key } = target.page
  return <Navigate to={`/day/${kind === 'week' ? key : today}`} replace state={{ asked }} />
}

/** Every route is behind the auth gate, which shows setup or sign-in at the requested URL. */
export const routes: RouteObject[] = [
  {
    element: <AuthGate />,
    children: [
      { index: true, element: <GoToToday /> },
      // One route for the day and what is below it, so that the planner stays mounted.
      { path: 'day/:day/*', element: <PlannerPage /> },
      { path: 'note/:key', element: <GoToPage /> },
      { path: 'week/:day', element: <GoToPage /> },
      { path: '*', element: <GoToToday /> },
    ],
  },
]
