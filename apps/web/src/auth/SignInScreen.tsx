import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type SubmitEvent } from 'react'
import { ApiError } from '../api/client.ts'
import { useApi } from '../app/AppProviders.tsx'
import { AccountForm } from './AccountForm.tsx'
import { AuthCard, FormError } from './AuthCard.tsx'
import { enterAccount } from './authClient.ts'
import { Field } from './Field.tsx'
import { authErrorMessage } from './messages.ts'

/**
 * Whether the server turned down what was typed. Also what it does not even check (no address, a
 * password too short): it must not read differently, nor say which field was wrong.
 */
const turnedDown = (error: unknown) =>
  error instanceof ApiError &&
  (error.code === 'invalid_credentials' || error.code === 'invalid_request')

// fetch() rejects with a TypeError when there is no connection.
const failureMessage = (error: unknown) =>
  error instanceof TypeError
    ? 'Could not sign in. Check your connection and try again.'
    : authErrorMessage(error)

export function SignInScreen({ signupOpen }: { signupOpen: boolean }) {
  const api = useApi()
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const passwordField = useRef<HTMLInputElement>(null)
  const login = useMutation({
    // The password goes soon after. Not 0: without its form, a request still under way would be
    // looked at again and again without a pause.
    gcTime: 1000,
    mutationFn: (typed: { email: string; password: string }) => api.login(typed),
    onSuccess: () => enterAccount(queryClient),
    onError: (error, sent) => {
      if (!turnedDown(error)) return
      // Unless another has been typed while the answer was awaited.
      setPassword((typed) => (typed === sent.password ? '' : typed))
      passwordField.current?.focus()
    },
  })

  if (creating) {
    return (
      <AccountForm
        mode="signup"
        onCancel={() => {
          setCreating(false)
        }}
      />
    )
  }

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!login.isPending) login.mutate({ email, password })
  }
  const rejected = login.isError && turnedDown(login.error)
  const shared = rejected ? 'form-error' : undefined

  return (
    <AuthCard>
      <h1>Agendina</h1>
      <form className="auth-form" onSubmit={submit} noValidate>
        <Field
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          sharedError={shared}
          autoComplete="email"
          autoFocus
        />
        <Field
          ref={passwordField}
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          sharedError={shared}
          autoComplete="current-password"
        />
        {login.isError && (
          <FormError id="form-error">
            {rejected ? 'Wrong email or password. Try again.' : failureMessage(login.error)}
          </FormError>
        )}
        {/* Not `disabled`, which would drop the focus. */}
        <button type="submit" className="button primary" aria-disabled={login.isPending}>
          Sign in
        </button>
        {signupOpen && (
          <button
            type="button"
            className="auth-link"
            onClick={() => {
              setCreating(true)
            }}
          >
            Create an account
          </button>
        )}
      </form>
    </AuthCard>
  )
}
