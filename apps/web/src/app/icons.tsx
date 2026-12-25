import type { ReactNode } from 'react'

/** Stroke icons in the text colour; the button around them carries the name. */
function Icon({ viewBox = '0 0 24 24', children }: { viewBox?: string; children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function CalendarIcon() {
  return (
    <Icon>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </Icon>
  )
}

/** Three dots: more to do, on the phone. */
export function CommandIcon() {
  return (
    <Icon viewBox="0 0 18 18">
      <path d="M3.5 9h.01M9 9h.01M14.5 9h.01" strokeWidth="3" />
    </Icon>
  )
}

/** Sliders, as drawn in docs/design. */
export function SettingsIcon() {
  return (
    <Icon viewBox="0 0 18 18">
      <path d="M2 5.5h7M13 5.5h3M2 12.5h3M9 12.5h7" />
      <circle cx="11" cy="5.5" r="2" />
      <circle cx="7" cy="12.5" r="2" />
    </Icon>
  )
}

export function SignOutIcon() {
  return (
    <Icon>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </Icon>
  )
}

export function ChevronLeftIcon() {
  return (
    <Icon>
      <path d="m15 18-6-6 6-6" />
    </Icon>
  )
}

export function ChevronRightIcon() {
  return (
    <Icon>
      <path d="m9 18 6-6-6-6" />
    </Icon>
  )
}

export function ChevronUpIcon() {
  return (
    <Icon>
      <path d="m6 15 6-6 6 6" />
    </Icon>
  )
}

export function ChevronDownIcon() {
  return (
    <Icon>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  )
}
