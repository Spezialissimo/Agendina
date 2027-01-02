import {
  ROOT_NOTE,
  activeLayout,
  layoutOf,
  type Drawers,
  type Layout,
  type LayoutNode,
} from '@agendina/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { PageFocus, PageFocusContext } from '../planner/pageFocus.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { LayoutEditor } from './LayoutEditor.tsx'
import { useLayoutDraft } from './useLayoutDraft.ts'

const key = (n: number) => `3f2a0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const APPS = key(1)
const PLAN = key(2)
const HOME = key(3)

const dated = (id: string, kind: 'day' | 'week', offset = 0): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})
const pin = (id: string, noteKey: string): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'pinnedNote', noteKey },
})
const beside = (...nodes: LayoutNode[]): LayoutNode => ({
  type: 'split',
  id: 'pages',
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 / nodes.length })),
})
const DAY = dated('day', 'day')

const TREE = /^GET \/api\/notes\/tree/

describe('a pinned note in the layout editor', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    let made = 0
    server = await startTestServer({
      now: () => new Date(Date.parse('2026-10-26T09:00:00Z') + 1000 * made++),
    })
    await server.signup()
    api = new Api(server.fetch)
    // Notes / Apps / Plan, and Notes / Home
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.saveNote('note', PLAN, 'Ship it in May', 1)
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
  })

  afterEach(async () => {
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const use = (main: LayoutNode, drawers: Drawers = {}) =>
    api.saveSettings(settingsWithLayout(layoutOf(main, drawers)))
  /** Opens the editor on the layout in use. */
  const edit = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    await view.user.click(await screen.findByRole('button', { name: 'Settings' }))
    await view.user.click(screen.getByRole('link', { name: 'Layout' }))
    const card = screen.getByText('Applied').closest('li') as HTMLElement
    await view.user.click(within(card).getByRole('button', { name: /^(Edit|Duplicate and edit) / }))
    await screen.findByRole('region', { name: 'Layout' })
    return view
  }
  type User = ReturnType<typeof renderApp>['user']

  const panel = (id: string) => {
    const found = document.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)
    if (found === null) throw new Error(`No panel "${id}"`)
    return found
  }
  const select = (user: User, id: string) =>
    user.click(panel(id).querySelector('[data-focus="frame"]') as HTMLElement)
  /** Opens the list of what panel `id` can show; the choice "Pinned note" of it. */
  const pinnedChoice = async (user: User, id: string) => {
    await select(user, id)
    await user.click(within(panel(id)).getByRole('button', { name: /^Page shows/ }))
    return screen.getByRole('option', { name: 'Pinned note' })
  }
  /** The button that says which note is pinned, and opens the tree. */
  const noteButton = (id: string) =>
    within(panel(id)).getByRole('button', { name: /^Choose a note$|another$/ })
  const nameOf = (id: string) =>
    noteButton(id).getAttribute('aria-label') ?? noteButton(id).textContent
  const dialog = () => screen.queryByRole('dialog', { name: 'Choose the pinned note' })
  const row = (name: string) => within(dialog() as HTMLElement).getByRole('treeitem', { name })
  const title = (id: string) => panel(id).querySelector('h2')?.textContent
  /** Selects panel `id` and opens its tree. */
  const openTree = async (user: User, id: string) => {
    await select(user, id)
    await waitFor(() => {
      expect(nameOf(id)).toMatch(/another$/)
    })
    await user.click(noteButton(id))
  }
  const saved = async () => activeLayout((await api.settings()).layouts, 'desktop').layout
  const save = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Save layout' }))
    await screen.findByRole('link', { name: 'Back to planner' })
  }
  /** The tab hears of what another device did. */
  const news = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })

  describe('choosing to pin one', () => {
    it('is the last choice, with its line of explanation, and starts on "Notes"', async () => {
      const { user } = await edit()
      const choice = await pinnedChoice(user, 'week')
      expect(screen.getAllByRole('option').at(-1)).toBe(choice)
      expect(choice).toHaveAccessibleDescription('Always the same note')

      await user.click(choice)

      expect(within(panel('week')).getByRole('button', { name: /^Page shows/ })).toHaveFocus()
      expect(nameOf('week')).toBe('Pinned note: Notes. Choose another')
      expect(noteButton('week')).toHaveTextContent(/^Notes$/)
      expect(title('week')).toBe('Notes')
      expect(within(panel('week')).getByText('Pinned')).toBeInTheDocument()

      // A copy of the preset, which never changes.
      await save(user)
      expect((await saved()).main).toMatchObject({
        children: [{ node: pin('week', ROOT_NOTE) }, { node: DAY }],
      })
    })

    it('starts on the first note that no other panel has pinned, in any area', async () => {
      await use(beside(dated('week', 'week'), DAY, pin('a', ROOT_NOTE)), {
        left: { node: pin('b', APPS), size: 0.3, closeOnBlur: false },
      })
      const { user } = await edit()
      await waitFor(() => {
        expect(title('b')).toBe('Apps')
      })

      await user.click(await pinnedChoice(user, 'week'))

      // The notes directly in "Notes" before those further in.
      expect(nameOf('week')).toBe('Pinned note: Home. Choose another')
    })

    it('cannot be chosen when every note is pinned already, nor for the only page to write in', async () => {
      await use(
        beside(
          dated('week', 'week'),
          DAY,
          pin('a', ROOT_NOTE),
          pin('b', APPS),
          pin('c', HOME),
          pin('d', PLAN),
        ),
      )
      const { user } = await edit()
      await waitFor(() => {
        expect(title('d')).toBe('Plan')
      })

      expect(await pinnedChoice(user, 'week')).toHaveAttribute('aria-disabled', 'true')
      await user.keyboard('{Escape}')
      await user.click(within(panel('week')).getByRole('button', { name: 'Remove' }))
      await select(user, 'd')
      await user.click(within(panel('d')).getByRole('button', { name: 'Remove' }))
      expect(await pinnedChoice(user, 'day')).toHaveAttribute('aria-disabled', 'true')
    })

    it('keeps its note when it is chosen again', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()

      const choice = await pinnedChoice(user, 'p')
      expect(choice).toHaveAttribute('aria-selected', 'true')
      await user.click(choice)

      await waitFor(() => {
        expect(nameOf('p')).toBe('Pinned note: Plan. Choose another')
      })
    })

    it('changes nothing when the editor is cancelled', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const before = await saved()
      const { user } = await edit()
      await openTree(user, 'p')
      await user.click(row('Home'))
      expect(title('p')).toBe('Home')

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      await screen.findByRole('link', { name: 'Back to planner' })
      expect(await saved()).toEqual(before)
    })
  })

  describe('the tree', () => {
    it('chooses another note, with a click', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')
      expect(noteButton('p')).toHaveAttribute('aria-expanded', 'true')
      expect(row('Plan')).toHaveFocus()
      expect(row('Plan')).toHaveAttribute('aria-selected', 'true')

      await user.click(row('Home'))

      expect(dialog()).not.toBeInTheDocument()
      expect(noteButton('p')).toHaveFocus()
      expect(nameOf('p')).toBe('Pinned note: Home. Choose another')
      expect(title('p')).toBe('Home')
      await save(user)
      expect((await saved()).main).toMatchObject({ children: [{ node: pin('p', HOME) }, {}] })
    })

    it('chooses by keyboard, and Escape closes it and nothing else', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')
      await user.keyboard('{ArrowDown}{Escape}')
      expect(dialog()).not.toBeInTheDocument()
      expect(noteButton('p')).toHaveFocus()
      expect(title('p')).toBe('Plan')
      expect(screen.getByRole('group', { name: /^Arrange with / })).toBeInTheDocument()

      await user.keyboard('{Enter}')
      expect(row('Plan')).toHaveFocus()
      await user.keyboard('{ArrowDown}{Enter}')

      expect(title('p')).toBe('Home')
      expect(noteButton('p')).toHaveFocus()
    })

    it('moves no page by a drag that starts in it', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')

      fireEvent.pointerDown(row('Home'), { button: 0, isPrimary: true, clientX: 50, clientY: 50 })
      fireEvent.pointerMove(window, { isPrimary: true, clientX: 700, clientY: 580 })

      expect(screen.queryByText(/^Moving /)).not.toBeInTheDocument()
      expect(dialog()).toBeInTheDocument()
    })

    it('does not offer a note that is pinned elsewhere', async () => {
      await use(beside(pin('p', PLAN), pin('q', HOME), DAY))
      const { user } = await edit()
      await openTree(user, 'p')
      expect(row('Home')).toHaveAttribute('aria-disabled', 'true')
      expect(row('Home')).toHaveAccessibleDescription('Pinned already')
      expect(row('Plan')).not.toHaveAttribute('aria-disabled')

      await user.click(row('Home'))

      expect(dialog()).toBeInTheDocument()
      expect(title('p')).toBe('Plan')
    })

    it('closes with its button, a press elsewhere, and when the focus goes on', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')
      await user.click(noteButton('p'))
      expect(dialog()).not.toBeInTheDocument()

      await user.click(noteButton('p'))
      fireEvent.pointerDown(document.body)
      expect(dialog()).not.toBeInTheDocument()

      await user.click(noteButton('p'))
      await user.tab()
      expect(dialog()).not.toBeInTheDocument()
      expect(within(panel('p')).getByRole('button', { name: 'Remove' })).toHaveFocus()
    })

    it('stays open while its parts are opened and closed', async () => {
      await use(beside(pin('p', HOME), DAY))
      const { user } = await edit()
      await openTree(user, 'p')

      await user.click(within(dialog() as HTMLElement).getByRole('button', { name: 'Open Apps' }))

      expect(row('Plan')).toBeInTheDocument()
      expect(title('p')).toBe('Home')
    })
  })

  describe('while the notes cannot be read', () => {
    it('waits for a tree that is slow, and has the focus go into it', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const tree = holdRequests(server, TREE)
      const { user } = await edit()
      await select(user, 'p')
      // Its title is known from the note itself.
      await waitFor(() => {
        expect(nameOf('p')).toBe('Pinned note: Plan. Choose another')
      })
      await user.click(noteButton('p'))
      expect(within(dialog() as HTMLElement).getByRole('status')).toHaveTextContent('Loading…')
      expect(dialog()).toHaveFocus()

      await tree.release()

      expect(row('Plan')).toHaveFocus()
    })

    it('says so, still pins "Notes", and can be closed', async () => {
      await use(beside(dated('week', 'week'), DAY))
      const real = server.fetch
      server.fetch = (input, init) =>
        TREE.test(`${init?.method ?? 'GET'} ${input}`)
          ? Promise.reject(new TypeError('Failed to fetch'))
          : real(input, init)
      const { user } = await edit()

      await user.click(await pinnedChoice(user, 'week'))
      expect(nameOf('week')).toBe('Pinned note: Notes. Choose another')
      await user.click(noteButton('week'))

      expect(
        await within(dialog() as HTMLElement).findByRole('alert', undefined, { timeout: 4000 }),
      ).toHaveTextContent('The notes could not be loaded.')
      await user.keyboard('{Escape}')
      expect(dialog()).not.toBeInTheDocument()
      expect(noteButton('week')).toHaveFocus()
    })

    it('does not take a note for deleted before that is known', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const all = holdRequests(server, /^GET \/api\/notes\/(tree|note\/)/)
      const { user } = await edit()
      await select(user, 'p')

      expect(noteButton('p')).toHaveTextContent('Choose a note')
      expect(screen.queryByText('This note was deleted')).not.toBeInTheDocument()

      await all.release()
      expect(nameOf('p')).toBe('Pinned note: Plan. Choose another')
    })
  })

  describe('while the notes change elsewhere', () => {
    it('shows the new title, and where the note is now', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')
      expect(row('Plan')).toHaveAttribute('aria-level', '3')

      await api.updateNote(PLAN, { title: 'The plan', parentKey: ROOT_NOTE })
      await news()

      expect(row('The plan')).toHaveAttribute('aria-level', '2')
      expect(title('p')).toBe('The plan')
      expect(nameOf('p')).toBe('Pinned note: The plan. Choose another')
    })

    it('says that the note was deleted, with the tree open, and another can be chosen', async () => {
      await use(beside(pin('p', PLAN), DAY))
      const { user } = await edit()
      await openTree(user, 'p')

      await api.deleteNotes(PLAN, 1)
      await news()

      expect(title('p')).toBe('This note was deleted')
      expect(within(panel('p')).getByText('Choose another one above.')).toBeInTheDocument()
      expect(noteButton('p')).toHaveAccessibleName('Choose a note')
      expect(within(dialog() as HTMLElement).queryByText('Plan')).not.toBeInTheDocument()
      expect(row('Notes')).toHaveFocus()

      await user.click(row('Apps'))
      expect(title('p')).toBe('Apps')
    })

    it('still opens and saves a layout whose pinned note is gone', async () => {
      await use(beside(pin('p', PLAN), DAY))
      await api.deleteNotes(PLAN, 1)
      const { user } = await edit()
      await waitFor(() => {
        expect(title('p')).toBe('This note was deleted')
      })
      // There is nothing "above" until the page has its controls.
      expect(within(panel('p')).queryByText('Choose another one above.')).not.toBeInTheDocument()

      await select(user, 'day')
      await user.click(within(panel('day')).getByRole('button', { name: 'Add a page below' }))
      await save(user)

      expect(JSON.stringify(await saved())).toContain(PLAN)
    })
  })

  it('tells several pinned notes apart by name, also on a bar', async () => {
    await use({
      ...(beside(pin('p', PLAN), pin('q', HOME), DAY) as Extract<LayoutNode, { type: 'split' }>),
      type: 'accordion',
    })
    await edit()

    expect(await screen.findByRole('group', { name: 'Pinned note: Plan panel' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Pinned note: Home' })).toHaveTextContent(
      'HomePinned note',
    )
  })

  it('is called "Pinned note" on a layout card', async () => {
    await use(beside(pin('p', PLAN), DAY))
    const { user } = renderApp(server, '/day/2026-10-26')
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('link', { name: 'Layout' }))

    const card = screen.getByText('Applied').closest('li') as HTMLElement
    const boxes = [...card.querySelectorAll('.layout-preview-page')]
    expect(boxes.map((box) => box.textContent)).toEqual(['Pinned note', 'Day'])
  })

  describe('opened to choose the note of one panel', () => {
    /** The editor on `layout`, as opened with `choosePinned`. */
    const openFor = async (layout: Layout, choosePinned: string) => {
      const { layouts, weekRule } = settingsWithLayout(layout)
      const active = activeLayout(layouts, 'desktop')
      function Planner() {
        const editing = useLocation().pathname.endsWith('/edit')
        const { draft, start, change, rename, close } = useLayoutDraft({
          routeDay: editing ? '2026-10-26' : undefined,
          currentDay: () => '2026-10-26',
          layouts,
          active,
          screen: 'desktop',
        })
        if (draft === undefined) {
          return (
            <button
              onClick={() => {
                start(active.id, { fromSettings: false, choosePinned })
              }}
            >
              Edit layout
            </button>
          )
        }
        return (
          <LayoutEditor
            draft={draft}
            focus="2026-10-26"
            weekRule={weekRule}
            onRename={rename}
            onChange={change}
            onSave={() => Promise.resolve(undefined)}
            onClose={close}
          />
        )
      }
      const router = createMemoryRouter([{ path: '*', element: <Planner /> }])
      const user = userEvent.setup()
      render(
        <AppProviders api={new Api(server.fetch)} now={() => new Date('2026-10-26T10:00:00')}>
          <PageFocusContext
            value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}
          >
            <RouterProvider router={router} />
          </PageFocusContext>
        </AppProviders>,
      )
      await user.click(screen.getByRole('button', { name: 'Edit layout' }))
      return user
    }

    it('has that panel selected, and "Choose a note" focused', async () => {
      await api.deleteNotes(PLAN, 1)
      const user = await openFor(layoutOf(beside(DAY, pin('p', PLAN))), 'p')

      await waitFor(() => {
        expect(title('p')).toBe('This note was deleted')
      })
      expect(noteButton('p')).toHaveAccessibleName('Choose a note')
      expect(noteButton('p')).toHaveFocus()

      await user.keyboard('{Enter}')
      expect(row('Notes')).toHaveFocus()
    })

    it('brings a panel in a closed part of an accordion on screen, where it stays', async () => {
      const parts: LayoutNode = {
        type: 'accordion',
        id: 'parts',
        direction: 'column',
        children: [DAY, pin('p', HOME)].map((node) => ({ node, size: 0.5 })),
      }
      const user = await openFor(layoutOf(parts), 'p')
      expect(noteButton('p')).toHaveFocus()

      await user.keyboard('{Escape}{Escape}')

      expect(panel('p')).not.toHaveAttribute('data-selected')
      expect(title('p')).toBe('Home')
    })

    it('has the focus on the editor when the panel is not there', async () => {
      await openFor(layoutOf(DAY), 'gone')

      expect(screen.getByRole('region', { name: 'Layout' })).toHaveFocus()
    })
  })
})
