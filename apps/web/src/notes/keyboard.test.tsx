import {
  ROOT_NOTE,
  layoutOf,
  type Drawers,
  type Layout,
  type LayoutNode,
  type Platform,
} from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { COMMANDS } from '../commands/registry.ts'
import { forgetOpenDrawers } from '../planner/openDrawers.ts'
import { editorText, placeCursor, replaceText, selectionOf } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const DAY = 'Monday, October 26, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'
const WEEK = 'Week 44'

const LEFT = '{Control>}{Shift>}[KeyH]{/Shift}{/Control}'
const RIGHT = '{Control>}{Shift>}[KeyL]{/Shift}{/Control}'
const DOWN = '{Control>}{Shift>}[KeyJ]{/Shift}{/Control}'
const UP = '{Control>}{Shift>}[KeyK]{/Shift}{/Control}'
const NEXT_DAY = '{Meta>}{Shift>}[Period]{/Shift}{/Meta}'
const PALETTE = '{Meta>}k{/Meta}'

const page = (kind: 'day' | 'week'): LayoutNode => ({
  type: 'panel',
  id: kind,
  panel: { type: 'note', kind, offset: 0 },
})
const notes: LayoutNode = { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }
const group = (
  type: 'split' | 'accordion',
  direction: 'row' | 'column',
  ...children: LayoutNode[]
): LayoutNode => ({
  type,
  id: `${type}-${direction}`,
  direction,
  children: children.map((node) => ({ node, size: 1 })),
})
const inDrawer: Drawers = { left: { node: notes, size: 0.3, closeOnBlur: false } }

/** The browser between the week and the day. */
const BETWEEN = layoutOf(group('split', 'row', page('week'), notes, page('day')))
const IN_DRAWER = layoutOf(page('day'), inDrawer)
/** The day is the open part. */
const IN_ACCORDION = layoutOf(group('accordion', 'column', page('day'), notes))

describe('the notes browser by keyboard', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
  })

  afterEach(async () => {
    // First: an app still on screen would remember its open notes for the next test.
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const open = async (
    layout: Layout,
    at: string = ROOT_NOTE,
    keymap: Record<string, string[]> = {},
    platform: Platform = 'mac',
  ) => {
    const settings = settingsWithLayout(layout, { keymap })
    const id = settings.layouts.active.desktop
    forgetOpenDrawers(id)
    await api.saveSettings(settings)
    localStorage.setItem('agendina.notes', JSON.stringify({ [id]: at }))
    const view = renderApp(server, '/day/2026-10-26', { platform })
    await text(DAY)
    return view
  }
  const text = (name: string) => screen.findByRole('textbox', { name })
  const title = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Title' })
  const cursorIn = async (name: string) => {
    const found = await text(name)
    await waitFor(() => {
      expect(found).toHaveFocus()
    })
    return found
  }
  const browser = () => document.querySelector<HTMLElement>('[data-page-kind="note"]')
  type User = Awaited<ReturnType<typeof open>>['user']
  const listed = () =>
    within(screen.getByRole('dialog', { name: 'Commands' }))
      .queryAllByRole('option')
      .map((option) => option.textContent)
  const command = async (user: User, name: string) => {
    await user.keyboard(PALETTE)
    await user.keyboard(name)
    expect(listed()).toEqual([name])
    await user.keyboard('{Enter}')
  }

  describe('moving between pages', () => {
    it('goes to the browser and on from it, by the place of the panels', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text(DAY), 0)
      await text('Apps')

      await user.keyboard(LEFT)
      await cursorIn('Apps')
      await user.keyboard(LEFT)
      await cursorIn(WEEK)
      await user.keyboard(RIGHT)
      await cursorIn('Apps')
      await user.keyboard(RIGHT)
      await cursorIn(DAY)
    })

    it('goes on from the title as from the text', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text(DAY), 0)
      await user.click(await title())

      await user.keyboard(LEFT)

      await cursorIn(WEEK)
      expect(await title()).toHaveValue('Apps')
    })

    it('goes above and below, and stays where there is nothing', async () => {
      const { user } = await open(layoutOf(group('split', 'column', page('day'), notes)), APPS)
      placeCursor(await text(DAY), 0)
      await text('Apps')

      await user.keyboard(DOWN)
      await cursorIn('Apps')
      await user.keyboard(DOWN)
      await act(rest)
      expect(await text('Apps')).toHaveFocus()
      await user.keyboard(UP)
      await cursorIn(DAY)
    })

    it('opens the drawer that the browser is in', async () => {
      const { user } = await open(IN_DRAWER, APPS)
      placeCursor(await text(DAY), 0)
      expect(browser()).toBeNull()

      await user.keyboard(LEFT)

      await cursorIn('Apps')
      await user.keyboard(RIGHT)
      await cursorIn(DAY)
    })

    it('opens the accordion part that the browser is in', async () => {
      const { user } = await open(IN_ACCORDION, APPS)
      placeCursor(await text(DAY), 0)
      expect(browser()).toBeNull()

      await user.keyboard(DOWN)

      await cursorIn('Apps')
      await user.keyboard(UP)
      await cursorIn(DAY)
    })
  })

  /** Moves the browser to Apps by its card, and back with the browser's Back button. */
  const openAppsAndBack = async ({ user, router }: Awaited<ReturnType<typeof open>>) => {
    await user.click(await screen.findByRole('button', { name: /^Apps/ }))
    await cursorIn('Apps')
    await act(() => router.navigate(-1))
    await text('Notes')
    await waitFor(() => {
      expect(browser()).toHaveFocus()
    })
  }
  /** The next question about changes, as when the window is come back to. */
  const news = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })

  describe('moving on from a note with the focus on its panel', () => {
    it('starts there after Back', async () => {
      const view = await open(BETWEEN)
      await openAppsAndBack(view)

      await view.user.keyboard(LEFT)

      await cursorIn(WEEK)
    })

    it('starts there after Back from the palette too', async () => {
      const view = await open(BETWEEN)
      await openAppsAndBack(view)

      await view.user.keyboard(PALETTE)
      await view.user.keyboard('page to the left{Enter}')

      await cursorIn(WEEK)
    })

    it('starts there after the note was deleted elsewhere', async () => {
      const { user } = await open(BETWEEN, PLAN)
      placeCursor(await text('Plan'), 0)
      await api.deleteNotes(PLAN, 1)
      await news()
      await text('Apps')
      expect(browser()).toHaveFocus()

      await user.keyboard(LEFT)

      await cursorIn(WEEK)
    })
  })

  describe.each(['title', 'day'])('a key that types, in the %s', (where) => {
    const openIn = async (platform: Platform) => {
      const view = await open(BETWEEN, APPS, {}, platform)
      const field = where === 'title' ? await title() : await text(DAY)
      if (where === 'title') await view.user.click(field)
      else placeCursor(field, 0)
      return { ...view, field }
    }
    const MOVE = { code: 'KeyH', key: 'H', ctrlKey: true, shiftKey: true }

    it.each(['mac', 'other'] as const)('is no shortcut while composing on %s', async (platform) => {
      const { field } = await openIn(platform)

      fireEvent.keyDown(field, { ...MOVE, isComposing: true })
      fireEvent.keyDown(field, { ...MOVE, keyCode: 229 })
      await act(rest)
      expect(field).toHaveFocus()

      fireEvent.keyDown(field, MOVE)
      await waitFor(() => {
        expect(field).not.toHaveFocus()
      })
    })

    const PREVIOUS_WEEK = { code: 'Comma', key: 'Ç', altKey: true, shiftKey: true }

    it('is no shortcut with AltGr off a Mac, which arrives as Ctrl+Alt', async () => {
      const { field, router } = await openIn('other')
      const altGr = { ctrlKey: true, altKey: true, modifierAltGraph: true }

      fireEvent.keyDown(field, { ...PREVIOUS_WEEK, ...altGr })
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      // Not prevented: the character is typed.
      expect(fireEvent.keyDown(field, { code: 'KeyT', key: 'þ', ...altGr })).toBe(true)

      fireEvent.keyDown(field, { ...PREVIOUS_WEEK, ctrlKey: true })
      expect(router.state.location.pathname).toBe('/day/2026-10-19')
    })

    it('leaves the shortcuts with Option alone on a Mac, also where it counts as AltGr', async () => {
      const { field, router } = await openIn('mac')

      fireEvent.keyDown(field, { ...PREVIOUS_WEEK, metaKey: true, modifierAltGraph: true })

      expect(router.state.location.pathname).toBe('/day/2026-10-19')
    })
  })

  describe('with the cursor in a title', () => {
    it('global shortcuts work, and the title stays as it is', async () => {
      const { user, router } = await open(BETWEEN, APPS)
      await user.click(await title())

      await user.keyboard(NEXT_DAY)
      expect(router.state.location.pathname).toBe('/day/2026-10-27')
      await user.keyboard(PALETTE)

      expect(screen.getByRole('dialog', { name: 'Commands' })).toBeVisible()
      expect(await title()).toHaveValue('Apps')
    })

    it('shortcuts of the editor do nothing', async () => {
      await api.saveNote('day', '2026-10-26', '- [ ] Call', 0)
      await api.saveNote('note', APPS, '- [ ] Ship', 1)
      const { user } = await open(BETWEEN, APPS, {
        'editor.toggleCheckbox': ['Mod+Enter', 'Mod+KeyJ'],
      })
      placeCursor(await text(DAY), 8)
      const note = await text('Apps')
      placeCursor(note, 8)
      await user.click(await title())

      await user.keyboard('{Meta>}{Enter}{/Meta}')
      await user.click(await title())
      await user.keyboard('{Meta>}j{/Meta}')

      expect(editorText(note)).toBe('- [ ] Ship')
      expect(editorText(await text(DAY))).toBe('- [ ] Call')
    })

    it('the palette offers no command of the editor, which would act on another page', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text(DAY), 0)
      await user.keyboard(PALETTE)
      expect(listed()).toContain('Toggle to-do⌘↩')
      await user.keyboard('{Escape}')
      await user.click(await title())

      await user.keyboard(PALETTE)

      expect(listed()).not.toContain('Toggle to-do⌘↩')
      expect(listed()).not.toContain('Add table column')
    })

    it('typing and the keys for text are left to the field', async () => {
      const { user } = await open(BETWEEN, APPS)
      await user.click(await title())

      await user.keyboard('{End}.,t[Home]>')

      expect(await title()).toHaveValue('>Apps.,t')
      const prevented: boolean[] = []
      const watch = (event: KeyboardEvent) => prevented.push(event.defaultPrevented)
      window.addEventListener('keydown', watch)
      await user.keyboard(
        '{Meta>}a{/Meta}{Meta>}z{/Meta}{Control>}k{/Control}{Alt>}{ArrowLeft}{/Alt}',
      )
      window.removeEventListener('keydown', watch)
      expect(prevented).not.toContain(true)
    })

    it('Settings gives the focus back to it', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text(DAY), 0)
      const field = await title()
      await user.click(field)

      await command(user, 'Settings…')
      await user.click(await screen.findByRole('link', { name: 'Back to planner' }))

      await waitFor(() => {
        expect(field).toHaveFocus()
      })
    })
  })

  it.each(['touch', 'mouse'])(
    'Settings gives the focus back to the panel of a note, by %s, and not to its text',
    async (how) => {
      const view = await open(BETWEEN, ROOT_NOTE, { 'settings.open': ['Mod+KeyJ'] })
      await openAppsAndBack(view)
      await view.user.keyboard('{Meta>}j{/Meta}')
      const link = await screen.findByRole('link', { name: 'Back to planner' })

      if (how === 'touch') tap(link)
      else await view.user.click(link)

      await waitFor(() => {
        expect(document.activeElement).not.toBe(document.body)
      })
      expect(browser()).toHaveFocus()
    },
  )

  it('other fields still keep every key to themselves', async () => {
    const { user, router } = await open(BETWEEN, APPS)
    await user.click(await title())
    await user.keyboard(PALETTE)

    await user.keyboard(NEXT_DAY)

    expect(router.state.location.pathname).toBe('/day/2026-10-26')
  })

  describe('"Open Notes"', () => {
    it('is in the palette only when the layout has a browser, without a shortcut', async () => {
      const first = await open(BETWEEN)
      await first.user.keyboard(PALETTE)
      expect(listed()).toContain('Open Notes')
      first.unmount()

      const { user } = await open(layoutOf(group('split', 'row', page('week'), page('day'))))
      await user.keyboard(PALETTE)
      expect(listed()).not.toContain('Open Notes')
      expect(COMMANDS.find(({ id }) => id === 'notes.open')?.defaultBindings).toEqual([])
      expect(COMMANDS.find(({ id }) => id === 'note.new')?.defaultBindings).toEqual([])
    })

    it('shows "Notes" with the cursor in it, and Back returns', async () => {
      const { user, router } = await open(BETWEEN, PLAN)
      await text('Plan')

      await command(user, 'Open Notes')

      await cursorIn('Notes')
      await act(() => router.navigate(-1))
      expect(await text('Plan')).toBeVisible()
    })

    it('puts the cursor in "Notes" also when that is on show already', async () => {
      const { user, router } = await open(BETWEEN)
      placeCursor(await text(DAY), 0)
      await text('Notes')
      const { key } = router.state.location

      await command(user, 'Open Notes')

      await cursorIn('Notes')
      expect(router.state.location.key).toBe(key)
    })

    it.each([
      ['drawer', IN_DRAWER],
      ['accordion part', IN_ACCORDION],
    ])('opens its %s', async (_, layout) => {
      const { user } = await open(layout, PLAN)
      expect(browser()).toBeNull()

      await command(user, 'Open Notes')

      await cursorIn('Notes')
    })

    it('follows the key a user gives it', async () => {
      const { user } = await open(BETWEEN, PLAN, { 'notes.open': ['Mod+KeyJ'] })
      placeCursor(await text(DAY), 0)

      await user.keyboard('{Meta>}j{/Meta}')

      await cursorIn('Notes')
    })

    it('chosen by touch, brings up no keyboard', async () => {
      const { user } = await open(BETWEEN, PLAN)
      await user.keyboard(PALETTE)

      tap(screen.getByRole('option', { name: 'Open Notes' }))

      const field = await text('Notes')
      await act(rest)
      expect(field).not.toHaveFocus()
    })
  })

  describe('"New note here"', () => {
    const offered = async (user: User) => {
      await user.keyboard(PALETTE)
      const found = listed().includes('New note here')
      await user.keyboard('{Escape}')
      return found
    }

    it('is in the palette only while the page last written in is a note, title or text', async () => {
      const { user } = await open(BETWEEN, APPS)
      await text('Apps')
      expect(await offered(user)).toBe(false)

      await user.click(await title())
      expect(await offered(user)).toBe(true)
      // The palette took the focus: the note is still the one last written in.
      expect(await offered(user)).toBe(true)

      placeCursor(await text(DAY), 0)
      expect(await offered(user)).toBe(false)

      placeCursor(await text('Apps'), 0)
      expect(await offered(user)).toBe(true)
    })

    it.each(['title', 'text'])('makes one in the note whose %s was written in', async (where) => {
      const { user } = await open(BETWEEN, APPS)
      if (where === 'title') await user.click(await title())
      else placeCursor(await text('Apps'), 0)

      await command(user, 'New note here')

      await waitFor(async () => {
        expect(await title()).toHaveValue('')
      })
      expect(await title()).toHaveFocus()
      await user.keyboard('Inside')
      await waitFor(async () => {
        expect((await api.noteChildren(APPS)).map((note) => note.title)).toEqual(['Plan', 'Inside'])
      })
    })

    it('says when it fails, as the button does', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text('Apps'), 0)
      const post = holdRequests(server, /^POST /)

      await command(user, 'New note here')
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await post.fail()

      expect(await screen.findByText('The note could not be created.')).toBeVisible()
      expect(await text('Apps')).toBeVisible()
    })

    it('is not offered in a note that is itself still being made, until it is', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text('Apps'), 0)
      const post = holdRequests(server, /^POST /)
      await command(user, 'New note here')
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })

      expect(await title()).toHaveFocus()
      expect(await offered(user)).toBe(false)
      await post.release()

      expect(await offered(user)).toBe(true)
    })
  })

  it('"Text size" changes that of notes while one was last written in, title or text', async () => {
    const { user } = await open(BETWEEN, APPS)
    placeCursor(await text(DAY), 0)
    await user.click(await title())

    await command(user, 'Text size (cycle)')

    expect(browser()).toHaveAttribute('data-text-size', 'large')
    expect(screen.getByRole('region', { name: DAY })).toHaveAttribute('data-text-size', 'medium')
  })

  describe('a change of day', () => {
    it('leaves the cursor in the text of the note, where it was', async () => {
      await api.saveNote('note', APPS, 'Ship it', 1)
      const { user } = await open(BETWEEN, APPS)
      const note = await text('Apps')
      placeCursor(note, 4)

      await user.keyboard(NEXT_DAY)

      await text(TUESDAY)
      await act(rest)
      expect(note).toHaveFocus()
      expect(selectionOf(note)).toEqual({ anchor: 4, head: 4 })
    })

    it('leaves it in the title', async () => {
      const { user } = await open(BETWEEN, APPS)
      const field = await title()
      await user.click(field)
      field.setSelectionRange(2, 2)

      await user.keyboard(NEXT_DAY)

      await text(TUESDAY)
      await act(rest)
      expect(field).toHaveFocus()
      expect(field.selectionStart).toBe(2)
    })

    it.each(['title', 'text'])('from the palette gives it back to the %s', async (where) => {
      const { user } = await open(BETWEEN, APPS)
      const field = where === 'title' ? await title() : await text('Apps')
      if (where === 'title') await user.click(field)
      else placeCursor(field, 0)

      await user.keyboard(PALETTE)
      await user.keyboard('next day{Enter}')

      await text(TUESDAY)
      await act(rest)
      expect(field).toHaveFocus()
    })

    it('from the palette by touch brings up no keyboard', async () => {
      const { user } = await open(BETWEEN, APPS)
      const note = await text('Apps')
      placeCursor(note, 0)
      await user.keyboard(PALETTE)

      tap(screen.getByRole('option', { name: /^Next day/ }))

      await text(TUESDAY)
      await act(rest)
      expect(note).not.toHaveFocus()
    })

    it('leaves the focus on a card of the note', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text('Apps'), 0)
      const card = await screen.findByRole('button', { name: /^Plan/ })
      act(() => {
        card.focus()
      })

      await user.keyboard(NEXT_DAY)

      await text(TUESDAY)
      await act(rest)
      expect(card).toHaveFocus()
    })

    it.each(['a card', 'the panel'])(
      'from the palette stays in the note when the focus was on %s, not in a field',
      async (where) => {
        const { user } = await open(BETWEEN, APPS)
        const card = await screen.findByRole('button', { name: /^Plan/ })
        const day = await text(DAY)
        placeCursor(day, 0)
        act(() => {
          if (where === 'a card') card.focus()
          else browser()?.focus()
        })

        await user.keyboard(PALETTE)
        await user.keyboard('next day{Enter}')

        await text(TUESDAY)
        await act(rest)
        expect(browser()).toContainElement(document.activeElement as HTMLElement)
      },
    )

    it.each(['by key', 'by touch'])(
      'from the palette %s stays in the note whose text is in conflict',
      async (how) => {
        await api.saveNote('note', APPS, 'one', 1)
        const { user } = await open(BETWEEN, APPS)
        const put = holdRequests(server, /^PUT /)
        placeCursor(await text('Apps'), 0)
        replaceText(await text('Apps'), 'mine')
        await api.saveNote('note', APPS, 'theirs', 2)
        await waitFor(() => {
          expect(put.count()).toBe(1)
        })
        await put.release()
        await waitFor(() => {
          expect(browser()?.querySelector('.conflict')).not.toBeNull()
        })
        await act(rest)

        await user.keyboard(PALETTE)
        if (how === 'by key') await user.keyboard('next day{Enter}')
        else tap(screen.getByRole('option', { name: /^Next day/ }))

        await text(TUESDAY)
        await act(rest)
        expect(browser()).toContainElement(document.activeElement as HTMLElement)
      },
    )

    it('leaves the accordion part open that the note is in', async () => {
      const { user, router } = await open(IN_ACCORDION, APPS)
      placeCursor(await text(DAY), 0)
      await user.keyboard(DOWN)
      const note = await cursorIn('Apps')

      await user.keyboard(NEXT_DAY)

      expect(router.state.location.pathname).toBe('/day/2026-10-27')
      await act(rest)
      expect(note).toHaveFocus()
    })

    it('by choosing a day in the week strip goes to that day', async () => {
      const { user } = await open(BETWEEN, APPS)
      placeCursor(await text('Apps'), 0)

      await user.click(screen.getByRole('link', { name: /^Tue/ }))

      await cursorIn(TUESDAY)
      expect(await text('Apps')).toBeVisible()
    })
  })

  it('opening the drawer that holds only the browser puts the cursor in the note', async () => {
    const { user } = await open(IN_DRAWER, APPS)

    await user.click(screen.getByRole('button', { name: /Notes/ }))

    await cursorIn('Apps')
  })
})
