import { ROOT_NOTE, layoutOf, type Drawers, type Layout, type LayoutNode } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { forgetOpenDrawers } from '../planner/openDrawers.ts'
import { placeCursor, selectionOf } from '../test/editor.ts'
import { rest, tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const DAY = 'Monday, October 26, 2026'
const WEEK = 'Week 44'
const PALETTE = '{Meta>}k{/Meta}'

const page = (kind: 'day' | 'week'): LayoutNode => ({
  type: 'panel',
  id: kind,
  panel: { type: 'note', kind, offset: 0 },
})
const notes: LayoutNode = { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }
const row = (...children: LayoutNode[]): LayoutNode => ({
  type: 'split',
  id: 'row',
  direction: 'row',
  children: children.map((node) => ({ node, size: 1 })),
})
const ALL = layoutOf(row(page('week'), notes, page('day')))
const drawerWith = (node: LayoutNode): Drawers => ({
  left: { node, size: 0.3, closeOnBlur: false },
})

describe('the focus after the command palette', () => {
  let server: TestServer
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

  const open = async (layout: Layout = ALL) => {
    const settings = settingsWithLayout(layout)
    const id = settings.layouts.active.desktop
    forgetOpenDrawers(id)
    await api.saveSettings(settings)
    localStorage.setItem('agendina.notes', JSON.stringify({ [id]: APPS }))
    const view = renderApp(server, '/day/2026-10-26')
    await text(DAY)
    return view
  }
  const text = (name: string) => screen.findByRole('textbox', { name })
  const panel = (kind: string) => {
    const found = document.querySelector<HTMLElement>(`[data-page-kind="${kind}"]`)
    if (found === null) throw new Error(`No ${kind} on screen`)
    return found
  }
  const palette = () => screen.queryByRole('dialog', { name: 'Commands' })
  const backdrop = () => {
    const found = palette()?.parentElement
    if (found == null) throw new Error('No palette on screen')
    return found
  }
  const press = (element: Element, pointerType: string) => {
    fireEvent.pointerDown(element, { pointerType })
    fireEvent.mouseDown(element)
  }

  const PLACES: [string, () => Promise<HTMLElement>][] = [
    ['the text of a note', () => text('Apps')],
    ['its title', () => screen.findByRole('textbox', { name: 'Title' })],
    ['a card', () => screen.findByRole('button', { name: /^Plan/ })],
    ['the empty part of a note', () => Promise.resolve(panel('note'))],
    ['"New note here"', () => screen.findByRole('button', { name: 'New note here' })],
    ['a day', () => text(DAY)],
    ['a week', () => text(WEEK)],
  ]

  describe.each(PLACES)('opened from %s', (_, place) => {
    const openFrom = async () => {
      const view = await open()
      await text('Apps')
      const element = await place()
      act(() => {
        element.focus()
      })
      await view.user.keyboard(PALETTE)
      expect(palette()).toContainElement(document.activeElement as HTMLElement)
      return { ...view, element }
    }

    it('goes back there with Escape', async () => {
      const { user, element } = await openFrom()

      await user.keyboard('{Escape}')

      expect(palette()).not.toBeInTheDocument()
      expect(element).toHaveFocus()
    })

    it('goes back there with a press beside the palette', async () => {
      const { element } = await openFrom()

      press(backdrop(), 'mouse')

      expect(palette()).not.toBeInTheDocument()
      expect(element).toHaveFocus()
    })

    it('goes back there after a command that moves it nowhere', async () => {
      const { user, element } = await openFrom()

      await user.keyboard('text size{Enter}')

      expect(element).toHaveFocus()
    })

    it('stays on the page by touch, without an on-screen keyboard', async () => {
      const { element } = await openFrom()

      press(backdrop(), 'touch')
      await act(rest)

      const field = element.matches('.cm-content, textarea')
      expect(document.activeElement).toBe(field ? element.closest('section') : element)
    })
  })

  it('leaves the cursor where it was in the text', async () => {
    await api.saveNote('day', '2026-10-26', 'Call the bank', 0)
    const { user } = await open()
    const day = await text(DAY)
    await waitFor(() => {
      expect(day).toHaveTextContent('Call the bank')
    })
    placeCursor(day, 4)

    await user.keyboard(PALETTE)
    await user.keyboard('{Escape}')

    expect(day).toHaveFocus()
    expect(selectionOf(day)).toEqual({ anchor: 4, head: 4 })
  })

  it('goes to the page in use when the place it was in is gone', async () => {
    const { user } = await open()
    const card = await screen.findByRole('button', { name: /^Plan/ })
    act(() => {
      card.focus()
    })
    await user.keyboard(PALETTE)
    await api.deleteNotes(PLAN, 1)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })
    await waitFor(() => {
      expect(card).not.toBeInTheDocument()
    })

    await user.keyboard('{Escape}')

    expect(panel('note')).toHaveFocus()
  })

  it.each(['week', 'note'] as const)(
    'goes to the day when the drawer with the %s it was in is closed from the palette',
    async (kind) => {
      const { user } = await open(
        layoutOf(page('day'), drawerWith(kind === 'note' ? notes : page('week'))),
      )
      await user.click(screen.getByRole('button', { name: /^Show left drawer/ }))
      const inDrawer = await text(kind === 'note' ? 'Apps' : WEEK)
      await waitFor(() => {
        expect(inDrawer).toHaveFocus()
      })

      await user.keyboard(PALETTE)
      await user.keyboard('toggle left{Enter}')

      await waitFor(async () => {
        expect(await text(DAY)).toHaveFocus()
      })
      expect(inDrawer).not.toBeInTheDocument()
    },
  )

  it('goes to the page of the day, not its text, when a drawer is closed so by touch', async () => {
    const { user } = await open(layoutOf(page('day'), drawerWith(notes)))
    await user.click(screen.getByRole('button', { name: /^Show left drawer/ }))
    const note = await text('Apps')
    await waitFor(() => {
      expect(note).toHaveFocus()
    })
    await user.keyboard(PALETTE)

    tap(screen.getByRole('option', { name: 'Toggle left drawer' }))
    await act(rest)

    expect(note).not.toBeInTheDocument()
    expect(panel('day')).toHaveFocus()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'keys that end or leave a composition are not for the palette (%o)',
    async (composing) => {
      const { user, router } = await open()
      await user.keyboard(PALETTE)
      const field = screen.getByRole('combobox', { name: 'Search commands' })
      await user.type(field, 'next day')

      fireEvent.keyDown(field, { key: 'Enter', ...composing })
      fireEvent.keyDown(field, { key: 'ArrowDown', ...composing })
      fireEvent.keyDown(field, { key: 'Escape', ...composing })

      expect(palette()).toBeVisible()
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      expect(within(backdrop()).getAllByRole('option')).toHaveLength(1)

      fireEvent.keyDown(field, { key: 'Enter' })
      expect(router.state.location.pathname).toBe('/day/2026-10-27')
    },
  )
})
