import type { AuthState } from '@agendina/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useApi } from '../app/AppProviders.tsx'
import { Switch } from '../app/Switch.tsx'
import { AUTH_QUERY, useAuthState } from '../auth/AuthGate.tsx'
import { SettingRow } from './SettingRow.tsx'

const OPEN_SIGNUP = 'Anyone can create an account'

/** For the admin: whether anyone can create an account on this instance. */
export function ServerSettings() {
  const api = useApi()
  const queryClient = useQueryClient()
  const auth = useAuthState()
  const save = useMutation({
    mutationFn: (signupOpen: boolean) => api.setInstanceSettings({ signupOpen }),
    onSuccess: ({ signupOpen }) => {
      queryClient.setQueryData<AuthState>(AUTH_QUERY, (state) =>
        state === undefined ? state : { ...state, signupOpen },
      )
    },
  })
  if (auth.data?.user?.role !== 'admin') return null
  return (
    <>
      <div className="setting-rows">
        <SettingRow title={OPEN_SIGNUP} hint="When off, nobody new can join.">
          <Switch
            label={OPEN_SIGNUP}
            checked={auth.data.signupOpen}
            onChange={(open) => {
              // Not disabled meanwhile: that would drop the focus of who used the keyboard.
              if (!save.isPending) save.mutate(open)
            }}
          />
        </SettingRow>
      </div>
      {save.isError && <p role="alert">The change could not be saved. Try again.</p>}
    </>
  )
}
