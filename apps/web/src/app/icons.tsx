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

/** Three dots in a row: what does not show here. */
export function MoreIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M3 8h.01M8 8h.01M13 8h.01" strokeWidth="2.8" />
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

export function ArrowLeftIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M13 8H3m4-4L3 8l4 4" />
    </Icon>
  )
}

export function CheckIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="m3 8.5 3.2 3.2L13 5" />
    </Icon>
  )
}

export function PlusIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M8 3v10M3 8h10" />
    </Icon>
  )
}

/** A sheet with writing on it. */
export function NoteIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M4 2.5h8v11H4zM6 6h4M6 8.5h4" />
    </Icon>
  )
}

/** A leaf of a calendar: a day or a week. */
export function DateIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M3 3.5h10v10H3zM3 6.8h10M5.5 2v3M10.5 2v3" />
    </Icon>
  )
}

/** A pin: a note that stays where it is. */
export function PinIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="M6 2.5h4M6.7 2.5v4L4.5 9.3h7L9.3 6.5v-4M8 9.3v4.2" />
    </Icon>
  )
}

/** Six dots: something to take hold of. */
export function GripIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path
        d="M5.5 3.5h.01M5.5 8h.01M5.5 12.5h.01M10.5 3.5h.01M10.5 8h.01M10.5 12.5h.01"
        strokeWidth="2.6"
      />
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

/** What marks a field that opens a list: `--chevron` in styles.css, as an element. */
export function ListIcon() {
  return (
    <Icon viewBox="0 0 16 16">
      <path d="m3 6 5 5 5-5" />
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
