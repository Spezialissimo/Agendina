import type { ReactNode } from 'react'
import { useScreen } from '../app/AppProviders.tsx'

/** The one card of the screens before the planner: sign-in, first run, no connection. */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <main className="auth" data-screen={useScreen()}>
      <div className="auth-card">{children}</div>
    </main>
  )
}

/** What went wrong, told by an icon, text and the border of the fields it is about. */
export function FormError({
  id,
  announce = true,
  children,
}: {
  id?: string
  /** Read out when it shows. Off where another error already is. */
  announce?: boolean
  children: ReactNode
}) {
  return (
    <p id={id} className="form-error" role={announce ? 'alert' : undefined}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.2" />
        <path d="M8 4.8v3.7M8 11v.1" />
      </svg>
      <span>{children}</span>
    </p>
  )
}
