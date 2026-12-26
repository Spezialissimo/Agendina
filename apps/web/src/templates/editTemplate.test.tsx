import { DEFAULT_SETTINGS } from '@agendina/contract'
import { US_WEEK } from '@agendina/core'
import { startCompletion } from '@codemirror/autocomplete'
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'

const lines = (...ls: string[]) => ls.join('\n')

const V1 = lines(
  '## Objectives',
  '',
  '| Exercise | Mo | We |',
  '|---|---|---|',
  '| Squat | [ ] | [ ] |',
)
const V2 = `${V1}\n| Bench | [ ] | [ ] |`

const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'

type User = ReturnType<typeof renderApp>['user']

describe('editing a template', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
  })

  afterEach(async () => {
    await server.close()
  })

  const weekPage = () => screen.findByRole('region', { name: 'Week 44' })
  const editor = (name: string) => screen.findByRole('textbox', { name })
  const writePage = (kind: 'day' | 'week', key: string, content: string, revision?: number) =>
    api.saveNote(kind, key, content, 0, { templateRevision: revision })

  async function openTemplates(user: User) {
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('link', { name: 'Templates' }))
  }

  const switchTo = async (user: User, kind: 'Day' | 'Week') => {
    const switcher = screen.getByRole('group', { name: 'Template' })
    await user.click(within(switcher).getByRole('button', { name: kind }))
  }

  async function openTemplate(user: User, kind: 'day' | 'week' = 'week') {
    await openTemplates(user)
    if (kind === 'week') await switchTo(user, 'Week')
    return editor(kind === 'day' ? 'Day template' : 'Week template')
  }

  const saveButton = (from = 'week 44') =>
    screen.getByRole('button', { name: `Save and apply from ${from}` })

  /** Saved and applied: the template stays on screen and says so. */
  const saved = () => screen.findByText('Saved', { selector: '.template-status' })

  const backToPlanner = (user: User) =>
    user.click(screen.getByRole('link', { name: 'Back to planner' }))

  /** The texts sent to be saved as a template. */
  let sent: string[]
  /** Run once, at the first request the app makes after a save was answered. */
  let afterSave: (() => void) | undefined

  /** Holds saves back until the returned function is called. */
  function holdSaves() {
    const { fetch } = server
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    sent = []
    afterSave = undefined
    let answered = false
    server.fetch = async (input, init) => {
      if (init?.method === 'PUT') {
        sent.push((JSON.parse(init.body as string) as { content: string }).content)
        await held
        const response = await fetch(input, init)
        answered = true
        return response
      }
      if (answered) {
        const run = afterSave
        afterSave = undefined
        run?.()
      }
      return fetch(input, init)
    }
    return () =>
      act(() => {
        release()
        return Promise.resolve()
      })
  }

  async function runCommand(user: User, command: string) {
    await user.keyboard('{Meta>}k{/Meta}')
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), `${command}{Enter}`)
  }

  it('is edited in Settings, below the address of the day', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user, router } = renderApp(server, '/day/2026-10-26')

    const template = await openTemplate(user)

    expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
    expect(screen.getByRole('main')).toContainElement(template)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(editorText(template)).toBe(V1)
    expect(screen.getByText('New week pages start from this.')).toBeInTheDocument()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
  })

  it('switches between the day and week template, keeping both drafts', async () => {
    await api.saveTemplate('day', 'day v1', 0)
    await api.saveTemplate('week', 'week v1', 0)
    const { user, router } = renderApp(server, '/day/2026-10-26')
    replaceText(await openTemplate(user, 'day'), 'day draft')

    await switchTo(user, 'Week')
    replaceText(await editor('Week template'), 'week draft')
    expect(screen.queryByRole('textbox', { name: 'Day template' })).not.toBeInTheDocument()
    await switchTo(user, 'Day')

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(editorText(await editor('Day template'))).toBe('day draft')
    await switchTo(user, 'Week')
    expect(editorText(await editor('Week template'))).toBe('week draft')
    // Also by the address, and the switch is no step in the history: Back leaves at once.
    await act(() => router.navigate('/day/2026-10-26/settings/templates'))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(editorText(await editor('Day template'))).toBe('day draft')
  })

  it('leaves in one step of Back after switching between day and week', async () => {
    const { user, router } = renderApp(server, '/day/2026-10-26')
    await openTemplate(user)
    await switchTo(user, 'Day')

    await act(() => router.navigate(-1))

    expect(router.state.location.pathname).toBe('/day/2026-10-26')
  })

  describe('leaving with unsaved changes', () => {
    const question = () => screen.queryByRole('alertdialog', { name: 'Leave without saving?' })

    interface Way {
      leave: (user: User, router: ReturnType<typeof renderApp>['router']) => Promise<unknown>
      gone: (router: ReturnType<typeof renderApp>['router']) => Promise<unknown>
    }
    const at = (path: string) => async (router: ReturnType<typeof renderApp>['router']) => {
      await waitFor(() => {
        expect(router.state.location.pathname).toBe(path)
      })
    }
    const ways: Record<string, Way> = {
      'another category': {
        leave: (user) => user.click(screen.getByRole('link', { name: 'General' })),
        gone: at('/day/2026-10-26/settings/general'),
      },
      'Back to planner': { leave: backToPlanner, gone: at('/day/2026-10-26') },
      'the browser’s Back button': {
        leave: (_, router) => act(() => router.navigate(-1)),
        gone: at('/day/2026-10-26'),
      },
      'Escape, twice from the text': {
        leave: async (user) => {
          placeCursor(await editor('Week template'), 0)
          await user.keyboard('{Escape}{Escape}')
        },
        gone: at('/day/2026-10-26'),
      },
      'another day’s address': {
        leave: (_, router) => act(() => router.navigate('/day/2026-10-28/settings/templates/week')),
        gone: at('/day/2026-10-28/settings/templates/week'),
      },
      'Sign out': {
        leave: (user) => user.click(screen.getByRole('button', { name: 'Sign out' })),
        gone: async () => {
          await screen.findByRole('button', { name: 'Sign in' })
        },
      },
    }

    it.each(Object.keys(ways))('asks before leaving with unsaved changes: %s', async (name) => {
      const way = ways[name] as Way
      await api.saveTemplate('week', V1, 0)
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), V2)

      await way.leave(user, router)

      const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
      expect(dialog).toHaveAccessibleDescription('Your changes to the week template will be lost.')
      const keep = screen.getByRole('button', { name: 'Keep editing' })
      expect(keep).toHaveFocus()
      await user.click(keep)
      expect(question()).not.toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
      expect(editorText(await editor('Week template'))).toBe(V2)
      // Still signed in: asked before, not after.
      expect((await api.authState()).user).not.toBeNull()

      await way.leave(user, router)
      await user.click(await screen.findByRole('button', { name: 'Leave without saving' }))

      await way.gone(router)
      expect(question()).not.toBeInTheDocument()
      if (name !== 'Sign out') {
        expect(await api.template('week')).toMatchObject({ revision: 1, content: V1 })
      }
    })

    it('forgets the drafts after leaving without saving', async () => {
      await api.saveTemplate('week', V1, 0)
      const { user } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), V2)
      await user.click(screen.getByRole('link', { name: 'General' }))
      await user.click(screen.getByRole('button', { name: 'Leave without saving' }))

      await user.click(screen.getByRole('link', { name: 'Templates' }))
      await switchTo(user, 'Week')

      expect(editorText(await editor('Week template'))).toBe(V1)
    })

    it('names both templates when both have changes', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user, 'day'), 'a')
      await switchTo(user, 'Week')
      replaceText(await editor('Week template'), 'b')

      await backToPlanner(user)

      expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
        'Your changes to the day and week templates will be lost.',
      )
    })

    it('keeps the keyboard in the question, and Escape keeps editing', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      const link = screen.getByRole('link', { name: 'General' })
      await user.click(link)
      const keep = screen.getByRole('button', { name: 'Keep editing' })
      const leave = screen.getByRole('button', { name: 'Leave without saving' })

      await user.tab()
      expect(leave).toHaveFocus()
      await user.tab()
      expect(keep).toHaveFocus()
      await user.tab({ shift: true })
      expect(leave).toHaveFocus()
      expect(link.closest('[inert]')).not.toBeNull()
      await user.keyboard('{Escape}')

      expect(question()).not.toBeInTheDocument()
      expect(link.closest('[inert]')).toBeNull()
      expect(link).toHaveFocus()
    })

    it('loses nothing when Back is pressed again while asking', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')

      await act(() => router.navigate(-1))
      await act(() => router.navigate(-1))

      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
      await user.click(screen.getByRole('button', { name: 'Keep editing' }))
      expect(editorText(await editor('Week template'))).toBe('draft')
      await act(() => router.navigate(-1))
      expect(question()).toBeInTheDocument()
    })

    it('puts the address back when a second Back slipped past the first', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      await backToPlanner(user)
      // What the browser shows then: the day's page, behind the templates still on screen.
      window.history.replaceState(null, '', '/day/2026-10-26')
      window.dispatchEvent(new PopStateEvent('popstate'))

      await waitFor(() => {
        expect(router.state.historyAction).toBe('PUSH')
        expect(question()).not.toBeInTheDocument()
      })
      window.history.replaceState(null, '', '/')
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
      expect(editorText(await editor('Week template'))).toBe('draft')
    })

    it('stays gone when the answer is immediate', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        await act(() => router.navigate(-1))
        const leave = screen.getByRole('button', { name: 'Leave without saving' })
        // The browser has moved on, and React shows the new page only after `act`: later than the
        // address is given to settle.
        act(() => {
          leave.click()
          window.history.replaceState(null, '', '/day/2026-10-26')
          window.dispatchEvent(new PopStateEvent('popstate'))
          vi.advanceTimersByTime(500)
        })
        await act(() => vi.advanceTimersByTimeAsync(500))
      } finally {
        vi.useRealTimers()
        window.history.replaceState(null, '', '/')
      }

      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('puts the address back also when the router did not see it move', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      const unseen = (event: Event) => {
        event.stopImmediatePropagation()
      }
      window.addEventListener('popstate', unseen, true)

      window.history.replaceState(null, '', '/day/2026-10-26')
      window.dispatchEvent(new PopStateEvent('popstate'))

      await waitFor(() => {
        expect(router.state.historyAction).toBe('PUSH')
      })
      window.removeEventListener('popstate', unseen, true)
      window.history.replaceState(null, '', '/')
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
      expect(editorText(await editor('Week template'))).toBe('draft')
    })

    it('keeps the keyboard in the question when its text is pressed', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      await backToPlanner(user)
      const keep = screen.getByRole('button', { name: 'Keep editing' })

      await user.click(screen.getByText('Your changes to the week template will be lost.'))
      expect(keep).toHaveFocus()
      // And should the focus be lost all the same, the keys are still the question's.
      keep.blur()
      await user.tab()
      expect(screen.getByRole('alertdialog')).toContainElement(
        document.activeElement as HTMLElement,
      )
      ;(document.activeElement as HTMLElement).blur()
      await user.keyboard('{Escape}')

      expect(question()).not.toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
    })

    it('stays a question about signing out when Back is pressed meanwhile', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), 'draft')
      await user.click(screen.getByRole('button', { name: 'Sign out' }))

      await act(() => router.navigate(-1))
      await user.click(screen.getByRole('button', { name: 'Leave without saving' }))

      await screen.findByRole('button', { name: 'Sign in' })
    })

    it('asks the browser to confirm closing the tab', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      const closing = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      const template = await openTemplate(user)
      expect(closing()).toBe(false)

      replaceText(template, 'draft')

      expect(closing()).toBe(true)
    })

    it('does not ask when the text is back to what was saved', async () => {
      await api.saveTemplate('week', V1, 0)
      const { user, router } = renderApp(server, '/day/2026-10-26')
      const template = await openTemplate(user)
      replaceText(template, V2)
      replaceText(template, V1)
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()

      await backToPlanner(user)

      expect(question()).not.toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('asks while a template is being saved', async () => {
      await api.saveTemplate('week', V1, 0)
      const { fetch } = server
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      server.fetch = async (input, init) => {
        if (init?.method === 'PUT') await held
        return fetch(input, init)
      }
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), V2)
      await user.click(saveButton())

      await backToPlanner(user)

      const dialog = screen.getByRole('alertdialog', { name: 'Leave while saving?' })
      expect(dialog).toHaveAccessibleDescription(/week template is still being saved/)
      expect(screen.getByRole('button', { name: 'Stay' })).toHaveFocus()
      // Once it is saved there is nothing to lose: off it goes, as asked.
      await act(() => {
        release()
        return Promise.resolve()
      })
      await at('/day/2026-10-26')(router)
      expect(await api.template('week')).toMatchObject({ revision: 2, content: V2 })
    })

    it('asks while pages still need a decision', async () => {
      const squat = '| Squat | [ ] | [ ] |'
      await api.saveTemplate('week', V1, 0)
      await writePage('week', '2026-10-26', V1.replace(squat, '| Squat | [x] | [ ] |'), 1)
      const { user, router } = renderApp(server, '/day/2026-10-26')
      replaceText(await openTemplate(user), V1.replace(squat, '| Front squat | [ ] | [ ] |'))
      await user.click(saveButton())
      await screen.findByRole('region', { name: '1 page needs a decision' })

      await backToPlanner(user)

      const dialog = screen.getByRole('alertdialog', { name: 'Leave without deciding?' })
      expect(dialog).toHaveAccessibleDescription(
        'The week template is saved, but 1 page still needs a decision. It will be left as it is.',
      )
      await user.click(screen.getByRole('button', { name: 'Leave it as it is' }))
      await at('/day/2026-10-26')(router)
      expect(await api.getNote('week', '2026-10-26')).toMatchObject({ templateRevision: 1 })
    })
  })

  it('stays on the template after saving, and says so', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user, router } = renderApp(server, '/day/2026-10-26')
    const template = await openTemplate(user)
    replaceText(template, V2)
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()

    await user.click(saveButton())

    expect(await saved()).toBeInTheDocument()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
    expect(editorText(template)).toBe(V2)

    replaceText(template, V1)
    expect(screen.queryByText('Saved', { selector: '.template-status' })).not.toBeInTheDocument()
    replaceText(template, V2)
    expect(screen.queryByText('Saved', { selector: '.template-status' })).not.toBeInTheDocument()
  })

  it('discards the changes', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const template = await openTemplate(user)
    replaceText(template, 'something else')

    await user.click(screen.getByRole('button', { name: 'Discard' }))

    expect(editorText(template)).toBe(V1)
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
    expect(await api.template('week')).toMatchObject({ revision: 1, content: V1 })
  })

  it('keeps the draft when saving fails, and says so', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const template = await openTemplate(user)
    replaceText(template, V2)
    server.setOffline(true)

    await user.click(saveButton())

    expect(await screen.findByText(/The template could not be saved/)).toBeInTheDocument()
    expect(editorText(template)).toBe(V2)
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
  })

  it('says that the template was saved when only its pages could not be updated', async () => {
    await api.saveTemplate('week', V1, 0)
    await writePage('week', '2026-10-26', V1, 1)
    const { fetch } = server
    let broken = true
    server.fetch = async (input, init) => {
      if (broken && init?.method === 'PUT' && input.includes('/notes/')) {
        throw new TypeError('Failed to fetch')
      }
      return fetch(input, init)
    }
    const { user } = renderApp(server, '/day/2026-10-26')
    replaceText(await openTemplate(user), V2)

    await user.click(saveButton())

    expect(
      await screen.findByText(/The template was saved, but not every page could be updated/),
    ).toBeInTheDocument()
    broken = false
    await user.click(saveButton())
    expect(await saved()).toBeInTheDocument()
    expect(await api.getNote('week', '2026-10-26')).toMatchObject({ content: V2 })
  })

  it('keeps the draft when the template changes elsewhere, and shows the new one without', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const template = await openTemplate(user)
    const comeBack = () => {
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
    }
    await api.saveTemplate('week', V2, 1) // the phone
    comeBack()
    await waitFor(() => {
      expect(editorText(template)).toBe(V2)
    })

    replaceText(template, V2.replace('## Objectives', '## Aims'))
    await api.saveTemplate(
      'week',
      `${V2}
| Row | [ ] | [ ] |`,
      2,
    ) // the phone
    comeBack()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(editorText(template)).toBe(V2.replace('## Objectives', '## Aims'))

    await user.click(saveButton())

    await saved()
    expect(await api.template('week')).toMatchObject({
      content: `${V2.replace('## Objectives', '## Aims')}
| Row | [ ] | [ ] |`,
    })
  })

  it('says when the template cannot be loaded, and tries again', async () => {
    await api.saveTemplate('week', V1, 0)
    const { fetch } = server
    let broken = true
    server.fetch = async (input, init) => {
      if (broken && input.endsWith('/templates/week')) {
        throw new TypeError('Failed to fetch')
      }
      return fetch(input, init)
    }
    const { user } = renderApp(server, '/day/2026-10-26/settings/templates/week')
    expect(await screen.findByText(/The template could not be loaded/)).toBeInTheDocument()

    broken = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(editorText(await editor('Week template'))).toBe(V1)
  })

  describe('by keyboard', () => {
    const path = '/day/2026-10-26/settings/templates/week'

    async function writing(content: string) {
      await api.saveTemplate('week', V1, 0)
      const view = renderApp(server, '/day/2026-10-26')
      const template = await openTemplate(view.user)
      replaceText(template, content)
      placeCursor(template, 0)
      return { ...view, template }
    }

    it('moves to the save button with Escape from the text, so that Enter saves', async () => {
      const { user, router } = await writing(V2)

      await user.keyboard('{Escape}')

      expect(saveButton()).toHaveFocus()
      expect(router.state.location.pathname).toBe(path)
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

      await user.keyboard('{Enter}')

      await saved()
      expect(await api.template('week')).toMatchObject({ revision: 2, content: V2 })
    })

    it('asks when Escape is pressed twice with changes', async () => {
      const { user } = await writing(V2)

      await user.keyboard('{Escape}{Escape}')

      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    })

    it('goes back to the planner with Escape twice when nothing changed', async () => {
      const { user, router } = await writing(V1)

      await user.keyboard('{Escape}{Escape}')

      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('only closes the slash menu with the Escape that does that', async () => {
      const { user, router, template } = await writing(V1)
      typeInto(template, '\n/')
      placeCursor(template, editorText(template).length)
      startCompletion(EditorView.findFromDOM(template) as EditorView)
      await screen.findByRole('listbox')

      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      })
      expect(template).toHaveFocus()
      expect(router.state.location.pathname).toBe(path)
    })

    it.each([
      ['composing', { isComposing: true }],
      ['the key Safari sends after composing', { keyCode: 229 }],
    ])('leaves an Escape that ends a composition alone: %s', async (_, event) => {
      const { router, template } = await writing(V1)

      fireEvent.keyDown(template, { key: 'Escape', ...event })

      expect(template).toHaveFocus()
      expect(router.state.location.pathname).toBe(path)
    })

    it('moves to the save button also while a save runs', async () => {
      const release = holdSaves()
      const { user, template } = await writing(V2)
      await user.click(saveButton())
      placeCursor(template, 0)

      await user.keyboard('{Escape}')

      expect(saveButton()).toHaveFocus()
      await release()
      await saved()
    })

    it('keeps the focus on the save button while and after saving, and saves once', async () => {
      const release = holdSaves()
      const { user } = await writing(V2)

      await user.keyboard('{Escape}{Enter}{Enter}')
      await user.dblClick(saveButton())

      expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
      // Not `disabled`: a real browser would take the focus from it.
      expect(saveButton()).toBeEnabled()
      expect(saveButton()).toHaveFocus()
      await release()
      await saved()
      expect(saveButton()).toHaveFocus()
      expect(await api.template('week')).toMatchObject({ revision: 2, content: V2 })
      expect(sent).toEqual([V2])
    })

    it('puts the focus on the save button after a clash is decided', async () => {
      const { user } = await writing(V1.replace('## Objectives', '## Aims'))
      await api.saveTemplate('week', V1.replace('## Objectives', '## Goals'), 1) // the phone
      await user.keyboard('{Escape}{Enter}')
      const conflict = await screen.findByRole('group', { name: 'The template changed elsewhere' })

      await user.click(within(conflict).getByRole('button', { name: 'Save' }))

      await saved()
      expect(saveButton()).toHaveFocus()
    })
  })

  describe('typing while a save runs', () => {
    const BASE = lines('alpha', '', 'beta', '', 'gamma')
    const MINE = BASE.replace('alpha', 'alpha mine')

    const view = (template: HTMLElement) => EditorView.findFromDOM(template) as EditorView

    /** Types at the end of the line that reads `line`, and leaves the cursor there. */
    function typeAfter(template: HTMLElement, line: string, text: string) {
      const at = editorText(template).indexOf(line) + line.length
      act(() => {
        view(template).dispatch({
          changes: { from: at, insert: text },
          selection: { anchor: at + text.length },
          userEvent: 'input.type',
        })
      })
    }

    const replaceWithMine = (template: HTMLElement) => {
      replaceText(template, MINE)
    }

    /** MINE, sent off and not answered yet; `theirs` was saved by another device meanwhile. */
    async function sending(theirs: string, write = replaceWithMine) {
      await api.saveTemplate('week', BASE, 0)
      const release = holdSaves()
      const { user } = renderApp(server, '/day/2026-10-26')
      const template = await openTemplate(user)
      await api.saveTemplate('week', theirs, 1)
      write(template)
      await user.click(saveButton())
      return { user, template, release }
    }

    const clash = () => screen.findByRole('group', { name: 'The template changed elsewhere' })
    const decide = async (user: User) => {
      await user.click(within(await clash()).getByRole('button', { name: 'Save' }))
    }

    it('keeps it when the save clashes with another device', async () => {
      const { user, template, release } = await sending(BASE.replace('alpha', 'alpha theirs'))
      typeAfter(template, 'gamma', ' typed')
      await release()

      await decide(user)

      await saved()
      const both = lines('alpha mine', 'alpha theirs', '', 'beta', '', 'gamma typed')
      expect(await api.template('week')).toMatchObject({ revision: 3, content: both })
      expect(editorText(await editor('Week template'))).toBe(both)
    })

    it('asks again when it was typed where the decision goes the other way', async () => {
      const { user, template, release } = await sending(BASE.replace('alpha', 'alpha theirs'))
      typeAfter(template, 'alpha mine', ' typed')
      await release()
      await clash()

      await user.click(screen.getByRole('radio', { name: /^Keep the other version/ }))
      await decide(user)

      await waitFor(() => {
        expect(screen.getByRole('radio', { name: 'Keep mine' })).toHaveAccessibleDescription(
          'alpha mine typed',
        )
      })
      expect(screen.queryByText('Saved', { selector: '.template-status' })).not.toBeInTheDocument()
      expect(await api.template('week')).toMatchObject({ revision: 2 })
      await decide(user)
      await saved()
      expect((await api.template('week'))?.content).toContain('alpha mine typed')
      expect((await api.template('week'))?.content).toContain('alpha theirs')
    })

    it('says that discarding also drops what was typed while saving', async () => {
      const { user, template, release } = await sending(BASE.replace('alpha', 'alpha theirs'))
      typeAfter(template, 'gamma', ' typed')
      await release()

      await user.click(
        within(await clash()).getByRole('button', {
          name: 'Discard my version and what I typed since',
        }),
      )

      expect(editorText(await editor('Week template'))).toBe(BASE.replace('alpha', 'alpha theirs'))
    })

    it('keeps it on its line when both versions of that line are kept', async () => {
      const { user, template, release } = await sending(BASE.replace('alpha', 'alpha theirs'))
      typeAfter(template, 'alpha mine', ' typed')
      await release()

      await decide(user)

      await saved()
      expect(await api.template('week')).toMatchObject({
        content: lines('alpha mine typed', 'alpha theirs', '', 'beta', '', 'gamma'),
      })
    })

    it('does not forget that the text was put back as it was before', async () => {
      const { template, release } = await sending(BASE)
      replaceText(template, BASE)

      await release()

      await screen.findByText('Unsaved changes')
      expect(editorText(template)).toBe(BASE)
    })

    it('brings what another device wrote into it, so that the next save does not clash', async () => {
      const { user, template, release } = await sending(BASE.replace('gamma', 'gamma theirs'))
      typeAfter(template, 'alpha mine', ' more')
      await release()
      const merged = lines('alpha mine more', '', 'beta', '', 'gamma theirs')
      await waitFor(() => {
        expect(editorText(template)).toBe(merged)
      })
      // The cursor stays where it was typing, and nothing reads as saved.
      expect(view(template).state.selection.main.head).toBe('alpha mine more'.length)
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument()

      await user.click(saveButton())

      await saved()
      expect(screen.queryByRole('group', { name: /changed elsewhere/ })).not.toBeInTheDocument()
      expect(await api.template('week')).toMatchObject({ content: merged })
    })

    it('undoes the own typing only, not what another device wrote', async () => {
      const { template, release } = await sending(BASE.replace('gamma', 'gamma theirs'))
      await release()
      await saved()

      act(() => {
        undo(view(template))
      })

      expect(editorText(template)).toBe(BASE.replace('gamma', 'gamma theirs'))
    })

    it('keeps the other device’s text when a key comes as the save is answered', async () => {
      const { user, template, release } = await sending(BASE.replace('gamma', 'gamma theirs'))
      typeAfter(template, 'alpha mine', ' more')
      let typed = false
      // Straight into the editor, outside `act`: before React has had its turn.
      afterSave = () => {
        const at = editorText(template).indexOf(' more') + ' more'.length
        view(template).dispatch({ changes: { from: at, insert: '!' }, userEvent: 'input.type' })
        typed = true
      }
      await release()
      await waitFor(() => {
        expect(typed).toBe(true)
      })

      await user.click(saveButton())

      await saved()
      expect(await api.template('week')).toMatchObject({
        content: lines('alpha mine more!', '', 'beta', '', 'gamma theirs'),
      })
    })

    it('keeps the cursor and undo when the other device wrote above and below', async () => {
      const theirs = BASE.replace('alpha', 'alpha theirs').replace('gamma', 'gamma theirs')
      const { template, release } = await sending(theirs, (t) => {
        typeAfter(t, 'beta', ' mine')
      })
      typeAfter(template, 'beta mine', ' more')

      await release()

      const merged = theirs.replace('beta', 'beta mine more')
      await waitFor(() => {
        expect(editorText(template)).toBe(merged)
      })
      const head = view(template).state.selection.main.head
      expect(head).toBe(merged.indexOf(' more') + ' more'.length)
      act(() => {
        undo(view(template))
      })
      // The own typing is undone, however far back; the other device's lines stay.
      expect(editorText(template)).toBe(theirs)
    })

    it('asks on the next save when it cannot be combined with the merged text', async () => {
      const { user, template, release } = await sending(BASE.replace('gamma', 'gamma theirs'))
      typeAfter(template, 'gamma', ' typed')
      await release()
      await screen.findByText('Unsaved changes')
      expect(editorText(template)).toContain('gamma typed')

      await user.click(saveButton())

      expect(await clash()).toHaveTextContent('gamma typed')
    })
  })

  it('closes only the calendar of the save button with Escape', async () => {
    const { user, router } = renderApp(server, '/day/2026-10-26')
    await openTemplate(user)
    const arrow = screen.getByRole('button', { name: 'Choose the week to apply from' })
    await user.click(arrow)

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog', { name: 'Apply from' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/templates/week')
    expect(arrow).toHaveFocus()
  })

  it('starts the first template empty, and leaves the pages already written alone', async () => {
    await writePage('week', '2026-10-26', lines('## Objectives', '- [x] Ship it'))
    const { user, router } = renderApp(server, '/day/2026-10-26')

    const template = await openTemplate(user)
    expect(editorText(template)).toBe('')
    replaceText(template, lines('## Objectives', '| Squat | [ ] |'))
    await user.click(saveButton())

    await saved()
    await backToPlanner(user)
    expect(await api.template('week')).toMatchObject({
      revision: 1,
      content: lines('## Objectives', '| Squat | [ ] |'),
    })
    expect(await api.getNote('week', '2026-10-26')).toMatchObject({
      content: lines('## Objectives', '- [x] Ship it'),
      templateRevision: null,
    })
    await act(() => router.navigate('/day/2026-11-02'))
    expect(editorText(await editor('Week 45'))).toBe(lines('## Objectives', '| Squat | [ ] |'))
  })

  it('updates the selected page and the later pages made from the template, keeping what was written', async () => {
    await api.saveTemplate('week', V1, 0)
    await writePage('week', '2026-10-19', V1, 1)
    await writePage('week', '2026-10-26', V1.replace('| Squat | [ ] |', '| Squat | [x] |'), 1)
    await writePage('week', '2026-11-02', V1, 1)
    await writePage('week', '2026-11-09', 'my own page')
    const { user } = renderApp(server, '/day/2026-10-26')

    replaceText(await openTemplate(user), V2)
    await user.click(saveButton())

    await saved()
    await backToPlanner(user)
    // The pages show the change itself; no message is left on them.
    expect(within(await weekPage()).queryByText(/Template saved/)).toBeNull()
    await waitFor(async () => {
      expect(editorText(await editor('Week 44'))).toBe(
        V2.replace('| Squat | [ ] |', '| Squat | [x] |'),
      )
    })
    expect(await api.getNote('week', '2026-10-26')).toMatchObject({
      content: V2.replace('| Squat | [ ] |', '| Squat | [x] |'),
      templateRevision: 2,
    })
    expect(await api.getNote('week', '2026-11-02')).toMatchObject({
      content: V2,
      templateRevision: 2,
    })
    expect(await api.getNote('week', '2026-10-19')).toMatchObject({
      content: V1,
      templateRevision: 1,
    })
    expect((await api.getNote('week', '2026-11-09'))?.content).toBe('my own page')
  })

  it('shows the new template on the selected page when it was not written yet', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user } = renderApp(server, '/day/2026-10-26')

    replaceText(await openTemplate(user), V2)
    await user.click(saveButton())

    await saved()
    await backToPlanner(user)

    await waitFor(async () => {
      expect(editorText(await editor('Week 44'))).toBe(V2)
    })
    expect(await api.getNote('week', '2026-10-26')).toBeNull()
  })

  describe('applying from another page', () => {
    it('applies from the day picked in the calendar, wherever it is', async () => {
      await api.saveTemplate('day', 'v1', 0)
      await writePage('day', '2026-10-27', 'v1', 1)
      await writePage('day', '2026-10-28', 'v1', 1)
      await writePage('day', '2026-11-30', 'v1', 1)
      const { user } = renderApp(server, '/day/2026-10-27')
      replaceText(await openTemplate(user, 'day'), 'v2')
      expect(
        screen.getByRole('button', { name: 'Save and apply from Oct 27, 2026' }),
      ).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Choose the day to apply from' }))
      await user.click(screen.getByRole('button', { name: 'October 28, 2026' }))
      await user.click(screen.getByRole('button', { name: 'Save and apply from Oct 28, 2026' }))

      await waitFor(async () => {
        expect(await api.getNote('day', '2026-10-28')).toMatchObject({
          content: 'v2',
          templateRevision: 2,
        })
      })
      expect(await api.getNote('day', '2026-11-30')).toMatchObject({ content: 'v2' })
      expect(await api.getNote('day', '2026-10-27')).toMatchObject({
        content: 'v1',
        templateRevision: 1,
      })
    })

    it('picks a whole week, a row of the month, for the week template', async () => {
      await api.saveTemplate('week', 'v1', 0)
      await writePage('week', '2026-10-26', 'v1', 1)
      await writePage('week', '2026-11-02', 'v1', 1)
      const { user } = renderApp(server, '/day/2026-10-27')
      replaceText(await openTemplate(user), 'v2')

      await user.click(screen.getByRole('button', { name: 'Choose the week to apply from' }))
      const weeks = screen.getByRole('dialog', { name: 'Apply from' })
      expect(within(weeks).getByRole('button', { name: /^Week 44,/ })).toHaveAttribute(
        'aria-current',
        'true',
      )
      expect(within(weeks).queryByRole('button', { name: 'October 28, 2026' })).toBeNull()
      await user.click(within(weeks).getByRole('button', { name: 'Next month' }))
      await user.click(within(weeks).getByRole('button', { name: /^Week 45, Nov 2/ }))
      await user.click(screen.getByRole('button', { name: 'Save and apply from week 45' }))

      await waitFor(async () => {
        expect(await api.getNote('week', '2026-11-02')).toMatchObject({ content: 'v2' })
      })
      expect(await api.getNote('week', '2026-10-26')).toMatchObject({ content: 'v1' })
    })

    it('leaves the pages before it as they were, empty ones too', async () => {
      await api.saveTemplate('week', 'v1', 0)
      await writePage('week', '2026-10-19', 'v1, ticked', 1)
      const { user, router } = renderApp(server, '/day/2026-10-27')
      replaceText(await openTemplate(user), 'v2')

      await user.click(screen.getByRole('button', { name: 'Choose the week to apply from' }))
      await user.click(screen.getByRole('button', { name: 'Next month' }))
      await user.click(screen.getByRole('button', { name: /^Week 46,/ }))
      await user.click(screen.getByRole('button', { name: 'Save and apply from week 46' }))
      await saved()
      await backToPlanner(user)

      // Week 44, empty, is on screen: it keeps showing the template it had.
      expect(editorText(await editor('Week 44'))).toBe('v1')
      await act(() => router.navigate('/day/2026-11-03'))
      expect(editorText(await editor('Week 45'))).toBe('v1')
      await act(() => router.navigate('/day/2026-11-10'))
      expect(editorText(await editor('Week 46'))).toBe('v2')
      expect(await api.getNote('week', '2026-10-19')).toMatchObject({ content: 'v1, ticked' })
    })

    it('leaves the empty pages before the first template empty', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27')
      replaceText(await openTemplate(user), 'v1')
      await user.click(screen.getByRole('button', { name: 'Choose the week to apply from' }))
      await user.click(screen.getByRole('button', { name: 'Next month' }))
      await user.click(screen.getByRole('button', { name: /^Week 46,/ }))
      await user.click(screen.getByRole('button', { name: 'Save and apply from week 46' }))
      await saved()
      await backToPlanner(user)

      expect(editorText(await editor('Week 44'))).toBe('')
      await act(() => router.navigate('/day/2026-11-10'))
      expect(editorText(await editor('Week 46'))).toBe('v1')
    })

    it('reaches a week page written before the week start changed', async () => {
      // Written when weeks started on Monday; with Sunday weeks it shows in the week of Oct 25.
      await api.saveTemplate('week', 'v1', 0)
      await writePage('week', '2026-10-26', 'v1', 1)
      await api.saveSettings({ ...DEFAULT_SETTINGS, weekRule: US_WEEK })
      const { user } = renderApp(server, '/day/2026-10-27')

      replaceText(await openTemplate(user), 'v2')
      await user.click(saveButton())

      await waitFor(async () => {
        expect(await api.getNote('week', '2026-10-26')).toMatchObject({ content: 'v2' })
      })
    })
  })

  it('lists the pages whose own changes clash with the template change, to decide each one', async () => {
    const squat = '| Squat | [ ] | [ ] |'
    await api.saveTemplate('week', V1, 0)
    await writePage('week', '2026-10-26', V1.replace(squat, '| Squat | [x] | [ ] |'), 1)
    await writePage('week', '2026-11-02', V1.replace(squat, '| Squat | [ ] | [x] |'), 1)
    await writePage('week', '2026-11-09', V1, 1)
    const { user } = renderApp(server, '/day/2026-10-26')

    replaceText(await openTemplate(user), V1.replace(squat, '| Front squat | [ ] | [ ] |'))
    await user.click(saveButton())

    const list = await screen.findByRole('region', { name: '2 pages need a decision' })
    const week44 = within(list).getByRole('group', { name: /Week 44/ })
    await user.click(within(week44).getByRole('radio', { name: /Keep the template’s version/ }))
    await user.click(within(week44).getByRole('button', { name: 'Save' }))
    const week45 = within(list).getByRole('group', { name: /Week 45/ })
    await user.click(within(week45).getByRole('button', { name: 'Leave this page as it is' }))

    await saved()
    await backToPlanner(user)
    expect(await api.getNote('week', '2026-10-26')).toMatchObject({
      content: V1.replace(squat, '| Front squat | [ ] | [ ] |'),
      templateRevision: 2,
    })
    expect(await api.getNote('week', '2026-11-02')).toMatchObject({
      content: V1.replace(squat, '| Squat | [ ] | [x] |'),
      templateRevision: 1,
    })
    expect(await api.getNote('week', '2026-11-09')).toMatchObject({
      content: V1.replace(squat, '| Front squat | [ ] | [ ] |'),
      templateRevision: 2,
    })
    await waitFor(async () => {
      expect(editorText(await editor('Week 44'))).toBe(
        V1.replace(squat, '| Front squat | [ ] | [ ] |'),
      )
    })
  })

  it('says it is saved when a page is decided while another is still being saved', async () => {
    const squat = '| Squat | [ ] | [ ] |'
    await api.saveTemplate('week', V1, 0)
    await writePage('week', '2026-10-26', V1.replace(squat, '| Squat | [x] | [ ] |'), 1)
    await writePage('week', '2026-11-02', V1.replace(squat, '| Squat | [ ] | [x] |'), 1)
    const { fetch } = server
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let holding = false
    server.fetch = async (input, init) => {
      if (holding && init?.method === 'PUT') await held
      return fetch(input, init)
    }
    const { user } = renderApp(server, '/day/2026-10-26')
    replaceText(await openTemplate(user), V1.replace(squat, '| Front squat | [ ] | [ ] |'))
    await user.click(saveButton())
    const week44 = await screen.findByRole('group', { name: /Week 44/ })

    holding = true
    await user.click(within(week44).getByRole('button', { name: 'Save' }))
    const week45 = screen.getByRole('group', { name: /Week 45/ })
    await user.click(within(week45).getByRole('button', { name: 'Leave this page as it is' }))
    await act(() => {
      release()
      return Promise.resolve()
    })

    expect(await saved()).toBeInTheDocument()
  })

  it('asks how to combine the template when it was changed elsewhere meanwhile', async () => {
    await api.saveTemplate('week', V1, 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const template = await openTemplate(user)
    await api.saveTemplate('week', V1.replace('## Objectives', '## Goals'), 1) // the phone

    replaceText(template, V1.replace('## Objectives', '## Aims'))
    await user.click(saveButton())
    const conflict = await screen.findByRole('group', { name: 'The template changed elsewhere' })
    // The template keeps its own words, and has no count of pages' choices.
    expect(conflict).toHaveTextContent(
      'Another device saved changes to the same lines of the template. Choose what to keep.',
    )
    expect(within(conflict).getByRole('button', { name: 'Discard my version' })).toBeVisible()
    expect(within(conflict).queryByRole('button', { name: 'Save page' })).not.toBeInTheDocument()
    expect(conflict).not.toHaveTextContent('to make on this page')
    await user.click(within(conflict).getByRole('button', { name: 'Save' }))

    await waitFor(async () => {
      expect(await api.template('week')).toMatchObject({
        revision: 3,
        content: V1.replace('## Objectives', '## Aims\n## Goals'),
      })
    })
  })

  it('keeps the planner where it is meanwhile: shortcuts do not move to another day', async () => {
    const { user, router } = renderApp(server, '/day/2026-10-27')
    await openTemplate(user, 'day')

    await user.keyboard(NEXT_DAY)

    expect(router.state.location.pathname).toBe('/day/2026-10-27/settings/templates')
  })

  describe('where it is offered', () => {
    it('is in Settings, on the day template first, with a switch for the week one', async () => {
      const { user } = renderApp(server, '/day/2026-10-27')
      await openTemplates(user)
      const page = screen.getByRole('main')
      expect(within(page).getByRole('heading', { name: 'Templates' })).toBeInTheDocument()

      expect(await editor('Day template')).toBeInTheDocument()

      expect(within(page).getByRole('button', { name: 'Day' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      expect(within(page).getByRole('button', { name: 'Week' })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
      expect(screen.queryByRole('textbox', { name: 'Week template' })).not.toBeInTheDocument()
    })

    it('opens the week template from the command palette', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27')
      await screen.findByRole('textbox', { name: 'Week 44' })

      await runCommand(user, 'edit week template')

      expect(await editor('Week template')).toHaveFocus()
      expect(router.state.location.pathname).toBe('/day/2026-10-27/settings/templates/week')
      expect(saveButton()).toBeInTheDocument()
    })

    it('opens the day template from the command palette, to apply from the day', async () => {
      const { user, router } = renderApp(server, '/day/2026-10-27')
      await screen.findByRole('textbox', { name: 'Week 44' })

      await runCommand(user, 'edit day template')

      expect(await editor('Day template')).toHaveFocus()
      expect(router.state.location.pathname).toBe('/day/2026-10-27/settings/templates/day')
      expect(saveButton('Oct 27, 2026')).toBeInTheDocument()
    })

    it('leaves the focus on the link of the category when chosen there', async () => {
      const { user } = renderApp(server, '/day/2026-10-27')
      await openTemplates(user)
      await editor('Day template')

      expect(screen.getByRole('link', { name: 'Templates' })).toHaveFocus()
    })

    it('is not on the pages', async () => {
      renderApp(server, '/day/2026-10-27')
      await screen.findByRole('textbox', { name: 'Week 44' })

      expect(screen.queryByRole('button', { name: /template/ })).not.toBeInTheDocument()
    })

    it('is offered for both kinds even when the layout shows no page of one', async () => {
      const dayOnly = {
        type: 'panel',
        id: 'day',
        panel: { type: 'note', kind: 'day', offset: 0 },
      } as const
      await api.saveSettings(settingsWithLayout(dayOnly))
      const { user } = renderApp(server, '/day/2026-10-27')

      await openTemplate(user)

      expect(saveButton()).toBeInTheDocument()
    })
  })
})
