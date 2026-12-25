interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Accessible name; what the switch turns on is also written beside it. */
  label: string
  disabled?: boolean
}

/** Turns one thing on or off, at once. */
export function Switch({ checked, onChange, label, disabled = false }: Props) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        onChange(!checked)
      }}
    />
  )
}
