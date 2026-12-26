import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'

describe('signing in', () => {
  let server: TestServer

  beforeEach(async () => {
    server = await startTestServer()
  })

  afterEach(async () => {
    await server.close()
  })

  describe('on a new instance', () => {
    it('asks to create the admin account, then opens today’s page', async () => {
      const { user, router } = renderApp(server, '/')

      expect(
        await screen.findByRole('heading', { name: 'Welcome to Agendina' }),
      ).toBeInTheDocument()
      expect(screen.getByText('Create your account to start writing.')).toBeInTheDocument()
      expect(screen.getByLabelText('Email')).toHaveFocus()
      await user.type(screen.getByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      await user.type(screen.getByLabelText('Repeat password'), PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Create account' }))

      expect(
        await screen.findByRole('region', { name: 'Monday, October 26, 2026' }),
      ).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      const admins = await server.db.selectFrom('users').select('role').execute()
      expect(admins).toEqual([{ role: 'admin' }])
    })

    it('checks the password before sending anything', async () => {
      const { user } = renderApp(server, '/')
      await screen.findByRole('heading', { name: 'Welcome to Agendina' })

      await user.type(screen.getByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), 'short')
      await user.type(screen.getByLabelText('Repeat password'), 'shorter')
      await user.click(screen.getByRole('button', { name: 'Create account' }))

      expect(screen.getByText('Use at least 10 characters.')).toBeInTheDocument()
      expect(screen.getByText('The two passwords are not the same.')).toBeInTheDocument()
      // Announced once: the other errors are read with their fields.
      expect(screen.getByRole('alert')).toHaveTextContent('Use at least 10 characters.')
      expect(screen.getByLabelText('Password')).toHaveFocus()
      expect(await server.db.selectFrom('users').select('id').execute()).toEqual([])
    })

    it('says the passwords are not the same', async () => {
      const { user } = renderApp(server, '/')
      await screen.findByRole('heading', { name: 'Welcome to Agendina' })

      await user.type(screen.getByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      await user.type(screen.getByLabelText('Repeat password'), 'something else')
      await user.click(screen.getByRole('button', { name: 'Create account' }))

      const repeat = screen.getByLabelText('Repeat password')
      expect(screen.getByRole('alert')).toHaveTextContent('The two passwords are not the same.')
      expect(repeat).toHaveFocus()
      expect(repeat).toHaveAttribute('aria-invalid', 'true')
      expect(repeat).toHaveAccessibleDescription('The two passwords are not the same.')
      expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'false')
    })
  })

  describe('with an existing account', () => {
    beforeEach(async () => {
      await server.signup('me@example.com')
      await server.fetch('/api/auth/logout', { method: 'POST' })
    })

    it('signs in and opens the requested page', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-20')

      await user.type(await screen.findByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Sign in' }))

      expect(
        await screen.findByRole('region', { name: 'Tuesday, October 20, 2026' }),
      ).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-20')
    })

    it.each([
      ['a wrong password', 'me@example.com', 'not the password'],
      ['an unknown email', 'who@example.com', PASSWORD],
      ['a password no account could have', 'me@example.com', 'short'],
      ['an address that is not one', 'me', PASSWORD],
    ])(
      'explains a failed sign-in without saying which field was wrong: %s',
      async (_what, email, password) => {
        const { user } = renderApp(server, '/')

        await user.type(await screen.findByLabelText('Email'), email)
        await user.type(screen.getByLabelText('Password'), password)
        await user.click(screen.getByRole('button', { name: 'Sign in' }))

        const alert = await screen.findByRole('alert')
        expect(alert).toHaveTextContent('Wrong email or password. Try again.')
        expect(screen.getAllByRole('alert')).toHaveLength(1)
        for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
          expect(field).toHaveAttribute('aria-invalid', 'true')
          expect(field).toHaveAccessibleDescription('Wrong email or password. Try again.')
        }
        expect(screen.getByLabelText('Email')).toHaveValue(email)
        expect(screen.getByLabelText('Password')).toHaveValue('')
        expect(screen.getByLabelText('Password')).toHaveFocus()
      },
    )

    it('keeps the password, and blames no field, when the server cannot be reached', async () => {
      const { user } = renderApp(server, '/')
      await user.type(await screen.findByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      server.setOffline(true)

      await user.click(screen.getByRole('button', { name: 'Sign in' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not sign in. Check your connection and try again.',
      )
      expect(screen.getByLabelText('Password')).toHaveValue(PASSWORD)
      expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'false')
      expect(screen.getByRole('button', { name: 'Sign in' })).toHaveFocus()
    })

    it('keeps a password typed while the answer to another was awaited', async () => {
      const real = server.fetch
      let answer: () => void = () => undefined
      const answered = new Promise<void>((resolve) => {
        answer = resolve
      })
      server.fetch = async (input, init) => {
        if (input === '/api/auth/login') await answered
        return real(input, init)
      }
      const { user } = renderApp(server, '/')
      await user.type(await screen.findByLabelText('Email'), 'me@example.com')
      await user.type(screen.getByLabelText('Password'), 'not the password{Enter}')
      await user.clear(screen.getByLabelText('Password'))
      await user.type(screen.getByLabelText('Password'), PASSWORD)

      answer()

      expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.')
      expect(screen.getByLabelText('Password')).toHaveValue(PASSWORD)
    })

    it('offers no signup while it is closed', async () => {
      renderApp(server, '/')

      await screen.findByRole('button', { name: 'Sign in' })
      expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument()
    })

    it('lets new people sign up once the admin opened signup', async () => {
      await server.fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'me@example.com', password: PASSWORD }),
      })
      await server.fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signupOpen: true }),
      })
      await server.fetch('/api/auth/logout', { method: 'POST' })
      const { user } = renderApp(server, '/')

      await user.click(await screen.findByRole('button', { name: 'Create an account' }))
      await user.type(screen.getByLabelText('Email'), 'new@example.com')
      await user.type(screen.getByLabelText('Password'), PASSWORD)
      await user.type(screen.getByLabelText('Repeat password'), PASSWORD)
      await user.click(screen.getByRole('button', { name: 'Create account' }))

      expect(
        await screen.findByRole('region', { name: 'Monday, October 26, 2026' }),
      ).toBeInTheDocument()
      const roles = await server.db
        .selectFrom('users')
        .select(['email', 'role'])
        .orderBy('email')
        .execute()
      expect(roles).toEqual([
        { email: 'me@example.com', role: 'admin' },
        { email: 'new@example.com', role: 'member' },
      ])
    })
  })

  describe('signing out', () => {
    it('returns to the sign-in screen', async () => {
      await server.signup()
      const { user } = renderApp(server, '/day/2026-10-26')

      await user.click(await screen.findByRole('button', { name: 'Settings' }))
      await user.click(screen.getByRole('button', { name: 'Sign out' }))

      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    })

    it('says so while a slow server is at it, and does it once', async () => {
      await server.signup()
      const real = server.fetch
      let logouts = 0
      let answer: () => void = () => undefined
      const answered = new Promise<void>((resolve) => {
        answer = resolve
      })
      server.fetch = async (input, init) => {
        if (input === '/api/auth/logout') {
          logouts += 1
          await answered
        }
        return real(input, init)
      }
      const { user } = renderApp(server, '/day/2026-10-26')
      await user.click(await screen.findByRole('button', { name: 'Settings' }))

      await user.click(screen.getByRole('button', { name: 'Sign out' }))

      const button = screen.getByRole('button', { name: 'Signing out…' })
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveFocus()
      await user.click(button)
      expect(logouts).toBe(1)
      answer()
      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    })
  })
})

describe('routing', () => {
  let server: TestServer

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
  })

  afterEach(async () => {
    await server.close()
  })

  it.each(['/', '/day/2026-02-30', '/day/yesterday', '/nowhere'])(
    'sends %s to today’s page',
    async (path) => {
      const { router } = renderApp(server, path, { now: new Date('2026-10-26T23:30:00') })

      expect(
        await screen.findByRole('region', { name: 'Monday, October 26, 2026' }),
      ).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    },
  )
})

describe('starting without a connection', () => {
  let server: TestServer

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    server.setOffline(true)
  })

  afterEach(async () => {
    await server.close()
  })

  it('says it is offline', async () => {
    renderApp(server, '/')

    expect(await screen.findByRole('heading', { name: 'You are offline' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Agendina needs a connection to open your pages. Everything already saved is safe.',
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Agendina could not reach its server.')).not.toBeInTheDocument()
  })

  it('opens by itself when the connection is back', async () => {
    renderApp(server, '/')
    await screen.findByRole('status')

    server.setOffline(false)
    window.dispatchEvent(new Event('online'))

    expect(
      await screen.findByRole('region', { name: 'Monday, October 26, 2026' }),
    ).toBeInTheDocument()
  })

  it('stays on "Try again" while it tries, and when there is no connection still', async () => {
    const real = server.fetch
    let hold = Promise.resolve()
    let tries = 0
    server.fetch = async (input, init) => {
      tries += 1
      await hold
      return real(input, init)
    }
    const { user } = renderApp(server, '/')
    const again = await screen.findByRole('button', { name: 'Try again' })
    let fail: () => void = () => undefined
    hold = new Promise((resolve) => {
      fail = resolve
    })

    await user.click(again)
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

    expect(screen.getByRole('button', { name: 'Trying again…' })).toBe(again)
    expect(again).toHaveAttribute('aria-disabled', 'true')
    expect(again).toHaveFocus()
    await user.click(again)
    expect(tries).toBe(2)
    await act(async () => {
      fail()
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(again)
    expect(again).toHaveFocus()
  })

  it('says nothing of it at a later sign-out', async () => {
    const real = server.fetch
    let hold = Promise.resolve()
    let asked = false
    server.fetch = async (input, init) => {
      if (input === '/api/auth/state') {
        asked = true
        await hold
      }
      return real(input, init)
    }
    const { user } = renderApp(server, '/')
    await screen.findByRole('status')
    server.setOffline(false)
    window.dispatchEvent(new Event('online'))
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    let answer: () => void = () => undefined
    hold = new Promise((resolve) => {
      answer = resolve
    })
    asked = false

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    // While the server is asked who is signed in.
    await waitFor(() => {
      expect(asked).toBe(true)
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByText('You are offline')).not.toBeInTheDocument()
    answer()
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('shows no sign-in form while offline', async () => {
    renderApp(server, '/')
    await screen.findByRole('status')

    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
  })
})

describe('when the server fails', () => {
  it('says it could not reach the server, not that it is offline', async () => {
    const server = await startTestServer()
    // A closed database makes the real server answer the session check with a 500.
    await server.close()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      renderApp(server, '/')

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Agendina could not reach its server.',
      )
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
      expect(screen.queryByText('You are offline')).not.toBeInTheDocument()
    } finally {
      consoleError.mockRestore()
    }
  })
})
