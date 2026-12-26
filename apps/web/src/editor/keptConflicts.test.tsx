import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetUnsavedOpenChildren } from '../planner/openChildren.ts'
import { editorText, replaceText, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'

const TODAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const TITLE = 'This page also changed on another device'
const BASE = 'a\nb\nc'
const THEIRS = 'a\nB-other\nc'
const MINE = 'a\nB-mine\nc'

describe('leaving a page with an unresolved conflict', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    localStorage.clear()
    forgetUnsavedOpenChildren()
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  const stored = async () => (await api.getNote('day', '2026-10-26'))?.content
  const resolver = () => screen.findByRole('group', { name: TITLE }, { timeout: 3000 })
  const option = async (name: RegExp) => within(await resolver()).getByRole('radio', { name })

  /** Today's page on `BASE`, changed elsewhere, then typed over here. */
  const conflict = async (device: 'desktop' | 'phone' = 'desktop') => {
    await api.saveNote('day', '2026-10-26', BASE, 0)
    const view = renderApp(server, '/day/2026-10-26', { screen: device })
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(BASE)
    })
    await api.saveNote('day', '2026-10-26', THEIRS, 1)
    replaceText(textbox, MINE)
    await resolver()
    return view
  }

  type View = Awaited<ReturnType<typeof conflict>>

  const leave = async ({ router }: View) => {
    await router.navigate('/day/2026-11-10')
    await screen.findByRole('textbox', { name: 'Tuesday, November 10, 2026' })
    expect(screen.queryByRole('group', { name: TITLE })).not.toBeInTheDocument()
  }
  const comeBack = async ({ router }: View) => {
    await router.navigate('/day/2026-10-26')
  }

  const expectBothVersions = async () => {
    expect(await option(/Keep mine/)).toHaveAccessibleDescription('B-mine')
    expect(await option(/Keep the other version/)).toHaveAccessibleDescription('B-other')
    expect(await stored()).toBe(THEIRS)
  }

  it('shows it again on coming back, and saves what is then chosen', async () => {
    const view = await conflict()

    await leave(view)
    await comeBack(view)

    await expectBothVersions()
    await view.user.click(within(await resolver()).getByRole('button', { name: 'Save page' }))
    await waitFor(async () => {
      expect(await stored()).toBe('a\nB-mine\nB-other\nc')
    })
  })

  it('keeps it when another day of the same week is opened, the day page staying', async () => {
    const view = await conflict()

    await view.router.navigate('/day/2026-10-27')
    await screen.findByRole('textbox', { name: TUESDAY })
    await comeBack(view)

    await expectBothVersions()
  })

  it('keeps it behind the Week bar of a phone', async () => {
    const view = await conflict('phone')

    await view.user.click(screen.getByRole('button', { name: 'Week 44' }))
    await screen.findByRole('textbox', { name: 'Week 44' })
    expect(screen.queryByRole('group', { name: TITLE })).not.toBeInTheDocument()
    await view.user.click(screen.getByRole('button', { name: /^Monday/ }))

    await expectBothVersions()
  })

  it('keeps the choices already made', async () => {
    const view = await conflict()
    await view.user.click(await option(/Keep mine/))

    await leave(view)
    await comeBack(view)

    expect(await option(/Keep mine/)).toBeChecked()
    expect((await resolver()).querySelector('.conflict-count')).toHaveTextContent(
      'All choices made',
    )
  })

  it('takes in a change to another line made meanwhile', async () => {
    const view = await conflict()
    await leave(view)

    await api.saveNote('day', '2026-10-26', 'A-new\nB-other\nc', 2)
    await comeBack(view)
    await view.user.click(within(await resolver()).getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await stored()).toBe('A-new\nB-mine\nB-other\nc')
    })
  })

  it('asks about the newer version of the same line, keeping mine', async () => {
    const view = await conflict()
    await view.user.click(await option(/Keep the other version/))
    await leave(view)

    await api.saveNote('day', '2026-10-26', 'a\nB-newest\nc', 2)
    await comeBack(view)

    await waitFor(async () => {
      expect(await option(/Keep the other version/)).toHaveAccessibleDescription('B-newest')
    })
    expect(await option(/Keep mine/)).toHaveAccessibleDescription('B-mine')
    // A choice made about an older version does not carry over.
    expect(await option(/Keep both/)).toBeChecked()
    expect(await stored()).toBe('a\nB-newest\nc')
  })

  it('saves mine when the other change has been undone meanwhile', async () => {
    const view = await conflict()
    await leave(view)

    await api.saveNote('day', '2026-10-26', BASE, 2)
    await comeBack(view)

    await waitFor(async () => {
      expect(await stored()).toBe(MINE)
    })
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    expect(editorText(textbox)).toBe(MINE)
  })

  it('shows it again while offline', async () => {
    const view = await conflict()
    await leave(view)

    server.setOffline(true)
    await comeBack(view)

    expect(await option(/Keep mine/)).toHaveAccessibleDescription('B-mine')
  })

  it.each(['Save page', 'Discard my version'])('does not bring it back after %s', async (name) => {
    const view = await conflict()
    await leave(view)
    await comeBack(view)
    await view.user.click(within(await resolver()).getByRole('button', { name }))
    const after = name === 'Save page' ? 'a\nB-mine\nB-other\nc' : THEIRS
    await waitFor(async () => {
      expect(await stored()).toBe(after)
    })

    await leave(view)
    await comeBack(view)

    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(after)
    })
    expect(screen.queryByRole('group', { name: TITLE })).not.toBeInTheDocument()
  })

  it('keeps a conflict that arises from the save made on leaving', async () => {
    await api.saveNote('day', '2026-10-26', BASE, 0)
    const view = renderApp(server, '/day/2026-10-26')
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(BASE)
    })
    await api.saveNote('day', '2026-10-26', THEIRS, 1)

    // Left before the autosave.
    replaceText(textbox, MINE)
    await leave(view)
    await comeBack(view)

    await expectBothVersions()
  })

  it('keeps what was typed here before the answer about an earlier save came', async () => {
    await api.saveNote('day', '2026-10-26', BASE, 0)
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow: TestServer = {
      ...server,
      fetch: async (input, init) => {
        if (init?.method === 'PUT' && typeof init.body === 'string' && init.body.includes('B-mine'))
          await held
        return server.fetch(input, init)
      },
    }
    const view = renderApp(slow, '/day/2026-10-26')
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(BASE)
    })
    await api.saveNote('day', '2026-10-26', THEIRS, 1)
    replaceText(textbox, MINE)
    await view.router.navigate('/day/2026-11-10')
    await screen.findByRole('textbox', { name: 'Tuesday, November 10, 2026' })
    await comeBack(view)
    typeInto(await screen.findByRole('textbox', { name: TODAY }), '!')

    release()

    const group = await resolver()
    await view.user.click(within(group).getByRole('button', { name: 'Save page' }))
    await waitFor(async () => {
      const text = await stored()
      expect(text).toContain('B-mine')
      expect(text).toContain('B-other')
      expect(text).toContain('!')
    })
  })

  /** Leaves the page with a save unanswered, comes back, and writes on another line. */
  const writeWhileUnanswered = async ({ holdLater }: { holdLater: boolean }) => {
    await api.saveNote('day', '2026-10-26', BASE, 0)
    const hold = () => {
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      return { held, release }
    }
    const [first, second] = [hold(), hold()]
    const sent: string[] = []
    const slow: TestServer = {
      ...server,
      fetch: async (input, init) => {
        if (init?.method === 'PUT') {
          const body = typeof init.body === 'string' ? init.body : ''
          sent.push(body)
          if (body.includes('c-later')) {
            if (holdLater) await second.held
          } else if (body.includes('B-mine')) await first.held
        }
        return server.fetch(input, init)
      },
    }
    const view = renderApp(slow, '/day/2026-10-26')
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe(BASE)
    })
    await api.saveNote('day', '2026-10-26', THEIRS, 1)
    replaceText(textbox, MINE)
    await view.router.navigate('/day/2026-11-10')
    await screen.findByRole('textbox', { name: 'Tuesday, November 10, 2026' })
    await comeBack(view)
    const back = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(back)).toBe(THEIRS)
    })
    // The other device writes on the line that is about to be written on here.
    await api.saveNote('day', '2026-10-26', 'a\nB-other\nc-theirs', 2)
    replaceText(back, 'a\nB-other\nc-later')
    await waitFor(
      () => {
        expect(sent.some((body) => body.includes('c-later'))).toBe(true)
      },
      { timeout: 3000 },
    )
    return { view, first, second }
  }

  const expectNothingLostAndAsked = async ({ user }: { user: View['user'] }) => {
    await waitFor(async () => {
      expect(await option(/Keep mine/)).toHaveAccessibleDescription(/B-mine[^]*c-later/)
    })
    expect(await option(/Keep the other version/)).toHaveAccessibleDescription(/c-theirs/)
    // Asked, not decided on the person's behalf.
    expect(await stored()).toBe('a\nB-other\nc-theirs')
    await user.click(within(await resolver()).getByRole('button', { name: 'Save page' }))
    await waitFor(async () => {
      const text = await stored()
      for (const line of ['B-mine', 'B-other', 'c-later', 'c-theirs']) {
        expect(text).toContain(line)
      }
    })
  }

  it('waits for a save under way here before taking the conflict over', async () => {
    const { view, first, second } = await writeWhileUnanswered({ holdLater: true })

    first.release()
    await new Promise((resolve) => setTimeout(resolve, 100))
    second.release()

    await expectNothingLostAndAsked(view)
  })

  it('takes in an earlier save that is answered after a conflict arose here', async () => {
    const { view, first } = await writeWhileUnanswered({ holdLater: false })
    await view.user.click(await option(/Keep mine/))

    first.release()

    // What was chosen was chosen about less than there is now: it is asked anew.
    await waitFor(async () => {
      expect(await option(/Keep both/)).toBeChecked()
    })
    await expectNothingLostAndAsked(view)
  })

  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('asks before the tab is closed, on the page and away from it, and saves nothing', async () => {
    const view = await conflict()

    expect(unload()).toBe(true)
    await leave(view)
    expect(unload()).toBe(true)
    expect(await stored()).toBe(THEIRS)
    await comeBack(view)
    await view.user.click(
      within(await resolver()).getByRole('button', { name: 'Discard my version' }),
    )
    await waitFor(() => {
      expect(unload()).toBe(false)
    })
  })

  describe('signing out', () => {
    const signOut = async (view: View) => {
      await view.router.navigate('/day/2026-10-26/settings/general')
      await view.user.click(await screen.findByRole('button', { name: 'Sign out' }))
    }

    it('asks first, and stays when told to', async () => {
      const view = await conflict()
      await leave(view)

      await signOut(view)
      const question = screen.getByRole('alertdialog', { name: 'Sign out without deciding?' })
      expect(question).toHaveAccessibleDescription(
        '1 page changed on two devices and still needs your choice. If you sign out, your version of it will be lost.',
      )
      await view.user.click(within(question).getByRole('button', { name: 'Stay' }))
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      await comeBack(view)

      await expectBothVersions()
    })

    describe('with a template not saved as well', () => {
      const DRAFT = 'Template as typed'
      const TEMPLATES = '/day/2026-10-26/settings/templates/day'
      const templateEditor = () => screen.findByRole('textbox', { name: 'Day template' })
      const dialog = (name: string) => screen.getByRole('alertdialog', { name })
      const answer = (view: View, question: string, button: string) =>
        view.user.click(within(dialog(question)).getByRole('button', { name: button }))
      const CONFLICT = 'Sign out without deciding?'
      const TEMPLATE = 'Leave without saving?'

      /** A conflict left behind, then a template typed in, then Sign out. */
      const both = async () => {
        const view = await conflict()
        await view.router.navigate(TEMPLATES)
        replaceText(await templateEditor(), DRAFT)
        await view.user.click(screen.getByRole('button', { name: 'Sign out' }))
        return view
      }

      const expectBothKept = async (view: View) => {
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect((await api.authState()).user).not.toBeNull()
        expect(editorText(await templateEditor())).toBe(DRAFT)
        await view.router.navigate('/day/2026-10-26')
        // Settings asks about the template on the way out.
        await screen.findByRole('alertdialog', { name: TEMPLATE })
        await answer(view, TEMPLATE, 'Leave without saving')
        await expectBothVersions()
      }

      it('asks about the conflict first, and leaves the template alone on Stay', async () => {
        const view = await both()

        expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
        await answer(view, CONFLICT, 'Stay')

        await expectBothKept(view)
      })

      it('then asks about the template, and keeps both when editing goes on', async () => {
        const view = await both()
        await answer(view, CONFLICT, 'Sign out')

        expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
        await answer(view, TEMPLATE, 'Keep editing')

        await expectBothKept(view)
      })

      it('signs out when both are answered so', async () => {
        const view = await both()
        await answer(view, CONFLICT, 'Sign out')

        await answer(view, TEMPLATE, 'Leave without saving')

        expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
        expect((await api.authState()).user).toBeNull()
      })
    })

    it('never shows the conflict to the next account in the same tab', async () => {
      await server.fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signupOpen: true }),
      })
      const view = await conflict()

      await signOut(view)
      await view.user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sign out' }),
      )
      await view.user.click(await screen.findByRole('button', { name: 'Create an account' }))
      await view.user.type(screen.getByLabelText('Email'), 'other@example.com')
      await view.user.type(screen.getByLabelText('Password'), PASSWORD)
      await view.user.type(screen.getByLabelText('Repeat password'), PASSWORD)
      await view.user.click(screen.getByRole('button', { name: 'Create account' }))
      await view.router.navigate('/day/2026-10-26')

      const textbox = await screen.findByRole('textbox', { name: TODAY })
      expect(editorText(textbox)).toBe('')
      expect(screen.queryByRole('group', { name: TITLE })).not.toBeInTheDocument()
      expect(document.body).not.toHaveTextContent('B-mine')
      expect(unload()).toBe(false)
    })
  })
})
