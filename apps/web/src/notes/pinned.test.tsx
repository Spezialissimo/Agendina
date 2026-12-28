import { ROOT_NOTE, layoutOf, type Layout, type LayoutNode } from '@agendina/core'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, type InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { forgetUnsavedOpenChildren } from '../planner/openChildren.ts'
import { forgetOpenDrawers } from '../planner/openDrawers.ts'
import { PageFocus, PageFocusContext } from '../planner/pageFocus.ts'
import {
  editorText,
  placeCursor,
  replaceText,
  selectionOf,
  typeAtCursor,
  typeInto,
} from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes, OpenNotesContext } from './openNotes.ts'
import { PinnedNote } from './PinnedNote.tsx'
import { OpenPageContext } from './useOpenPage.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const HOME = '3f2a0000-0000-4000-8000-000000000003'
const STEP = '3f2a0000-0000-4000-8000-000000000004'

const DAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const DELETED = 'This note was deleted'
const NOT_CREATED = 'The note could not be created.'
const PLAN_EDGE = 'Back to Pinned note, Plan'

const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'
const DRAWERS = '{Meta>}[Backslash]{/Meta}'
const LEFT = '{Control>}{Shift>}[KeyH]{/Shift}{/Control}'
const RIGHT = '{Control>}{Shift>}[KeyL]{/Shift}{/Control}'

const day: LayoutNode = {
  type: 'panel',
  id: 'day',
  panel: { type: 'note', kind: 'day', offset: 0 },
}
const pin = (noteKey: string, id = 'pin'): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'pinnedNote', noteKey },
})
const browser: LayoutNode = { type: 'panel', id: 'browser', panel: { type: 'notesBrowser' } }
const group = (type: 'split' | 'accordion', ...nodes: LayoutNode[]): LayoutNode => ({
  type,
  id: `the-${type}`,
  direction: 'row',
  children: nodes.map((node) => ({ node, size: 1 })),
})
const beside = (...nodes: LayoutNode[]) => layoutOf(group('split', ...nodes))
const inDrawer = (node: LayoutNode, ...main: LayoutNode[]) =>
  layoutOf(group('split', ...main), { left: { node, size: 0.3, closeOnBlur: false } })

describe('a pinned note', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    const { fetch } = server
    api = new Api((input, init) => fetch(input, init))
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.createNote({ key: STEP, title: 'Step', parentKey: PLAN })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.saveNote('note', PLAN, `to [Home](/note/${HOME}), [Plan](/note/${PLAN})\n\nmine`, 1, {
      links: [{ kind: 'note', key: HOME }],
    })
    await api.saveNote('note', HOME, `to [Plan](/note/${PLAN})\n\nmine`, 1, {
      links: [{ kind: 'note', key: PLAN }],
    })
    await api.saveNote(
      'day',
      '2026-10-26',
      `[Plan](/note/${PLAN}), [Home](/note/${HOME})\n\nplain`,
      0,
      { links: [{ kind: 'note', key: PLAN }] },
    )
  })

  afterEach(async () => {
    cleanup()
    // What is still on its way, as a save on leaving, finds the server.
    await rest()
    localStorage.clear()
    forgetOpenNotes()
    forgetUnsavedOpenChildren()
    await server.close()
  })

  /** Shows `layout`, with its browser on note `at`. */
  const open = async (
    layout: Layout,
    { at, path = '/day/2026-10-26' }: { at?: string; path?: string | InitialEntry[] } = {},
  ) => {
    const settings = settingsWithLayout(layout)
    const { desktop } = settings.layouts.active
    forgetOpenDrawers(desktop)
    if (at !== undefined) localStorage.setItem('agendina.notes', JSON.stringify({ [desktop]: at }))
    await api.saveSettings(settings)
    const view = renderApp(server, path)
    await text(DAY)
    return view
  }
  type View = ReturnType<typeof renderApp>
  const back = ({ router }: View) => act(() => router.navigate(-1))
  const forward = ({ router }: View) => act(() => router.navigate(1))
  const text = (name: string) => screen.findByRole('textbox', { name })
  const panel = (id = 'pin') => {
    const found = document.querySelector<HTMLElement>(`[data-panel="${id}"]`)
    if (found === null) throw new Error(`No panel ${id}`)
    return found
  }
  const inPanel = (id?: string) => within(panel(id))
  /** The editor in panel `id`, once it has the note called `name`. */
  const editorIn = async (id: string, name: string) => {
    await waitFor(() => {
      expect(inPanel(id).getByRole('textbox', { name })).toBeVisible()
    })
    return inPanel(id).getByRole('textbox', { name })
  }
  const cursorIn = async (id: string, name: string) => {
    await waitFor(() => {
      expect(inPanel(id).getByRole('textbox', { name })).toHaveFocus()
    })
    return inPanel(id).getByRole('textbox', { name })
  }
  /** Panel `id` has note `name` only to read. */
  const reads = async (id: string, name: string) => {
    await waitFor(() => {
      expect(inPanel(id).getByRole('heading', { name })).toBeVisible()
      expect(inPanel(id).queryByRole('textbox')).toBeNull()
    })
  }
  const titleIn = (id: string) =>
    inPanel(id).getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' })
  const edge = (name = PLAN_EDGE) => screen.queryByRole('button', { name })
  const link = async (id: string, name: string) => {
    await waitFor(() => {
      expect(inPanel(id).getByRole('link', { name })).toBeVisible()
    })
    return inPanel(id).getByRole('link', { name })
  }
  const poll = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })
  const content = async (key: string) => (await api.getNote('note', key))?.content
  const command = async (user: View['user'], name: string) => {
    await user.keyboard('{Meta>}k{/Meta}')
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), name)
    await user.keyboard('{Enter}')
  }

  describe('in its panel', () => {
    it('says that it is pinned, not where it is, and is written in there on every day', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      typeInto(await editorIn('pin', 'Plan'), ' too')

      expect(inPanel().getByText('Pinned')).toBeVisible()
      expect(inPanel().queryByRole('navigation')).toBeNull()
      expect(inPanel().getByRole('button', { name: 'More for this note' })).toBeVisible()
      await waitFor(async () => {
        expect(await content(PLAN)).toMatch(/mine too$/)
      })
      await user.type(titleIn('pin'), ' B')
      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.title).toBe('Plan B')
      })

      await user.click(await text(DAY))
      await user.keyboard(NEXT_DAY)
      expect(await text(TUESDAY)).toBeVisible()
      expect(editorText(await editorIn('pin', 'Plan B'))).toMatch(/mine too$/)
    })

    it('can be "Notes", which has no title to write and cannot be moved or deleted', async () => {
      await open(beside(pin(ROOT_NOTE), day))
      typeInto(await editorIn('pin', 'Notes'), 'top')

      expect(inPanel().getByText('Pinned')).toBeVisible()
      expect(inPanel().getByRole('heading', { name: 'Notes' })).toBeVisible()
      expect(inPanel().queryByRole('textbox', { name: 'Title' })).toBeNull()
      expect(inPanel().queryByRole('button', { name: 'More for this note' })).toBeNull()
      expect(inPanel().getByRole('button', { name: 'New note here' })).toBeVisible()
      await waitFor(async () => {
        expect(await content(ROOT_NOTE)).toBe('top')
      })
    })

    it('is one of the pages that the keyboard moves between, also from its closed bar', async () => {
      const { user } = await open(layoutOf(group('accordion', day, pin(PLAN))))

      await user.click(screen.getByRole('button', { name: 'Pinned note', expanded: false }))
      await cursorIn('pin', 'Plan')
      await user.keyboard(LEFT)
      await cursorIn('day', DAY)
      await user.keyboard(RIGHT)
      await cursorIn('pin', 'Plan')
    })

    it('can be moved', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await user.click(await editorIn('pin', 'Plan'))

      await command(user, 'Move to')
      const dialog = within(await screen.findByRole('dialog'))
      await user.click(await dialog.findByRole('treeitem', { name: /^Home/ }))
      await user.click(dialog.getByRole('button', { name: 'Move to Home' }))

      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.parentKey).toBe(HOME)
      })
      await editorIn('pin', 'Plan')
    })
  })

  describe('with another note over it', () => {
    it('has that from a link in it, with its edge as the way back', async () => {
      const view = await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')

      await view.user.click(await link('pin', 'Home'))

      await cursorIn('pin', 'Home')
      expect(edge()).toHaveTextContent('Pinned notePlan')
      expect(inPanel().queryByText('Pinned')).toBeNull()
      expect(inPanel().getByRole('navigation')).toBeVisible()
      expect(screen.getByRole('textbox', { name: DAY })).toBeVisible()

      await view.user.click(edge() as HTMLElement)
      await cursorIn('pin', 'Plan')
      expect(edge()).toBeNull()

      await back(view)
      await editorIn('pin', 'Home')
      await back(view)
      await editorIn('pin', 'Plan')
      expect(edge()).toBeNull()
      await forward(view)
      await editorIn('pin', 'Home')
      expect(edge()).toBeVisible()
    })

    it('has it on every day, until Back, also after a reload', async () => {
      const view = await open(beside(pin(PLAN), day))
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')
      await view.user.keyboard(NEXT_DAY)
      await text(TUESDAY)
      await cursorIn('pin', 'Home')

      const { pathname, state } = view.router.state.location as { pathname: string; state: unknown }
      cleanup()
      forgetOpenNotes()
      renderApp(server, [{ pathname, state }])

      await editorIn('pin', 'Home')
      expect(edge()).toBeVisible()
    })

    it('has it from a link in a page too, which is not covered', async () => {
      const { user } = await open(beside(day, pin(PLAN)))

      await user.click(await link('day', 'Home'))

      await cursorIn('pin', 'Home')
      expect(edge()).toBeVisible()
      expect(screen.getByRole('textbox', { name: DAY })).toBeVisible()
    })

    it('has it from its cards and from "Linked from", and is gone to by its path', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')
      const linkedFrom = await screen.findAllByRole('region', { name: 'Linked from' })
      const inPin = linkedFrom.find((each) => panel().contains(each)) as HTMLElement

      await user.click(within(inPin).getByRole('button', { name: /^Home/ }))
      await cursorIn('pin', 'Home')
      await user.click(edge() as HTMLElement)
      await cursorIn('pin', 'Plan')

      await user.click(inPanel().getByRole('button', { name: /^Step/ }))
      await cursorIn('pin', 'Step')
      await user.click(
        within(inPanel().getByRole('navigation')).getByRole('button', { name: 'Plan' }),
      )
      await cursorIn('pin', 'Plan')
      expect(edge()).toBeNull()
    })

    it('goes on over the same one from there', async () => {
      const view = await open(beside(pin(APPS), day))
      await editorIn('pin', 'Apps')
      await view.user.click(inPanel().getByRole('button', { name: /^Plan/ }))
      await cursorIn('pin', 'Plan')
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')

      expect(edge('Back to Pinned note, Apps')).toBeVisible()
      await back(view)
      await editorIn('pin', 'Plan')
      expect(edge('Back to Pinned note, Apps')).toBeVisible()
    })

    it('saves what was typed in it, and has it on the way back', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      typeInto(await editorIn('pin', 'Plan'), ' and more')

      await user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')

      await waitFor(async () => {
        expect(await content(PLAN)).toMatch(/mine and more$/)
      })
      await user.click(edge() as HTMLElement)
      expect(editorText(await cursorIn('pin', 'Plan'))).toMatch(/mine and more$/)
    })

    it('has it over the one it was opened from, of two, and from a page over the first', async () => {
      const { user } = await open(beside(day, pin(APPS, 'one'), pin(PLAN, 'two')))
      await user.click(await link('two', 'Home'))
      await cursorIn('two', 'Home')
      expect(edge()).toBeVisible()
      await user.click(edge() as HTMLElement)
      await cursorIn('two', 'Plan')

      await user.click(await link('day', 'Home'))

      await cursorIn('one', 'Home')
      expect(edge('Back to Pinned note, Apps')).toBeVisible()
      expect(edge()).toBeNull()
    })

    it('has the cursor put in that one by a move to the panel', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')

      await user.keyboard(RIGHT)
      await cursorIn('day', DAY)
      await user.keyboard(LEFT)

      await cursorIn('pin', 'Home')
    })

    it('is uncovered by a link to it, which Back undoes', async () => {
      const view = await open(beside(day, pin(PLAN)))
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')

      await view.user.click(await link('day', 'Plan'))

      await cursorIn('pin', 'Plan')
      expect(edge()).toBeNull()
      await back(view)
      await editorIn('pin', 'Home')
    })

    it('keeps the focus in the panel when Back takes the edge away with it', async () => {
      const view = await open(beside(pin(PLAN), day))
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')
      act(() => {
        edge()?.focus()
      })

      await back(view)

      await editorIn('pin', 'Plan')
      expect(panel()).toHaveFocus()
    })

    it('is alone again once that is deleted elsewhere', async () => {
      const view = await open(beside(pin(PLAN), day))
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')

      await api.deleteNotes(HOME, 1)
      await poll()

      await editorIn('pin', 'Plan')
      expect(edge()).toBeNull()
    })
  })

  describe('and links to pinned notes', () => {
    it('changes nothing for a link to itself', async () => {
      const { user, router } = await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')
      const { key } = router.state.location

      await user.click(await link('pin', 'Plan'))
      await act(rest)

      expect(router.state.location.key).toBe(key)
      expect(edge()).toBeNull()
      await cursorIn('pin', 'Plan')
    })

    it('goes to where the other one is pinned, also in a closed drawer', async () => {
      const { user } = await open(inDrawer(pin(HOME, 'other'), pin(PLAN), day))
      await editorIn('pin', 'Plan')

      await user.click(await link('pin', 'Home'))

      await cursorIn('other', 'Home')
      expect(inPanel('other').getByText('Pinned')).toBeVisible()
      await editorIn('pin', 'Plan')
      expect(document.querySelector('.covered')).toBeNull()
    })
  })

  describe('and notes made in it', () => {
    const newNote = (user: View['user']) =>
      user.click(inPanel().getByRole('button', { name: 'New note here' }))

    it('shows them over it, with the cursor in the title', async () => {
      const view = await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')

      await newNote(view.user)

      await waitFor(() => {
        expect(titleIn('pin')).toHaveFocus()
      })
      await view.user.keyboard('Fresh')
      expect(titleIn('pin')).toHaveValue('Fresh')
      expect(edge()).toBeVisible()
      await waitFor(async () => {
        const made = (await api.noteTree()).find(({ title }) => title === 'Fresh')
        expect(made?.parentKey).toBe(PLAN)
      })
      await back(view)
      await editorIn('pin', 'Plan')
    })

    it('shows them in the browser if there is one, also in a closed drawer', async () => {
      const { user } = await open(inDrawer(browser, pin(PLAN), day))
      await editorIn('pin', 'Plan')

      await newNote(user)

      await waitFor(() => {
        expect(titleIn('browser')).toHaveFocus()
      })
      await user.keyboard('Fresh')
      expect(titleIn('browser')).toHaveValue('Fresh')
      expect(edge()).toBeNull()
      expect(titleIn('pin')).toHaveValue('Plan')
    })

    it.each<[string, Layout, string]>([
      ['over it', beside(pin(PLAN), day), 'pin'],
      ['in the browser', beside(pin(PLAN), browser, day), 'browser'],
    ])('says so when one cannot be made, and takes it back %s', async (_, layout, where) => {
      const view = await open(layout, { at: HOME })
      await editorIn('pin', 'Plan')
      const held = holdRequests(server, /^POST \/api\/notes\/note/)
      await newNote(view.user)
      await waitFor(() => {
        expect(held.count()).toBe(1)
        expect(titleIn(where)).toHaveValue('')
      })

      await held.fail()

      await waitFor(() => {
        expect(inPanel().getByText(NOT_CREATED)).toBeVisible()
      })
      await editorIn('pin', 'Plan')
      expect(edge()).toBeNull()
      if (where === 'browser') await editorIn('browser', 'Home')
      // It can be tried again.
      await newNote(view.user)
      await waitFor(() => {
        expect(titleIn(where)).toHaveFocus()
        expect(titleIn(where)).toHaveValue('')
      })
      expect(screen.queryByText(NOT_CREATED)).toBeNull()
    })
  })

  describe.each<[string, Layout, string, (user: View['user']) => Promise<void>]>([
    [
      'over a pinned note',
      beside(pin(PLAN), day),
      'pin',
      (user) => user.click(screen.getByRole('button', { name: PLAN_EDGE })),
    ],
    [
      'in the browser',
      beside(browser, day),
      'browser',
      async (user) => user.click(await link('day', 'Home')),
    ],
  ])('a note that was made %s, and left', (_, layout, where, leave) => {
    /** Makes "Fresh" there, goes to another note and then to the day. Returns the key of "Fresh". */
    const makeAndLeave = async (user: View['user']) => {
      await user.click(await within(panel(where)).findByRole('button', { name: 'New note here' }))
      await waitFor(() => {
        expect(titleIn(where)).toHaveFocus()
      })
      await user.keyboard('Fresh')
      const key = await waitFor(async () => {
        const made = (await api.noteTree()).find(({ title }) => title === 'Fresh')
        if (made === undefined) throw new Error('not saved yet')
        return made.key
      })
      await leave(user)
      await waitFor(() => {
        expect(inPanel(where).queryByRole('textbox', { name: 'Fresh' })).toBeNull()
      })
      await user.click(await text(DAY))
      expect(await text(DAY)).toHaveFocus()
      return key
    }

    it('leaves the cursor in the day when Back returns to it', async () => {
      const view = await open(layout, { at: PLAN })
      await editorIn(where, 'Plan')
      await makeAndLeave(view.user)

      await back(view)

      await editorIn(where, 'Fresh')
      expect(await text(DAY)).toHaveFocus()
      await view.user.keyboard('zz')
      expect(titleIn(where)).toHaveValue('Fresh')
    })

    it('has the cursor in its text when a link opens it', async () => {
      const { user } = await open(layout, { at: PLAN })
      await editorIn(where, 'Plan')
      const key = await makeAndLeave(user)
      const editor = await text(DAY)
      replaceText(editor, `[Fresh](/note/${key})\n\nplain`)
      placeCursor(editor, editorText(editor).length)

      await user.click(await link('day', 'Fresh'))

      await cursorIn(where, 'Fresh')
    })
  })

  it('is alone again when a note over it was not made, also once another day is open', async () => {
    const { user } = await open(beside(pin(PLAN), day))
    await editorIn('pin', 'Plan')
    const held = holdRequests(server, /^POST \/api\/notes\/note/)
    await user.click(inPanel().getByRole('button', { name: 'New note here' }))
    await waitFor(() => {
      expect(titleIn('pin')).toHaveFocus()
    })
    await user.keyboard(NEXT_DAY)
    await text(TUESDAY)
    expect(edge()).toBeVisible()

    await held.fail()

    await editorIn('pin', 'Plan')
    expect(edge()).toBeNull()
    expect(inPanel().getByText(NOT_CREATED)).toBeVisible()
    expect(screen.getByRole('textbox', { name: TUESDAY })).toBeVisible()
  })

  describe('beside the browser', () => {
    it('is written in there, and only read in a browser that stands on it', async () => {
      const { user } = await open(beside(browser, pin(PLAN), day), { at: PLAN })
      await editorIn('pin', 'Plan')
      await reads('browser', 'Plan')
      expect(screen.getAllByRole('textbox', { name: 'Plan' })).toHaveLength(1)

      await user.click(inPanel('browser').getByRole('heading', { name: 'Plan' }))

      await cursorIn('pin', 'Plan')
      // The browser's own controls move the browser.
      await user.click(inPanel('browser').getByRole('button', { name: 'Apps' }))
      await cursorIn('browser', 'Apps')
      await editorIn('pin', 'Plan')
    })

    it('starts with both on "Notes", with one editor', async () => {
      await open(beside(browser, pin(ROOT_NOTE), day))

      await editorIn('pin', 'Notes')
      await reads('browser', 'Notes')
    })

    it('leaves the browser alone on a note inside it, and is found from there', async () => {
      const { user } = await open(beside(browser, pin(PLAN), day), { at: STEP })
      await editorIn('browser', 'Step')
      await editorIn('pin', 'Plan')

      await user.click(inPanel('browser').getByRole('button', { name: 'Plan' }))

      await reads('browser', 'Plan')
      // The browser was moved, and moves on from there.
      await waitFor(() => {
        expect(panel('browser')).toHaveFocus()
      })
      await user.click(inPanel('browser').getByRole('button', { name: /^Step/ }))
      await cursorIn('browser', 'Step')
    })

    it('leaves the focus in the browser when that goes back to it from another note', async () => {
      const view = await open(beside(browser, pin(PLAN), day), { at: PLAN })
      await reads('browser', 'Plan')
      await view.user.click(inPanel('browser').getByRole('button', { name: /^Step/ }))
      await cursorIn('browser', 'Step')

      await back(view)

      await reads('browser', 'Plan')
      expect(panel('browser')).toHaveFocus()
    })

    it('has its links and cards open in the browser', async () => {
      const { user } = await open(beside(browser, pin(PLAN), day))
      await user.click(await link('pin', 'Home'))
      await cursorIn('browser', 'Home')
      await user.click(inPanel().getByRole('button', { name: /^Step/ }))
      await cursorIn('browser', 'Step')
      expect(edge()).toBeNull()
    })
  })

  describe('taking over from the browser, and giving back', () => {
    const LAYOUT = inDrawer(pin(PLAN), browser, day)

    it('goes on with unsaved text, at the cursor', async () => {
      const { user } = await open(LAYOUT, { at: PLAN })
      const held = holdRequests(server, /^PUT \/api\/notes\/note\//)
      const inBrowser = await editorIn('browser', 'Plan')
      const start = editorText(inBrowser)
      placeCursor(inBrowser, start.length - 4)
      typeAtCursor(inBrowser, 'all ')

      await user.keyboard(DRAWERS)

      const inPin = await cursorIn('pin', 'Plan')
      await reads('browser', 'Plan')
      typeAtCursor(inPin, 'of ')
      expect(editorText(inPin)).toBe(start.replace(/mine$/, 'all of mine'))

      await user.keyboard(DRAWERS)

      const again = await cursorIn('browser', 'Plan')
      typeAtCursor(again, 'it ')
      expect(editorText(again)).toBe(start.replace(/mine$/, 'all of it mine'))
      await held.release()
      await waitFor(
        async () => {
          expect(await content(PLAN)).toBe(start.replace(/mine$/, 'all of it mine'))
        },
        { timeout: 3000 },
      )
    })

    it('goes on with a title being typed, at the cursor', async () => {
      const { user } = await open(LAYOUT, { at: PLAN })
      await editorIn('browser', 'Plan')
      await user.click(titleIn('browser'))
      act(() => {
        titleIn('browser').setSelectionRange(1, 1)
      })
      await user.keyboard('x')

      await user.keyboard(DRAWERS)

      await waitFor(() => {
        expect(titleIn('pin')).toHaveFocus()
      })
      expect(selectionOfTitle('pin')).toEqual([2, 2])
      await user.keyboard('y')
      expect(titleIn('pin')).toHaveValue('Pxylan')

      await user.keyboard(DRAWERS)

      await waitFor(() => {
        expect(titleIn('browser')).toHaveFocus()
      })
      expect(titleIn('browser')).toHaveValue('Pxylan')
      expect(selectionOfTitle('browser')).toEqual([3, 3])
      await user.keyboard('z')
      expect(titleIn('browser')).toHaveValue('Pxyzlan')
      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.title).toBe('Pxyzlan')
      })
    })

    it('keeps what is selected in the title, both ways', async () => {
      const { user } = await open(LAYOUT, { at: PLAN })
      await editorIn('browser', 'Plan')
      await user.click(titleIn('browser'))
      act(() => {
        titleIn('browser').setSelectionRange(1, 3)
      })

      for (const id of ['pin', 'browser']) {
        await user.keyboard(DRAWERS)
        await waitFor(() => {
          expect(titleIn(id)).toHaveFocus()
        })
        expect(selectionOfTitle(id)).toEqual([1, 3])
      }
    })
    const selectionOfTitle = (id: string) => {
      const { selectionStart, selectionEnd } = titleIn(id)
      return [selectionStart, selectionEnd]
    }

    it('takes a conflict along', async () => {
      const { user } = await open(LAYOUT, { at: PLAN })
      const editor = await editorIn('browser', 'Plan')
      const start = editorText(editor)
      const put = holdRequests(server, /^PUT \/api\/notes\/note\//)
      replaceText(editor, start.replace(/mine$/, 'ours'))
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await api.saveNote('note', PLAN, start.replace(/mine$/, 'theirs'), 2)
      await put.release()
      expect(await inPanel('browser').findByText(/Conflict: this page changed/)).toBeVisible()

      await user.keyboard(DRAWERS)
      expect(await inPanel('pin').findByText(/Conflict: this page changed/)).toBeVisible()
      expect(inPanel('browser').queryByText(/Conflict: this page changed/)).toBeNull()

      await user.keyboard(DRAWERS)
      expect(await inPanel('browser').findByText(/Conflict: this page changed/)).toBeVisible()
      expect(await content(PLAN)).toMatch(/theirs$/)
    })

    it('leaves the cursor in another note, and in the day', async () => {
      const { user } = await open(LAYOUT, { at: HOME })
      placeCursor(await editorIn('browser', 'Home'), 0)
      await user.keyboard(DRAWERS)
      await editorIn('pin', 'Plan')
      await act(rest)
      await cursorIn('browser', 'Home')
      await user.keyboard(DRAWERS)

      placeCursor(await text(DAY), 3)
      await user.keyboard(DRAWERS)
      await editorIn('pin', 'Plan')
      await act(rest)
      expect(selectionOf(await cursorIn('day', DAY)).head).toBe(3)
    })
  })

  describe('that is deleted', () => {
    const says = async () => {
      await waitFor(() => {
        expect(inPanel().getByRole('heading', { name: DELETED })).toBeVisible()
      })
      expect(inPanel().getByText('Pinned')).toBeVisible()
      expect(inPanel().queryByRole('textbox')).toBeNull()
    }

    it('asks as always, then says so in its panel, with the focus there', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await user.click(await editorIn('pin', 'Plan'))

      await user.click(inPanel().getByRole('button', { name: 'More for this note' }))
      await user.click(screen.getByRole('menuitem', { name: 'Delete…' }))
      await user.click(await screen.findByRole('button', { name: 'Delete 2 notes' }))

      await says()
      await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).toBeNull()
        expect(panel()).toHaveFocus()
      })
      expect((await api.noteTree()).map(({ key }) => key)).not.toContain(PLAN)
    })

    it('leads to the layout editor, to choose another one for that panel', async () => {
      const { user } = await open(beside(pin(HOME, 'other'), pin(PLAN), day))
      await editorIn('pin', 'Plan')
      await api.deleteNotes(PLAN, 2)
      await poll()
      await says()

      await user.click(inPanel().getByRole('button', { name: 'Edit layout' }))

      const choose = await screen.findByRole('button', { name: /Choose a note/ })
      await waitFor(() => {
        expect(choose).toHaveFocus()
      })
      await user.click(choose)
      await user.click(await screen.findByRole('treeitem', { name: /^Apps/ }))
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await user.click(await screen.findByRole('link', { name: 'Back to planner' }))
      await editorIn('pin', 'Apps')
      await editorIn('other', 'Home')
    })

    it('says so from the start, and after another day opens', async () => {
      await api.deleteNotes(PLAN, 2)
      const { user } = await open(beside(pin(PLAN), day))
      await says()
      await user.keyboard(NEXT_DAY)
      await text(TUESDAY)
      await says()
    })

    it('is back once another device brings it back', async () => {
      await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')
      await api.deleteNotes(PLAN, 2)
      await poll()
      await says()

      await api.saveNote('note', PLAN, 'again', 0, { title: 'Plan', parentKey: APPS })
      await poll()

      expect(editorText(await editorIn('pin', 'Plan'))).toBe('again')
    })

    it('stays while there is unsaved text in it, which brings it back', async () => {
      await open(beside(pin(PLAN), day))
      const editor = await editorIn('pin', 'Plan')
      const held = holdRequests(server, /^PUT \/api\/notes\/note\//)
      typeInto(editor, ' and more')
      await waitFor(() => {
        expect(held.count()).toBe(1)
      })
      await api.deleteNotes(PLAN, 2)
      await poll()
      expect(inPanel().queryByText(DELETED)).toBeNull()

      await held.release()

      await waitFor(async () => {
        expect(await content(PLAN)).toMatch(/mine and more$/)
      })
      expect(editorText(await editorIn('pin', 'Plan'))).toMatch(/mine and more$/)
    })

    it('takes the browser off it too, to the note above', async () => {
      await open(beside(browser, pin(PLAN), day), { at: PLAN })
      await reads('browser', 'Plan')

      await api.deleteNotes(PLAN, 2)
      await poll()

      await says()
      await editorIn('browser', 'Apps')
    })

    it('still has notes opened over it', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await editorIn('pin', 'Plan')
      await api.deleteNotes(PLAN, 2)
      await poll()
      await says()

      await user.click(await link('day', 'Home'))

      await cursorIn('pin', 'Home')
      await user.click(screen.getByRole('button', { name: 'Back to Pinned note' }))
      await says()
      await waitFor(() => {
        expect(panel()).toHaveFocus()
      })
    })

    it('has no button where there is no layout editor, as on the phone', () => {
      const router = createMemoryRouter([
        {
          path: '*',
          element: (
            <OpenNotesContext
              value={{
                layoutId: 'one',
                shown: new Map(),
                currentDay: () => '2026-10-26',
                onGone: () => undefined,
                deletedPins: new Set([PLAN]),
                setPinDeleted: () => undefined,
              }}
            >
              <OpenPageContext value={() => undefined}>
                <PageFocusContext
                  value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}
                >
                  <PinnedNote panelId="pin" noteKey={PLAN} />
                </PageFocusContext>
              </OpenPageContext>
            </OpenNotesContext>
          ),
        },
      ])
      render(
        <AppProviders
          api={new Api(() => Promise.reject(new Error('offline')))}
          currentPath={() => router.state.location.pathname}
          currentState={() => router.state.location.state as unknown}
          screen="phone"
        >
          <RouterProvider router={router} />
        </AppProviders>,
      )

      expect(screen.getByRole('heading', { name: DELETED })).toBeVisible()
      expect(screen.queryByRole('button')).toBeNull()
      expect(screen.queryByText(/layout editor/)).toBeNull()
    })
  })

  describe('in a layout that changes', () => {
    it('gives way to the one that another device has pinned there, without what lay over it', async () => {
      const view = await open(beside(pin(PLAN), day))
      await view.user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')
      const { pathname, state } = view.router.state.location as { pathname: string; state: unknown }
      const settings = await api.settings()
      const custom = settings.layouts.custom.map((each) => ({
        ...each,
        layout: beside(pin(APPS), day),
      }))
      await api.saveSettings({ ...settings, layouts: { ...settings.layouts, custom } })
      cleanup()
      forgetOpenNotes()

      renderApp(server, [{ pathname, state }])

      await editorIn('pin', 'Apps')
      expect(document.querySelector('.covered')).toBeNull()
    })

    it('has what lay over it when its layout is chosen again', async () => {
      const { user } = await open(beside(pin(PLAN), day))
      await user.click(await link('pin', 'Home'))
      await cursorIn('pin', 'Home')
      const choose = async (name: string) => {
        await user.click(screen.getByRole('button', { name: 'Settings' }))
        await user.click(await screen.findByRole('link', { name: 'Layout' }))
        await user.click(await screen.findByRole('button', { name: `Apply ${name}` }))
        await user.click(screen.getByRole('link', { name: 'Back to planner' }))
        await text(DAY)
      }

      await choose('Open planner')
      await waitFor(() => {
        expect(screen.queryByRole('textbox', { name: 'Home' })).toBeNull()
      })
      expect(document.querySelector('.covered')).toBeNull()
      await choose('Custom layout 1')

      await editorIn('pin', 'Home')
      expect(edge()).toBeVisible()
    })
  })

  it('is forgotten with what lay over it when its account signs out', async () => {
    const { user, router } = await open(beside(pin(PLAN), day))
    await user.click(await link('pin', 'Home'))
    typeInto(await cursorIn('pin', 'Home'), ' last')

    await command(user, 'Sign out')
    await user.type(await screen.findByLabelText('Email'), 'me@example.com')
    expect(router.state.location.state ?? {}).toEqual({})
    expect(await content(HOME).catch(() => 'signed out')).toBe('signed out')
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await editorIn('pin', 'Plan')
    expect(edge()).toBeNull()
    expect(await content(HOME)).toMatch(/mine last$/)
  })
})
