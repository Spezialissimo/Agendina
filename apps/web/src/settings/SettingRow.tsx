import type { ReactNode } from 'react'

interface Props {
  title: string
  hint?: string
  /** The control, which carries its own accessible name. */
  children: ReactNode
}

/** One setting: what it is and what it does, with its control beside it (below it on the phone). */
export function SettingRow({ title, hint, children }: Props) {
  return (
    <div className="setting-row">
      <div className="setting-title">{title}</div>
      {hint !== undefined && <p className="setting-hint">{hint}</p>}
      <div className="setting-control">{children}</div>
    </div>
  )
}
