import { ROOT_NOTE, layoutOf, type LayoutNode } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const key = (n: number) => `3f2a0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const APPS = key(1)
const PLAN = key(2)
const IDEAS = key(3)
const HOME = key(4)
const OTHER_PLAN = key(5)
const DAY = 'Monday, October 26, 2026'
const PALETTE = '{Meta>}k{/Meta}'
const FAILED = 'The note could not be moved.'

const dayAndNotes: LayoutNode = {
  type: 'split',
  id: 'both',
  direction: 'row',
  children: [
    {
      node: { type: 'panel', id: 'day', panel: { type: 'note', kind: 'day', offset: 0 } },
      size: 1,
    },
    { node: { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }, size: 1 },
  ],
}

describe('moving a note', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  let layoutId: string

  beforeEach(async () => {
    let made = 0
    server = await startTestServer({
      now: () => new Date(Date.parse('2026-10-26T09:00:00Z') + 1000 * made++),
    })
    await server.signup()
    api = new Api(server.fetch)
    const settings = settingsWithLayout(layoutOf(dayAndNotes))
    layoutId = settings.layouts.active.desktop
    await api.saveSettings(settings)
    // Notes / Apps / Plan / Ideas, and Notes / Home / Plan
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.createNote({ key: IDEAS, title: 'Ideas', parentKey: PLAN })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.createNote({ key: OTHER_PLAN, title: 'Plan', parentKey: HOME })
  })

  afterEach(async () => {
    // First: an app still on screen would remember its open notes for the next test.
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  const browser = () => {
    const found = document.querySelector<HTMLElement>('[data-page-kind="note"]')
    if (found === null) throw new Error('No notes browser on screen')
    return found
  }
  const open = async (at: string, title: string) => {
    localStorage.setItem('agendina.notes', JSON.stringify({ [layoutId]: at }))
    const view = renderApp(server, '/day/2026-10-26')
    await text(DAY)
    await text(title)
    return view
  }
  type User = Awaited<ReturnType<typeof open>>['user']
  const more = () => within(browser()).queryByRole('button', { name: 'More for this note' })
  const menu = () => screen.queryByRole('menu', { name: 'More for this note' })
  const dialog = () => screen.queryByRole('dialog')
  const inDialog = () => within(screen.getByRole('dialog'))
  const row = (name: string) => inDialog().getByRole('treeitem', { name })
  const go = () => inDialog().getByRole('button', { name: /^Move/ })
  const path = () =>
    within(within(browser()).getByRole('navigation', { name: 'Where this note is' }))
      .getAllByRole('button')
      .map((button) => button.textContent)
  /** Opens the dialog from the "…" menu of the note on show. */
  const startMoving = async (user: User) => {
    const button = more()
    if (button === null) throw new Error('No menu')
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: 'Move to…' }))
    await inDialog().findByRole('tree', { name: 'Notes' })
  }
  const news = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })
  const parentOf = async (note: string) => (await api.getNote('note', note))?.parentKey
  const listed = () =>
    within(screen.getByRole('dialog', { name: 'Commands' }))
      .queryAllByRole('option')
      .map((option) => option.textContent)

  describe('the "…" menu', () => {
    it('is not there for "Notes", which cannot be moved', async () => {
      await open(ROOT_NOTE, 'Notes')

      expect(more()).not.toBeInTheDocument()
    })

    it('opens by keyboard and gives the focus back with Escape', async () => {
      const { user } = await open(PLAN, 'Plan')
      act(() => more()?.focus())

      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('menuitem', { name: 'Move to…' })).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('menuitem', { name: 'Delete…' })).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('menuitem', { name: 'Move to…' })).toHaveFocus()
      await user.keyboard('{Escape}')

      expect(menu()).not.toBeInTheDocument()
      expect(more()).toHaveFocus()

      await user.keyboard('{Enter}{Enter}')
      expect(screen.getByRole('dialog', { name: 'Move “Plan”' })).toBeVisible()
    })

    it('does not open for a note that is still being made', async () => {
      const { user } = await open(PLAN, 'Plan')
      const post = holdRequests(server, /^POST /)
      await user.click(within(browser()).getByRole('button', { name: 'New note here' }))
      await waitFor(() => {
        expect(browser()).toHaveAccessibleName('Untitled')
      })

      const button = more()
      expect(button).toHaveAttribute('aria-disabled', 'true')
      if (button !== null) await user.click(button)
      expect(menu()).not.toBeInTheDocument()

      await post.release()
      await waitFor(() => {
        expect(more()).not.toHaveAttribute('aria-disabled')
      })
    })
  })

  describe('the dialog', () => {
    it('starts at the note, with where it is and what is in it refused', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)

      expect(inDialog().getByRole('heading', { name: 'Move “Plan”' })).toBeVisible()
      expect(row('Apps')).toHaveAttribute('aria-disabled', 'true')
      expect(row('Apps')).toHaveAccessibleDescription('Here now')
      expect(row('Plan')).toHaveFocus()
      expect(row('Plan')).toHaveAccessibleDescription('Being moved')
      await user.keyboard('{ArrowRight}{ArrowRight}')
      expect(row('Ideas')).toHaveFocus()
      expect(row('Ideas')).toHaveAttribute('aria-disabled', 'true')
      expect(row('Notes')).not.toHaveAttribute('aria-disabled')
      expect(row('Home')).not.toHaveAttribute('aria-disabled')
    })

    it('names the place on its button, which does nothing before there is one', async () => {
      const { user } = await open(PLAN, 'Plan')
      const patch = holdRequests(server, /^PATCH /)
      await startMoving(user)
      expect(go()).toHaveTextContent(/^Move$/)
      expect(go()).toHaveAttribute('aria-disabled', 'true')

      await user.click(go())
      expect(patch.count()).toBe(0)
      await user.click(row('Home'))

      expect(go()).toHaveTextContent('Move to Home')
      expect(go()).not.toHaveAttribute('aria-disabled')
    })

    it('keeps the keyboard, which works nothing behind it', async () => {
      const { user, router } = await open(PLAN, 'Plan')
      await startMoving(user)

      await user.tab()
      expect(inDialog().getByRole('button', { name: 'Cancel' })).toHaveFocus()
      await user.tab()
      expect(go()).toHaveFocus()
      await user.tab()
      expect(row('Plan')).toHaveFocus()
      await user.tab({ shift: true })
      expect(go()).toHaveFocus()

      await user.keyboard('{Meta>}{Shift>}[Period]{/Shift}{/Meta}')
      await user.keyboard(PALETTE)
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      expect(screen.queryByRole('dialog', { name: 'Commands' })).not.toBeInTheDocument()
    })

    it('keeps the focus with a press on its text or beside it', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      expect(row('Plan')).toHaveFocus()

      await user.click(inDialog().getByRole('heading'))
      expect(row('Plan')).toHaveFocus()
      const beside = dialog()?.parentElement
      if (beside == null) throw new Error('No backdrop')
      await user.click(beside)

      expect(row('Plan')).toHaveFocus()
      await user.keyboard('{ArrowUp}')
      expect(row('Apps')).toHaveFocus()
    })

    it.each(['{Escape}', 'Cancel'])('closes with %s and moves nothing', async (how) => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      await user.click(row('Home'))

      if (how === 'Cancel') await user.click(inDialog().getByRole('button', { name: how }))
      else await user.keyboard(how)

      expect(dialog()).not.toBeInTheDocument()
      expect(more()).toHaveFocus()
      expect(await parentOf(PLAN)).toBe(APPS)
    })
  })

  it('moves the note at once, on show with its new path, by keyboard alone', async () => {
    const { user } = await open(PLAN, 'Plan')
    expect(path()).toEqual(['Notes', 'Apps'])
    await startMoving(user)

    await user.keyboard('home{Enter}{Tab}{Tab}{Enter}')

    await waitFor(() => {
      expect(dialog()).not.toBeInTheDocument()
    })
    expect(more()).toHaveFocus()
    expect(path()).toEqual(['Notes', 'Home'])
    expect(await text('Plan')).toBeVisible()
    expect(await parentOf(PLAN)).toBe(HOME)

    // The cards of both places.
    await user.click(within(browser()).getByRole('button', { name: 'Home' }))
    await text('Home')
    await waitFor(() => {
      expect(within(browser()).getAllByRole('button', { name: /^Plan/ })).toHaveLength(2)
    })
    await user.click(within(browser()).getByRole('button', { name: 'Notes' }))
    await user.click(await within(browser()).findByRole('button', { name: /^Apps/ }))
    await text('Apps')
    expect(within(browser()).queryByRole('button', { name: /^Plan/ })).not.toBeInTheDocument()
  })

  it('moves to the top', async () => {
    const { user } = await open(PLAN, 'Plan')
    await startMoving(user)
    await user.click(row('Notes'))

    await user.click(inDialog().getByRole('button', { name: 'Move to Notes' }))

    await waitFor(async () => {
      expect(await parentOf(PLAN)).toBe(ROOT_NOTE)
    })
    expect(path()).toEqual(['Notes'])
  })

  it('tells two notes with one title apart by their place', async () => {
    const { user } = await open(IDEAS, 'Ideas')
    await startMoving(user)
    await user.click(inDialog().getByRole('button', { name: 'Open Home' }))
    const plans = inDialog().getAllByRole('treeitem', { name: 'Plan' })
    expect(plans).toHaveLength(2)
    const [here, there] = plans as [HTMLElement, HTMLElement]
    expect(here).toHaveAccessibleDescription('Here now')

    await user.click(there)
    await user.click(go())

    await waitFor(async () => {
      expect(await parentOf(IDEAS)).toBe(OTHER_PLAN)
    })
  })

  it('keeps text typed just before, without a conflict', async () => {
    const { user } = await open(PLAN, 'Plan')
    replaceText(await text('Plan'), 'Typed just now')
    await startMoving(user)
    await user.click(row('Home'))
    await user.click(go())

    await waitFor(async () => {
      expect(await api.getNote('note', PLAN)).toMatchObject({
        content: 'Typed just now',
        parentKey: HOME,
      })
    })
    expect(editorText(await text('Plan'))).toBe('Typed just now')
    expect(browser().querySelector('.conflict')).toBeNull()
  })

  describe('that fails', () => {
    it('without a connection says so and can be tried again', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      await user.click(row('Home'))
      server.setOffline(true)

      await user.click(go())

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      expect(go()).toHaveFocus()
      expect(path()).toEqual(['Notes', 'Apps'])

      server.setOffline(false)
      await user.click(go())
      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      expect(await parentOf(PLAN)).toBe(HOME)
    })

    it('as the place was deleted meanwhile says so, and offers the place no longer', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      await user.click(row('Home'))
      await api.deleteNotes(HOME, 2)

      await user.click(go())

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      await waitFor(() => {
        expect(inDialog().queryByRole('treeitem', { name: 'Home' })).not.toBeInTheDocument()
      })
      expect(go()).toHaveAttribute('aria-disabled', 'true')
      expect(await parentOf(PLAN)).toBe(APPS)
    })
  })

  it('sends one request for two presses', async () => {
    const { user } = await open(PLAN, 'Plan')
    const patch = holdRequests(server, /^PATCH /)
    await startMoving(user)
    await user.click(row('Home'))

    await user.click(go())
    await user.click(go())

    expect(patch.count()).toBe(1)
    await patch.release()
    await waitFor(() => {
      expect(dialog()).not.toBeInTheDocument()
    })
  })

  it('can be closed while under way, and leaves a dialog opened after it alone', async () => {
    const { user } = await open(PLAN, 'Plan')
    const patch = holdRequests(server, /^PATCH /)
    await startMoving(user)
    await user.click(row('Home'))
    await user.click(go())
    await user.keyboard('{Escape}')
    expect(dialog()).not.toBeInTheDocument()

    await startMoving(user)
    await patch.release()

    await waitFor(() => {
      expect(row('Home')).toHaveAccessibleDescription('Here now')
    })
    expect(dialog()).toBeVisible()
    expect(path()).toEqual(['Notes', 'Home'])
  })

  describe('while under way', () => {
    const HELD = /^PATCH /
    /** The dialog with Home chosen, and "Move to Home" pressed. */
    const underWay = async (what: 'request' | 'answer' = 'request') => {
      const { user } = await open(PLAN, 'Plan')
      const patch = holdRequests(server, HELD, what)
      await startMoving(user)
      await user.click(row('Home'))
      await user.click(go())
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })
      return { user, patch }
    }

    it('shows it on the button, which keeps the focus and its words', async () => {
      const { patch } = await underWay()

      expect(go()).toHaveAttribute('aria-disabled', 'true')
      expect(go()).toHaveAttribute('aria-busy', 'true')
      expect(go()).toHaveTextContent('Move to Home')
      expect(go()).toHaveFocus()
      expect(inDialog().getByRole('tree')).toHaveAttribute('aria-disabled', 'true')

      await patch.release()
      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
    })

    it.each(['click', 'key'])(
      'takes no other place by %s, and goes on to the first',
      async (how) => {
        const { user, patch } = await underWay()

        if (how === 'click') await user.click(row('Notes'))
        else {
          await user.tab()
          await user.keyboard('{Home}{Enter} ')
        }
        expect(row('Notes')).toHaveFocus()
        expect(row('Notes')).toHaveAttribute('aria-selected', 'false')
        expect(row('Home')).toHaveAttribute('aria-selected', 'true')
        expect(go()).toHaveTextContent('Move to Home')
        await user.click(go())
        expect(patch.count()).toBe(1)

        await patch.release()
        await waitFor(() => {
          expect(dialog()).not.toBeInTheDocument()
        })
        expect(await parentOf(PLAN)).toBe(HOME)
      },
    )

    it('keeps the place on the button when the news of the move comes before its answer', async () => {
      const { patch } = await underWay('answer')
      await news()
      await waitFor(() => {
        expect(row('Home')).toHaveAccessibleDescription('Here now')
      })

      expect(go()).toHaveTextContent('Move to Home')
      expect(go()).toHaveAttribute('aria-busy', 'true')

      await patch.release()
      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
    })

    it('lets another place be chosen once it has failed', async () => {
      const { user, patch } = await underWay()
      await patch.fail()
      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      expect(go()).not.toHaveAttribute('aria-busy')
      expect(go()).toHaveFocus()

      await user.click(row('Notes'))
      await user.click(inDialog().getByRole('button', { name: 'Move to Notes' }))

      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      expect(await parentOf(PLAN)).toBe(ROOT_NOTE)
    })
  })

  describe('whose answer is lost', () => {
    it('closes as after a success when the note is in the place asked for', async () => {
      const { user } = await open(PLAN, 'Plan')
      const patch = holdRequests(server, /^PATCH /, 'answer')
      await startMoving(user)
      await user.click(row('Home'))
      await user.click(go())
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })

      await patch.fail()

      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      expect(more()).toHaveFocus()
      expect(path()).toEqual(['Notes', 'Home'])
    })

    it('does so too when the notes can only be read again later', async () => {
      const { user } = await open(PLAN, 'Plan')
      const patch = holdRequests(server, /^PATCH /, 'answer')
      await startMoving(user)
      await user.click(row('Home'))
      await user.click(go())
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })
      server.setOffline(true)
      await patch.fail()
      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)

      server.setOffline(false)
      await news()

      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      expect(path()).toEqual(['Notes', 'Home'])
    })
  })

  it('says that it failed when the notes cannot be read again in time', async () => {
    const { user } = await open(PLAN, 'Plan')
    await startMoving(user)
    await user.click(row('Home'))
    const patch = holdRequests(server, /^PATCH /)
    await user.click(go())
    await waitFor(() => {
      expect(patch.count()).toBe(1)
    })
    const tree = holdRequests(server, /^GET \/api\/notes\/tree$/)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      await patch.fail()
      await act(() => vi.advanceTimersByTimeAsync(5000))
      expect(inDialog().queryByRole('alert')).not.toBeInTheDocument()

      await act(() => vi.advanceTimersByTimeAsync(5000))

      expect(inDialog().getByRole('alert')).toHaveTextContent(FAILED)
      expect(go()).not.toHaveAttribute('aria-busy')
    } finally {
      vi.useRealTimers()
    }
    await tree.release()
  })

  it('gives up when no answer comes in time, and does not move the note after all', async () => {
    const { user } = await open(PLAN, 'Plan')
    await startMoving(user)
    await user.click(row('Home'))
    const patch = holdRequests(server, /^PATCH /)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      await user.click(go())
      await waitFor(() => {
        expect(patch.count()).toBe(1)
      })
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
    } finally {
      vi.useRealTimers()
    }

    await patch.release()

    expect(await parentOf(PLAN)).toBe(APPS)
  })

  describe('while the notes change elsewhere', () => {
    it('follows the tree, and drops a chosen place that is gone', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      await user.click(row('Home'))
      await api.updateNote(HOME, { title: 'House' })
      await news()
      expect(await inDialog().findByRole('button', { name: 'Move to House' })).toBeVisible()

      await api.deleteNotes(HOME, 2)
      await news()

      await waitFor(() => {
        expect(inDialog().queryByRole('treeitem', { name: 'House' })).not.toBeInTheDocument()
      })
      expect(go()).toHaveTextContent(/^Move$/)
      expect(go()).toHaveAttribute('aria-disabled', 'true')
    })

    it('drops a chosen place that is now inside the note', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)
      await user.click(row('Home'))

      await api.updateNote(HOME, { parentKey: PLAN })
      await news()

      await waitFor(() => {
        expect(go()).toHaveAttribute('aria-disabled', 'true')
      })
    })

    it('closes when the note itself is gone, with the focus in the panel', async () => {
      const { user } = await open(PLAN, 'Plan')
      await startMoving(user)

      await api.deleteNotes(PLAN, 2)
      await news()

      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      await text('Apps')
      expect(browser()).toHaveFocus()
    })
  })

  it('closes when the browser goes back', async () => {
    const { user, router } = await open(APPS, 'Apps')
    await user.click(await within(browser()).findByRole('button', { name: /^Plan/ }))
    await text('Plan')
    await startMoving(user)

    await act(() => router.navigate(-1))

    expect(dialog()).not.toBeInTheDocument()
    await text('Apps')
    await waitFor(() => {
      expect(browser()).toContainElement(document.activeElement as HTMLElement)
    })
  })

  it('closes when the browser goes back to another day, with the note still on show', async () => {
    const { user, router } = await open(PLAN, 'Plan')
    await user.click(screen.getByRole('link', { name: /^Tue/ }))
    await text('Tuesday, October 27, 2026')
    await startMoving(user)

    await act(() => router.navigate(-1))

    expect(dialog()).not.toBeInTheDocument()
    expect(browser()).toHaveAccessibleName('Plan')
    expect(more()).toHaveFocus()
  })

  describe('from the palette', () => {
    const offered = async (user: User) => {
      await user.keyboard(PALETTE)
      const found = listed().includes('Move to…')
      await user.keyboard('{Escape}')
      return found
    }

    it('is offered in a note that is not "Notes", by title or text', async () => {
      const { user } = await open(PLAN, 'Plan')
      expect(await offered(user)).toBe(false)

      placeCursor(await text(DAY), 0)
      expect(await offered(user)).toBe(false)
      await user.click(await text('Title'))
      expect(await offered(user)).toBe(true)
      placeCursor(await text('Plan'), 0)
      expect(await offered(user)).toBe(true)

      await user.click(within(browser()).getByRole('button', { name: 'Notes' }))
      placeCursor(await text('Notes'), 0)
      expect(await offered(user)).toBe(false)
    })

    it.each(['Title', 'Plan'])('moves the note, and gives the cursor back to %s', async (name) => {
      const { user } = await open(PLAN, 'Plan')
      const field = await text(name)
      if (name === 'Title') await user.click(field)
      else placeCursor(field, 0)
      await user.keyboard(PALETTE)
      await user.keyboard('move to{Enter}')
      await user.click(row('Home'))

      await user.click(go())

      await waitFor(() => {
        expect(dialog()).not.toBeInTheDocument()
      })
      expect(field).toHaveFocus()
      expect(path()).toEqual(['Notes', 'Home'])
    })

    it('by touch leaves the on-screen keyboard down', async () => {
      const { user } = await open(PLAN, 'Plan')
      placeCursor(await text('Plan'), 0)
      await user.keyboard(PALETTE)
      await user.keyboard('move to{Enter}')

      tap(inDialog().getByRole('button', { name: 'Cancel' }))
      await act(rest)

      expect(dialog()).not.toBeInTheDocument()
      expect(browser()).toHaveFocus()
    })
  })

  it('goes back to the menu button where a click does not focus, as in Safari', async () => {
    await open(PLAN, 'Plan')
    const button = more()
    if (button === null) throw new Error('No menu')

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }))
    fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }))

    expect(button).toHaveFocus()
  })
})
