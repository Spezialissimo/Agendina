import { Email, Password } from '@agendina/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type SubmitEvent } from 'react'
import { useApi } from '../app/AppProviders.tsx'
import { AuthCard, FormError } from './AuthCard.tsx'
import { enterAccount } from './authClient.ts'
import { Field } from './Field.tsx'
import { authErrorMessage } from './messages.ts'

interface Props {
  /** `setup` creates the first (admin) account of a new instance. */
  mode: 'setup' | 'signup'
  onCancel?: () => void
}

export function AccountForm({ mode, onCancel }: Props) {
  const api = useApi()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string; repeat?: string }>({})
  const emailField = useRef<HTMLInputElement>(null)
  const passwordField = useRef<HTMLInputElement>(null)
  const repeatField = useRef<HTMLInputElement>(null)
  const signup = useMutation({
    // As in SignInScreen.
    gcTime: 1000,
    mutationFn: () => api.signup({ email, password }),
    onSuccess: () => enterAccount(queryClient),
  })

  const first = (['email', 'password', 'repeat'] as const).find((f) => errors[f] !== undefined)

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (signup.isPending) return
    const found = {
      ...(Email.safeParse(email).success ? {} : { email: 'Enter a valid email address.' }),
      ...(Password.safeParse(password).success ? {} : { password: 'Use at least 10 characters.' }),
      ...(password === repeat ? {} : { repeat: 'The two passwords are not the same.' }),
    }
    setErrors(found)
    const wrong = (['email', 'password', 'repeat'] as const).find((f) => f in found)
    // Before the error is tied to the field, so that it is read out once, as the alert it is.
    if (wrong === undefined) signup.mutate()
    else
      ({ email: emailField, password: passwordField, repeat: repeatField })[wrong].current?.focus()
  }

  return (
    <AuthCard>
      <h1>{mode === 'setup' ? 'Welcome to Agendina' : 'Create your account'}</h1>
      {mode === 'setup' && <p className="auth-about">Create your account to start writing.</p>}
      <form className="auth-form" onSubmit={submit} noValidate>
        <Field
          ref={emailField}
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          error={errors.email}
          announce={first === 'email'}
          autoComplete="email"
          autoFocus
        />
        <Field
          ref={passwordField}
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          announce={first === 'password'}
          autoComplete="new-password"
        />
        <Field
          ref={repeatField}
          label="Repeat password"
          type="password"
          value={repeat}
          onChange={setRepeat}
          error={errors.repeat}
          announce={first === 'repeat'}
          autoComplete="new-password"
        />
        {signup.isError && <FormError>{authErrorMessage(signup.error)}</FormError>}
        {/* Not `disabled`, which would drop the focus. */}
        <button type="submit" className="button primary" aria-disabled={signup.isPending}>
          Create account
        </button>
        {onCancel !== undefined && (
          <button type="button" className="auth-link" onClick={onCancel}>
            Back to sign in
          </button>
        )}
      </form>
    </AuthCard>
  )
}
