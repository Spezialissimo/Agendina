import type { Ref } from 'react'
import { FormError } from './AuthCard.tsx'

interface Props {
  label: string
  type: 'email' | 'password'
  value: string
  onChange: (value: string) => void
  /** The field's own error, shown under it. */
  error?: string | undefined
  /** Whether that error is the one read out. */
  announce?: boolean
  /** The id of an error about several fields, shown elsewhere. */
  sharedError?: string | undefined
  autoComplete: string
  autoFocus?: boolean
  ref?: Ref<HTMLInputElement>
}

export function Field({
  label,
  type,
  value,
  onChange,
  error,
  announce,
  sharedError,
  autoComplete,
  autoFocus,
  ref,
}: Props) {
  const id = `field-${label.toLowerCase().replaceAll(' ', '-')}`
  const describedBy = error === undefined ? sharedError : `${id}-error`
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        ref={ref}
        className="field-control"
        id={id}
        type={type}
        value={value}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        aria-invalid={describedBy !== undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      {error !== undefined && (
        <FormError id={`${id}-error`} announce={announce ?? true}>
          {error}
        </FormError>
      )}
    </div>
  )
}
