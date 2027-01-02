import { OPEN_PLANNER, activeLayout, type Layout, type LayoutNode } from '@agendina/core'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { typeInto } from '../test/editor.ts'
import { holdSaves } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'

const panelNode = (id: string, kind: 'day' | 'week', offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind, offset },
})

/** The pages of Open planner: the week page, then the day page. */
const WEEK_AND_DAY: LayoutNode = {
  type: 'split',
  id: 'pages',
  direction: 'row',
  children: [
    { size: 0.45, node: panelNode('week', 'week', 0) },
    { size: 0.55, node: panelNode('day', 'day', 0) },
  ],
}

// Monday 26 October 2026 starts ISO week 44.
const MONDAY = 'Monday, October 26, 2026'
const SUNDAY_BEFORE = 'Sunday, October 25, 2026'
const TUESDAY = 'Tuesday, October 27, 2026'

describe('layout editor', () => {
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

  const page = (name: string) => screen.queryByRole('region', { name })
  const editor = () => screen.queryByRole('region', { name: 'Layout' })
  /** The controls of one page while the layout is edited, named by what the page shows. */
  const panel = (name: string) => within(screen.getByRole('group', { name: `${name} panel` }))
  const separators = () => screen.queryAllByRole('separator', { name: 'Resize pages' })
  /** The whole layout on show, drawers included. */
  const savedWholeLayout = async () =>
    activeLayout((await api.settings()).layouts, 'desktop').layout
  /** The main area of the layout on show, as saved. */
  const savedLayout = async () => (await savedWholeLayout()).main

  /** The button that edits the layout on show: "Edit …", or "Duplicate and edit …" a preset. */
  const editActiveLayout = () => {
    const card = screen.getByText('Applied').closest('li')
    if (card === null) throw new Error('No applied layout')
    return within(card).getByRole('button', { name: /^(Edit|Duplicate and edit) / })
  }

  const editLayout = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    await view.user.click(await screen.findByRole('button', { name: 'Settings' }))
    await view.user.click(screen.getByRole('link', { name: 'Layout' }))
    await view.user.click(editActiveLayout())
    await screen.findByRole('region', { name: 'Layout' })
    return view
  }

  type User = ReturnType<typeof renderApp>['user']
  /** The button that covers a page, and selects it. */
  const frame = (name: string) =>
    panel(name).getByRole('button', { name: new RegExp(`^${name}(, selected)?$`) })
  const select = (user: User, name: string) => user.click(frame(name))
  /** The controls of a page: selects it first, as only the selected page has them. */
  const on = async (user: User, name: string) => {
    await select(user, name)
    return panel(name)
  }
  /** The button that says what a page shows, and opens the list of what it can show. */
  const showsButton = (name: string) => panel(name).getByRole('button', { name: /^Page shows/ })
  const shows = async (user: User, name: string) => {
    await select(user, name)
    return showsButton(name)
  }
  const choiceList = () => screen.queryByRole('listbox', { name: 'Page shows' })
  /** Opens the list of what a page can show: its choices, by name. */
  const openChoices = async (user: User, name: string) => {
    await user.click(await shows(user, name))
    const list = within(screen.getByRole('listbox', { name: 'Page shows' }))
    return {
      choice: (name: string) => list.getByRole('option', { name }),
      queryChoice: (name: string) => list.queryByRole('option', { name }),
      all: () => list.getAllByRole('option'),
    }
  }
  /** Has a page show something else, chosen from its list. */
  const choose = async (user: User, name: string, label: string) =>
    user.click((await openChoices(user, name)).choice(label))
  const addOn = async (user: User, name: string, button: string) =>
    user.click((await on(user, name)).getByRole('button', { name: button }))
  const remove = async (user: User, name: string) =>
    user.click((await on(user, name)).getByRole('button', { name: 'Remove' }))
  const removeButton = async (user: User, name: string) =>
    (await on(user, name)).getByRole('button', { name: 'Remove' })
  const arrange = async (user: User, name: string, choice: string) =>
    user.click((await on(user, name)).getByRole('button', { name: choice }))
  /** Back to the planner from Settings, where Save and Cancel lead. */
  const backToPlanner = async (user: User) => {
    await user.click(await screen.findByRole('link', { name: 'Back to planner' }))
    await screen.findAllByRole('textbox')
  }

  const panels = () => screen.queryAllByRole('group', { name: /panel$/ })
  const panelNames = () => panels().map((p) => p.getAttribute('aria-label'))

  /**
   * jsdom lays nothing out: says where pages are on the screen, by their accessible name, each
   * 600 high from the top.
   */
  const placePages = (places: Record<string, { left: number; width: number }>) => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const place = places[this.getAttribute('aria-label') ?? '']
      const { left, width } = place ?? { left: 0, width: 0 }
      const height = place === undefined ? 0 : 600
      return {
        x: left,
        y: 0,
        left,
        top: 0,
        width,
        height,
        right: left + width,
        bottom: height,
        toJSON: () => ({}),
      }
    })
  }
  const at = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0 })
  /** Presses on the week page (not on a control) and carries it to a point of the screen. */
  const carryWeekTo = (x: number, y: number) => {
    fireEvent.pointerDown(frame('Selected week'), at(50, 50))
    fireEvent.pointerMove(window, at(60, 60))
    fireEvent.pointerMove(window, at(x, y))
  }
  const drop = (x: number, y: number) => fireEvent.pointerUp(window, at(x, y))

  /** Saves, and goes on from Settings to the pages. */
  const save = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Save layout' }))
    await backToPlanner(user)
    expect(editor()).not.toBeInTheDocument()
    expect(panels()).toHaveLength(0)
  }

  describe('opening', () => {
    it('opens from Settings, with each page on show', async () => {
      await editLayout()

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(editor()).toBeInTheDocument()
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      // The notes themselves are away until the layout is saved or cancelled.
      // The only field is the layout's name.
      expect(screen.getAllByRole('textbox')).toEqual([
        screen.getByRole('textbox', { name: 'Layout' }),
      ])
      expect(page('Week 44')).not.toBeInTheDocument()
      expect(page(MONDAY)).not.toBeInTheDocument()
    })

    it('opens from the command palette', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('navigation', { name: 'Week' })

      await user.keyboard('{Meta>}{k}{/Meta}')
      await user.keyboard('edit layout')
      await user.keyboard('{Enter}')

      expect(editor()).toBeInTheDocument()
    })

    it('shows no layout controls until asked', async () => {
      renderApp(server, '/day/2026-10-26')
      await screen.findByRole('textbox', { name: MONDAY })

      expect(editor()).not.toBeInTheDocument()
      expect(panels()).toHaveLength(0)
      expect(screen.queryByRole('group', { name: /^Arrange with / })).not.toBeInTheDocument()
    })

    it('keeps what was typed in a page just before', async () => {
      const { user } = renderApp(server, '/day/2026-10-26')
      typeInto(await screen.findByRole('textbox', { name: MONDAY }), 'Call the plumber')

      await user.keyboard('{Meta>}{k}{/Meta}')
      await user.keyboard('edit layout')
      await user.keyboard('{Enter}')
      expect(editor()).toBeInTheDocument()

      await waitFor(async () => {
        expect((await api.getNote('day', '2026-10-26'))?.content).toBe('Call the plumber')
      })
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      await backToPlanner(user)
      expect(await screen.findByRole('textbox', { name: MONDAY })).toHaveTextContent(
        'Call the plumber',
      )
    })
  })

  describe('while editing, nothing else can be done', () => {
    it('offers no way to another day, to Settings or out of the account', async () => {
      await editLayout()

      expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    })

    it('ignores the shortcuts, also the command palette', async () => {
      const { user, router } = await editLayout()

      await user.keyboard('{Meta>}{Shift>}[Period]{/Shift}{/Meta}')
      await user.keyboard('{Meta>}{k}{/Meta}')

      // Still the editor's address: the day's shortcut did nothing.
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/layout/edit')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(editor()).toBeInTheDocument()
    })
  })

  describe('changing the layout', () => {
    beforeEach(async () => {
      await api.saveSettings(settingsWithLayout(WEEK_AND_DAY))
    })

    it('stacks pages that were side by side', async () => {
      const { user } = await editLayout()
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'vertical')

      await arrange(user, 'Selected day', 'Stacked')

      expect(separators()[0]).toHaveAttribute('aria-orientation', 'horizontal')
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toEqual({ ...WEEK_AND_DAY, direction: 'column' })
      })
    })

    it('turns a group into an accordion', async () => {
      const { user } = await editLayout()

      await arrange(user, 'Selected day', 'One at a time, stacked')
      await save(user)

      // One page is open and the other one is a bar.
      expect(screen.getAllByRole('textbox')).toHaveLength(1)
      expect(
        within(screen.getByRole('main')).getAllByRole('button', { expanded: false }),
      ).toHaveLength(1)
      await waitFor(async () => {
        expect(JSON.stringify(await savedLayout())).toContain('"type":"accordion"')
      })
    })

    it('adds and removes pages in an accordion', async () => {
      await api.saveSettings(
        settingsWithLayout({
          type: 'accordion',
          id: 'pages',
          direction: 'column',
          children: [
            { size: 0.5, node: panelNode('week', 'week', 0) },
            { size: 0.5, node: panelNode('day', 'day', 0) },
          ],
        }),
      )
      const { user } = await editLayout()

      await addOn(user, 'Selected day', 'Add a page below')

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel', 'Day after panel'])
      expect(separators()).toHaveLength(0)

      await remove(user, 'Day after')
      await remove(user, 'Selected week')
      expect(panelNames()).toEqual(['Selected day panel'])
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toEqual(panelNode('day', 'day', 0))
      })
    })

    it('shows another page in a panel', async () => {
      const { user } = await editLayout()

      await choose(user, 'Selected week', 'Day before')

      expect(panelNames()).toEqual(['Day before panel', 'Selected day panel'])
      // Still selected, so its controls are still there.
      expect(showsButton('Day before')).toHaveTextContent(/^Day before$/)
      await save(user)
      expect(await screen.findByRole('region', { name: SUNDAY_BEFORE })).toBeInTheDocument()
      expect(page('Week 44')).not.toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          children: [
            { size: 0.45, node: { id: 'week', panel: { kind: 'day', offset: -1 } } },
            { size: 0.55, node: { id: 'day', panel: { kind: 'day', offset: 0 } } },
          ],
        })
      })
    })

    it('shows a calendar in a panel', async () => {
      const { user } = await editLayout()

      await choose(user, 'Selected week', 'Calendar')

      expect(panelNames()).toEqual(['Calendar panel', 'Selected day panel'])
      expect(showsButton('Calendar')).toHaveTextContent(/^Calendar$/)
      await save(user)
      expect(await screen.findByRole('region', { name: 'Calendar' })).toBeInTheDocument()
      expect(page('Week 44')).not.toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          children: [
            { size: 0.45, node: { id: 'week', panel: { type: 'calendar' } } },
            { size: 0.55, node: { id: 'day', panel: { kind: 'day', offset: 0 } } },
          ],
        })
      })
    })

    it('adds a page on a side of another', async () => {
      const { user } = await editLayout()

      await addOn(user, 'Selected day', 'Add a page on the right')

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel', 'Day after panel'])
      expect(separators().map((s) => s.getAttribute('aria-orientation'))).toEqual([
        'vertical',
        'vertical',
      ])
      await save(user)
      expect(await screen.findByRole('region', { name: TUESDAY })).toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          direction: 'row',
          children: [
            { node: { panel: { kind: 'week', offset: 0 } } },
            { node: { panel: { kind: 'day', offset: 0 } } },
            { node: { panel: { kind: 'day', offset: 1 } } },
          ],
        })
      })
    })

    it('adds a page below another', async () => {
      const { user } = await editLayout()

      await addOn(user, 'Selected day', 'Add a page below')

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel', 'Day after panel'])
      expect(separators().map((s) => s.getAttribute('aria-orientation'))).toEqual([
        'vertical',
        'horizontal',
      ])
      // Each split can be rearranged on its own, from a page it holds.
      expect(screen.getByRole('group', { name: 'Arrange with Selected day' })).toBeInTheDocument()
      await select(user, 'Selected week')
      expect(
        screen.getByRole('group', { name: 'Arrange with Selected day and Day after' }),
      ).toBeInTheDocument()
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          direction: 'row',
          children: [
            { node: { panel: { kind: 'week', offset: 0 } } },
            {
              node: {
                direction: 'column',
                children: [
                  { node: { panel: { kind: 'day', offset: 0 } } },
                  { node: { panel: { kind: 'day', offset: 1 } } },
                ],
              },
            },
          ],
        })
      })
    })

    it('removes a page, leaving the rest of the screen to the others', async () => {
      const { user } = await editLayout()

      await remove(user, 'Selected week')

      expect(panelNames()).toEqual(['Selected day panel'])
      expect(separators()).toHaveLength(0)
      await save(user)
      expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
      expect(page('Week 44')).not.toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedLayout()).toEqual(panelNode('day', 'day', 0))
      })
    })

    it('keeps the sizes dragged while editing', async () => {
      const { user } = await editLayout()
      const separator = separators()[0]

      separator?.focus()
      await user.keyboard('{ArrowRight}')
      await save(user)

      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({ children: [{ size: 0.5 }, { size: 0.5 }] })
      })
    })

    it('is kept after leaving and coming back', async () => {
      const { user, unmount } = await editLayout()
      await remove(user, 'Selected week')
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toEqual(panelNode('day', 'day', 0))
      })
      unmount()

      renderApp(server, '/day/2026-10-26')

      expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
      expect(page('Week 44')).not.toBeInTheDocument()
    })
  })

  describe('adding and moving pages from their controls', () => {
    beforeEach(async () => {
      await api.saveSettings(settingsWithLayout(WEEK_AND_DAY))
    })

    /** Selects a page, presses Move and then the keys. */
    const move = async (user: User, name: string, keys: string) => {
      await user.click((await on(user, name)).getByRole('button', { name: /^Move this page/ }))
      await user.keyboard(keys)
    }

    it('adds a page on the left of another, or above it', async () => {
      const { user } = await editLayout()

      await addOn(user, 'Selected day', 'Add a page on the left')
      expect(panelNames()).toEqual(['Selected week panel', 'Day after panel', 'Selected day panel'])

      await addOn(user, 'Selected week', 'Add a page above')
      expect(panelNames()).toEqual([
        'Day before panel',
        'Selected week panel',
        'Day after panel',
        'Selected day panel',
      ])
      expect(separators().map((s) => s.getAttribute('aria-orientation'))).toEqual([
        'horizontal',
        'vertical',
        'vertical',
      ])
    })

    it('moves a page past its neighbour', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected week', '{ArrowRight}{Enter}')

      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          direction: 'row',
          children: [
            { size: 0.55, node: { id: 'day' } },
            { size: 0.45, node: { id: 'week' } },
          ],
        })
      })
    })

    it('moves a page across a whole edge of the screen when nothing is in the way', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected day', '{ArrowUp}{Enter}')

      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'horizontal')
    })

    it('cannot move a page further than the edge it is at', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected week', '{ArrowLeft}')

      expect(screen.getByRole('status')).toHaveTextContent('Cannot move further that way')
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
    })

    it('moves a page with the keyboard, a step at a time, and announces each', async () => {
      const { user } = await editLayout()
      const button = () => screen.getByRole('button', { name: /^Move this page/ })

      await move(user, 'Selected week', '{ArrowRight}')
      expect(screen.getByRole('status')).toHaveTextContent('Right of Selected day')
      expect(button()).toHaveFocus()

      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('status')).toHaveTextContent('Below Selected day')
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'horizontal')
      expect(button()).toHaveFocus()

      // Enter keeps the new place, and the arrows move nothing any more.
      await user.keyboard('{Enter}{ArrowUp}')
      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(button()).toHaveFocus()
    })

    it('puts a page moved with the keyboard back with Escape', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected week', '{ArrowRight}{ArrowDown}{Escape}')

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'vertical')
      // Escape ended the move only: the page is still selected.
      expect(frame('Selected week')).toHaveAccessibleName('Selected week, selected')
      expect(screen.getByRole('button', { name: /^Move this page/ })).toHaveFocus()
    })

    it('keeps the new place when the focus leaves the Move button', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected week', '{ArrowRight}')
      await user.tab()
      await user.tab({ shift: true })
      await user.keyboard('{Escape}')

      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
    })

    it('keeps the new place when something else is pressed', async () => {
      const { user } = await editLayout()

      await move(user, 'Selected week', '{ArrowRight}')
      await user.click(screen.getByRole('textbox', { name: 'Layout' }))

      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(screen.getByRole('button', { name: /^Move this page/ })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    })
  })

  describe('selecting a page', () => {
    beforeEach(async () => {
      await api.saveSettings(settingsWithLayout(WEEK_AND_DAY))
    })

    const sides = [
      'Add a page above',
      'Add a page below',
      'Add a page on the left',
      'Add a page on the right',
    ]
    const nothingSelected = () => {
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /, selected$/ })).not.toBeInTheDocument()
    }

    it('shows controls only for the selected page', async () => {
      const { user } = await editLayout()
      nothingSelected()
      expect(screen.queryByRole('button', { name: /^Page shows/ })).not.toBeInTheDocument()

      for (const name of ['Selected day', 'Selected week']) {
        await select(user, name)

        expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
        expect(screen.getAllByRole('button', { name: /^Page shows/ })).toHaveLength(1)
        expect(screen.getAllByRole('button', { name: /^Add a page / })).toHaveLength(4)
        for (const side of sides) {
          expect(panel(name).getByRole('button', { name: side })).toBeInTheDocument()
        }
      }
    })

    it('selects a page with the keyboard', async () => {
      const { user } = await editLayout()
      nothingSelected()

      for (const name of ['Selected week', 'Selected day']) {
        for (let n = 0; n < 40 && document.activeElement !== frame(name); n++) await user.tab()
        expect(frame(name)).toHaveFocus()
        await user.keyboard(name === 'Selected week' ? '{Enter}' : ' ')
        expect(frame(name)).toHaveFocus()
        expect(frame(name)).toHaveAccessibleName(`${name}, selected`)
        expect(panel(name).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
      }
      expect(frame('Selected week')).toHaveAccessibleName('Selected week')
    })

    it('deselects with a click on empty space', async () => {
      const { user } = await editLayout()
      await select(user, 'Selected day')

      await user.click(screen.getByRole('region', { name: 'Top' }))

      nothingSelected()
    })

    it('selects nothing after a removal, and focuses a neighbouring page', async () => {
      const { user } = await editLayout()

      await remove(user, 'Selected week')

      nothingSelected()
      expect(frame('Selected day')).toHaveFocus()
    })

    it('selects a page just added', async () => {
      const { user } = await editLayout()

      await addOn(user, 'Selected day', 'Add a page on the right')

      expect(frame('Day after')).toHaveAccessibleName('Day after, selected')
      expect(frame('Day after')).toHaveFocus()
      expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
    })

    it('offers the arrangement of the selected page’s group', async () => {
      const { user } = await editLayout()
      await addOn(user, 'Selected day', 'Add a page below')
      await addOn(user, 'Day after', 'Add a page below')

      await select(user, 'Selected day')

      const group = screen.getByRole('group', { name: 'Arrange with Day after and Day before' })
      const buttons = within(group).getAllByRole('button')
      expect(buttons.map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
        ['Side by side', 'false'],
        ['Stacked', 'true'],
        ['One at a time, side by side', 'false'],
        ['One at a time, stacked', 'false'],
      ])

      await user.click(within(group).getByRole('button', { name: 'Side by side' }))
      expect(within(group).getByRole('button', { name: 'Side by side' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await remove(user, 'Day after')
      await remove(user, 'Day before')
      await remove(user, 'Selected week')
      await select(user, 'Selected day')
      expect(screen.queryByRole('group', { name: /^Arrange with / })).not.toBeInTheDocument()
    })

    it('does one thing for each press of Escape, and never leaves', async () => {
      const { user, router } = await editLayout()
      await select(user, 'Selected day')
      const arrangement = () => screen.queryByRole('group', { name: /^Arrange with / })

      await user.keyboard('{Escape}')
      expect(arrangement()).not.toBeInTheDocument()
      expect(frame('Selected day')).toHaveAccessibleName('Selected day, selected')

      // Selecting it again brings the arrangement back.
      await select(user, 'Selected day')
      expect(arrangement()).toBeInTheDocument()

      await user.keyboard('{Escape}{Escape}')
      nothingSelected()
      expect(frame('Selected day')).toHaveFocus()

      await user.keyboard('{Escape}{Escape}')
      expect(editor()).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/layout/edit')
    })

    it('reaches every page of an accordion, also the closed ones', async () => {
      await api.saveSettings(
        settingsWithLayout({
          type: 'accordion',
          id: 'pages',
          direction: 'column',
          children: [
            { size: 0.5, node: panelNode('week', 'week', 0) },
            { size: 0.5, node: panelNode('day', 'day', 0) },
          ],
        }),
      )
      const { user } = await editLayout()
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])

      await select(user, 'Selected day')

      expect(frame('Selected day')).toHaveFocus()
      expect(panel('Selected day').getByRole('button', { name: 'Remove' })).toBeInTheDocument()
      // The week closed to a bar, still there to select.
      await select(user, 'Selected week')
      expect(panel('Selected week').getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    })
  })

  describe('moving pages by dragging', () => {
    beforeEach(async () => {
      await api.saveSettings(settingsWithLayout(WEEK_AND_DAY))
    })

    // The week on the left (0 to 400) and the day on the right (400 to 1000).
    beforeEach(() => {
      placePages({
        'Selected week panel': { left: 0, width: 400 },
        'Selected day panel': { left: 400, width: 600 },
      })
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })

    const pageOf = (name: string) => screen.getByRole('group', { name: `${name} panel` })
    /** A page in the air leaves an empty place behind: nothing to press in it. */
    const isEmptyPlace = (name: string) =>
      within(pageOf(name)).queryAllByRole('button').length === 0

    it('shows the empty place the page would land in, and the others making room', async () => {
      await editLayout()

      carryWeekTo(950, 300)

      // Near the right side of the day: the week would go to its right.
      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(isEmptyPlace('Selected week')).toBe(true)
      expect(isEmptyPlace('Selected day')).toBe(false)

      fireEvent.pointerMove(window, at(700, 580))

      // Near the bottom of the day: below it.
      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'horizontal')
    })

    it('says what is being moved, and names the place it would land in', async () => {
      await editLayout()
      const hint = () => screen.getByText(/^(Select a page|Moving )/)
      expect(hint()).toHaveTextContent(
        'Select a page to change it. Drag it to move it, or press Move and use the arrow keys.',
      )

      carryWeekTo(950, 300)

      expect(hint()).toHaveTextContent(
        'Moving Selected week. Drop it in the green area, or press Esc to cancel.',
      )
      expect(within(pageOf('Selected week')).getByText('Right of Selected day')).toBeInTheDocument()
      fireEvent.pointerMove(window, at(700, 580))
      expect(within(pageOf('Selected week')).getByText('Below Selected day')).toBeInTheDocument()
      drop(700, 580)
      expect(hint()).toHaveTextContent(/^Select a page/)
    })

    it('leaves the selection where it was after a drop', async () => {
      const { user } = await editLayout()
      await select(user, 'Selected day')

      carryWeekTo(950, 300)
      drop(950, 300)

      expect(frame('Selected day')).toHaveAccessibleName('Selected day, selected')
      expect(frame('Selected week')).toHaveAccessibleName('Selected week')
    })

    it('moves the page where it is dropped', async () => {
      const { user } = await editLayout()

      carryWeekTo(950, 300)
      drop(950, 300)

      expect(panelNames()).toEqual(['Selected day panel', 'Selected week panel'])
      expect(isEmptyPlace('Selected week')).toBe(false)
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          direction: 'row',
          children: [{ node: { id: 'day' } }, { node: { id: 'week' } }],
        })
      })
    })

    it('moves the page above or below another', async () => {
      const { user } = await editLayout()

      carryWeekTo(700, 20)
      drop(700, 20)

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'horizontal')
      await save(user)
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          direction: 'column',
          children: [{ node: { id: 'week' } }, { node: { id: 'day' } }],
        })
      })
    })

    it('puts the page back when it is dropped on its own place', async () => {
      await editLayout()

      carryWeekTo(950, 300)
      fireEvent.pointerMove(window, at(200, 300))
      drop(200, 300)

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'vertical')
      expect(isEmptyPlace('Selected week')).toBe(false)
    })

    it('puts the page back with Escape', async () => {
      const { user } = await editLayout()

      carryWeekTo(950, 300)
      await user.keyboard('{Escape}')

      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(isEmptyPlace('Selected week')).toBe(false)
      // Letting go afterwards does nothing more.
      drop(950, 300)
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
    })

    it('does not pick a page up on a mere click, nor by its controls', async () => {
      const { user } = await editLayout()

      fireEvent.pointerDown(frame('Selected week'), at(50, 50))
      fireEvent.pointerMove(window, at(52, 51))
      expect(isEmptyPlace('Selected week')).toBe(false)
      drop(52, 51)

      await select(user, 'Selected week')
      fireEvent.pointerDown(showsButton('Selected week'), at(200, 300))
      fireEvent.pointerMove(window, at(950, 300))

      expect(isEmptyPlace('Selected week')).toBe(false)
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
    })
  })

  describe('drawers', () => {
    /** The week page and the selected day; the day after in a drawer on the left. */
    const withLeftDrawer = (drawer: LayoutNode = panelNode('tomorrow', 'day', 1)): Layout => ({
      weekStrip: true,
      main: WEEK_AND_DAY,
      drawers: { left: { node: drawer, size: 0.3, closeOnBlur: true } },
    })
    const drawer = (name: string) => screen.queryByRole('group', { name })
    const drawerPanels = (name: string) =>
      within(screen.getByRole('group', { name }))
        .queryAllByRole('group', { name: /panel$/ })
        .map((p) => p.getAttribute('aria-label'))

    it('adds a drawer on an edge, with a page in it', async () => {
      await api.saveSettings(settingsWithLayout(WEEK_AND_DAY))
      const { user } = await editLayout()
      expect(drawer('Left drawer')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Add left drawer' }))

      expect(drawerPanels('Left drawer')).toEqual(['Day after panel'])
      // The page added is the one selected.
      expect(frame('Day after')).toHaveFocus()
      expect(screen.queryByRole('button', { name: 'Add left drawer' })).not.toBeInTheDocument()
      // Drawers only go on the left and the right.
      expect(screen.getAllByRole('button', { name: /^Add .* drawer$/ })).toEqual([
        screen.getByRole('button', { name: 'Add right drawer' }),
      ])
      await save(user)
      await waitFor(async () => {
        expect((await savedWholeLayout()).drawers).toMatchObject({
          // Written for the previous release, which requires it (ADR 0012); ignored since.
          left: { node: { panel: { kind: 'day', offset: 1 } }, closeOnBlur: false },
        })
      })
    })

    it('offers no choice of closing a drawer when focus leaves it', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      await editLayout()

      expect(
        within(screen.getByRole('group', { name: 'Left drawer' })).queryByRole('checkbox'),
      ).not.toBeInTheDocument()
    })

    it('resizes a drawer', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      const { user } = await editLayout()
      const separator = screen.getByRole('separator', { name: 'Resize left drawer' })
      expect(separator).toHaveAttribute('aria-valuenow', '30')

      separator.focus()
      await user.keyboard('{ArrowRight}')

      expect(separator).toHaveAttribute('aria-valuenow', '35')
      await save(user)
      await waitFor(async () => {
        expect((await savedWholeLayout()).drawers.left?.size).toBe(0.35)
      })
    })

    it('offers to remove a drawer only from a page inside it', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      const { user } = await editLayout()
      const button = () => screen.queryByRole('button', { name: 'Remove drawer' })
      expect(button()).not.toBeInTheDocument()

      await select(user, 'Selected day')
      expect(button()).not.toBeInTheDocument()

      await select(user, 'Day after')
      expect(
        within(screen.getByRole('group', { name: 'Left drawer' })).getByRole('button', {
          name: 'Remove drawer',
        }),
      ).toBeInTheDocument()
    })

    it('removes a drawer and its pages', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      const { user } = await editLayout()
      expect(panelNames()).toContain('Day after panel')

      await select(user, 'Day after')
      await user.click(screen.getByRole('button', { name: 'Remove drawer' }))

      expect(drawer('Left drawer')).not.toBeInTheDocument()
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(screen.getByRole('button', { name: 'Add left drawer' })).toBeEnabled()
      await save(user)
      await waitFor(async () => {
        expect((await savedWholeLayout()).drawers).toEqual({})
      })
    })

    /** The selected day goes into the drawer, and the main area keeps no selected page. */
    const moveSelectedDayIntoDrawer = async (user: User) => {
      await choose(user, 'Selected day', 'Day before')
      await choose(user, 'Day after', 'Selected day')
      await choose(user, 'Selected week', 'Week after')
    }

    it('cannot remove a drawer holding the only selected page', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      const { user } = await editLayout()
      await select(user, 'Day after')
      expect(screen.getByRole('button', { name: 'Remove drawer' })).toBeEnabled()

      await moveSelectedDayIntoDrawer(user)

      expect(drawerPanels('Left drawer')).toEqual(['Selected day panel'])
      await select(user, 'Selected day')
      expect(screen.getByRole('button', { name: 'Remove drawer' })).toBeDisabled()
    })

    it('saves a layout whose only selected page is in a drawer, and shows it after a reload', async () => {
      await api.saveSettings(settingsWithLayout(withLeftDrawer()))
      const { user, unmount } = await editLayout()
      await moveSelectedDayIntoDrawer(user)

      await user.click(screen.getByRole('button', { name: 'Save layout' }))

      await waitFor(async () => {
        expect(await savedWholeLayout()).toMatchObject({
          main: { children: [{ node: { panel: { kind: 'week', offset: 1 } } }, {}] },
          drawers: { left: { node: { panel: { kind: 'day', offset: 0 } } } },
        })
      })
      unmount()

      const { user: again } = renderApp(server, '/day/2026-10-26')
      await again.click(await screen.findByRole('button', { name: /^Show left drawer: / }))
      expect(await screen.findByRole('textbox', { name: MONDAY })).toBeInTheDocument()
      expect(page('Week 45')).toBeInTheDocument()
    })

    describe('dragging', () => {
      // The drawer's day after on the left (0 to 200), then the week (200 to 500) and the day.
      beforeEach(() => {
        placePages({
          'Day after panel': { left: 0, width: 200 },
          'Selected week panel': { left: 200, width: 300 },
          'Selected day panel': { left: 500, width: 500 },
        })
      })
      afterEach(() => {
        vi.restoreAllMocks()
      })

      it('moves a page into a drawer by dragging it', async () => {
        await api.saveSettings(settingsWithLayout(withLeftDrawer()))
        const { user } = await editLayout()

        // Near the bottom of the drawer's page: below it.
        carryWeekTo(100, 580)
        drop(100, 580)

        expect(drawerPanels('Left drawer')).toEqual(['Day after panel', 'Selected week panel'])
        await save(user)
        await waitFor(async () => {
          expect(await savedWholeLayout()).toMatchObject({
            main: { id: 'day' },
            drawers: {
              left: {
                node: {
                  direction: 'column',
                  children: [{ node: { id: 'tomorrow' } }, { node: { id: 'week' } }],
                },
              },
            },
          })
        })
      })

      it('does not move the only page of the main area into a drawer', async () => {
        await api.saveSettings(
          settingsWithLayout({
            weekStrip: true,
            main: panelNode('week', 'week', 0),
            drawers: {
              left: { node: panelNode('tomorrow', 'day', 1), size: 0.3, closeOnBlur: true },
            },
          }),
        )
        await editLayout()

        carryWeekTo(100, 580)
        drop(100, 580)

        expect(drawerPanels('Left drawer')).toEqual(['Day after panel'])
        expect(panelNames()).toEqual(['Selected week panel', 'Day after panel'])
      })
    })
  })

  describe('saving and cancelling', () => {
    const address = '/day/2026-10-26/settings/layout/edit'
    const inSettings = '/day/2026-10-26/settings/layout'
    const inLayoutSettings = async (router: ReturnType<typeof renderApp>['router']) => {
      await waitFor(() => {
        expect(router.state.location.pathname).toBe(inSettings)
        // The router says so a moment before React has shown it.
        expect(editor()).not.toBeInTheDocument()
      })
      return screen.findByRole('list', { name: 'Layouts' })
    }
    const card = (name: string) =>
      screen.getByRole('heading', { level: 3, name }).closest('li') as HTMLElement
    /** The editor, opened with the command palette from the day's page. */
    const fromPalette = async () => {
      const view = renderApp(server, '/day/2026-10-26')
      await screen.findByRole('navigation', { name: 'Week' })
      await view.user.keyboard('{Meta>}{k}{/Meta}')
      await view.user.keyboard('edit layout{Enter}')
      await screen.findByRole('region', { name: 'Layout' })
      return view
    }

    it('saves nothing until asked, and nothing when cancelled', async () => {
      const { user } = await editLayout()
      await remove(user, 'Selected week')
      // Longer than the delay settings are saved after.
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(await savedLayout()).toEqual(OPEN_PLANNER.main)

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      await backToPlanner(user)
      expect(editor()).not.toBeInTheDocument()
      expect(await screen.findByRole('region', { name: 'Week 44' })).toBeInTheDocument()
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(await savedLayout()).toEqual(OPEN_PLANNER.main)
    })

    it('has an address of its own', async () => {
      const { router } = await editLayout()
      expect(router.state.location.pathname).toBe(address)
    })

    it('goes back to Settings, on Layout, after Save', async () => {
      const { user, router } = await editLayout()

      await user.click(screen.getByRole('button', { name: 'Save layout' }))

      await inLayoutSettings(router)
      expect(card('Open planner copy')).toHaveFocus()
      await act(() => router.navigate(-1))
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
      expect(editor()).not.toBeInTheDocument()
    })

    it('goes back to Settings, on Layout, after Cancel', async () => {
      const { user, router } = await editLayout()

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      await inLayoutSettings(router)
      expect(card('Open planner')).toHaveFocus()
      await act(() => router.navigate(-1))
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it.each(['Save layout', 'Cancel'])(
      'goes back to Settings, on Layout, after %s when opened from the palette',
      async (button) => {
        const { user, router } = await fromPalette()

        await user.click(screen.getByRole('button', { name: button }))

        await inLayoutSettings(router)
        expect(card('Open planner' + (button === 'Cancel' ? '' : ' copy'))).toHaveFocus()
        await act(() => router.navigate(-1))
        expect(router.state.location.pathname).toBe('/day/2026-10-26')
        expect(editor()).not.toBeInTheDocument()
      },
    )

    it('focuses the category’s heading after cancelling a new layout', async () => {
      const { user, router } = renderApp(server, inSettings)
      await user.click(await screen.findByRole('button', { name: 'New layout' }))

      await user.click(await screen.findByRole('button', { name: 'Cancel' }))

      await inLayoutSettings(router)
      expect(screen.getByRole('heading', { level: 2, name: 'Layout' })).toHaveFocus()
    })

    it('leads to Settings, on Layout, from its address without anything being edited', async () => {
      const { router } = renderApp(server, address)

      await screen.findByRole('list', { name: 'Layouts' })
      expect(router.state.location.pathname).toBe(inSettings)
      expect(router.state.historyAction).toBe('REPLACE')
      expect(editor()).not.toBeInTheDocument()
    })

    it('names a copy after its original', async () => {
      await editLayout()

      expect(screen.getByRole('textbox', { name: 'Layout' })).toHaveValue('Open planner copy')
    })

    it('stays, with everything in it, when saving fails', async () => {
      const real = server
      server = {
        ...real,
        fetch: (input, init) =>
          input === '/api/settings' && init?.method === 'PUT'
            ? Promise.resolve(Response.json({ error: 'internal' }, { status: 500 }))
            : real.fetch(input, init),
      }
      try {
        const { user, router } = await editLayout()
        await remove(user, 'Selected week')

        await user.click(screen.getByRole('button', { name: 'Save layout' }))

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Your layout could not be saved. Check your connection and try again.',
        )
        expect(router.state.location.pathname).toBe(address)
        expect(panelNames()).toEqual(['Selected day panel'])
        expect(screen.getByRole('button', { name: 'Save layout' })).toBeEnabled()
      } finally {
        server = real
      }
    })

    describe('leaving with changes', () => {
      const question = () => screen.queryByRole('alertdialog')
      const closing = () => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      }
      type Router = ReturnType<typeof renderApp>['router']

      it.each([
        ['the browser’s Back button', -1, inSettings],
        ['another address', '/day/2026-10-27', '/day/2026-10-27'],
        [
          'another settings category',
          '/day/2026-10-26/settings/general',
          '/day/2026-10-26/settings/general',
        ],
        [
          'another day’s editor address',
          '/day/2026-10-27/settings/layout/edit',
          '/day/2026-10-27/settings/layout',
        ],
      ] as const)('asks: %s', async (_way, to, gone) => {
        const { user, router } = await editLayout()
        await remove(user, 'Selected week')
        const leave = (router: Router) =>
          act(() => (typeof to === 'number' ? router.navigate(to) : router.navigate(to)))

        await leave(router)

        const dialog = screen.getByRole('alertdialog', { name: 'Leave without saving?' })
        expect(dialog).toHaveAccessibleDescription('Your changes to the layout will be lost.')
        const keep = screen.getByRole('button', { name: 'Keep editing' })
        expect(keep).toHaveFocus()
        await user.click(keep)
        expect(question()).not.toBeInTheDocument()
        expect(router.state.location.pathname).toBe(address)
        expect(panelNames()).toEqual(['Selected day panel'])

        await leave(router)
        await user.click(screen.getByRole('button', { name: 'Leave without saving' }))

        await waitFor(() => {
          expect(router.state.location.pathname).toBe(gone)
          // The router says so a moment before React has shown it.
          expect(editor()).not.toBeInTheDocument()
          expect(question()).not.toBeInTheDocument()
        })
        expect(await savedLayout()).toEqual(OPEN_PLANNER.main)
      })

      it('asks when only the name changed', async () => {
        const { user, router } = await editLayout()
        await user.type(screen.getByRole('textbox', { name: 'Layout' }), '!')

        await act(() => router.navigate(-1))

        expect(question()).toBeInTheDocument()
      })

      it('does not ask when nothing was changed, nor for a layout only looked at', async () => {
        const { user, router } = await editLayout()
        await select(user, 'Selected day')
        expect(closing()).toBe(false)

        await act(() => router.navigate(-1))

        expect(question()).not.toBeInTheDocument()
        expect(router.state.location.pathname).toBe(inSettings)
        expect(editor()).not.toBeInTheDocument()
        // Forward finds nothing being edited.
        await act(() => router.navigate(1))
        expect(router.state.location.pathname).toBe(inSettings)
        expect(editor()).not.toBeInTheDocument()
      })

      it('asks the browser to confirm closing the tab', async () => {
        const { user } = await editLayout()
        expect(closing()).toBe(false)

        await remove(user, 'Selected week')

        expect(closing()).toBe(true)
        await user.click(screen.getByRole('button', { name: 'Cancel' }))
        await screen.findByRole('list', { name: 'Layouts' })
        expect(closing()).toBe(false)
      })

      it('loses nothing when Back is pressed again while asking', async () => {
        const { user, router } = await editLayout()
        await remove(user, 'Selected week')

        await act(() => router.navigate(-1))
        await act(() => router.navigate(-1))

        expect(router.state.location.pathname).toBe(address)
        await user.click(screen.getByRole('button', { name: 'Keep editing' }))
        expect(panelNames()).toEqual(['Selected day panel'])
        await act(() => router.navigate(-1))
        expect(question()).toBeInTheDocument()
      })

      it('puts the address back when a second Back slipped past the first', async () => {
        const { user, router } = await editLayout()
        await remove(user, 'Selected week')
        await act(() => router.navigate(-1))
        // What the browser shows then: the day's page, behind the editor still on screen.
        window.history.replaceState(null, '', '/day/2026-10-26')
        window.dispatchEvent(new PopStateEvent('popstate'))

        await waitFor(() => {
          expect(router.state.historyAction).toBe('PUSH')
          expect(question()).not.toBeInTheDocument()
        })
        window.history.replaceState(null, '', '/')
        expect(router.state.location.pathname).toBe(address)
        expect(panelNames()).toEqual(['Selected day panel'])
      })
    })
  })

  describe('keeping the focus', () => {
    it.each([
      ['opened from Settings', editLayout],
      [
        'opened from the command palette',
        async () => {
          const view = renderApp(server, '/day/2026-10-26')
          await screen.findByRole('navigation', { name: 'Week' })
          await view.user.keyboard('{Meta>}{k}{/Meta}')
          await view.user.keyboard('edit layout{Enter}')
          return view
        },
      ],
    ])('is on the editor when it is %s, with the name next', async (_way, open) => {
      const { user } = await open()

      await waitFor(() => {
        expect(editor()).toHaveFocus()
      })
      await user.tab()
      expect(screen.getByRole('textbox', { name: 'Layout' })).toHaveFocus()
    })

    it('stays on the choice when the group becomes an accordion, and back', async () => {
      const { user } = await editLayout()
      const choice = (name: string) => panel('Selected day').getByRole('button', { name })
      await select(user, 'Selected day')

      for (const name of [
        'One at a time, side by side',
        'Stacked',
        'One at a time, stacked',
        'Side by side',
      ]) {
        choice(name).focus()
        await user.keyboard('{Enter}')

        expect(choice(name)).toHaveFocus()
        expect(choice(name)).toHaveAttribute('aria-pressed', 'true')
      }
    })

    it('stays on Save while saving, and after the save failed', async () => {
      const saves = holdSaves(server)
      const { user } = await editLayout()
      await remove(user, 'Selected week')
      const button = screen.getByRole('button', { name: 'Save layout' })
      button.focus()

      await user.keyboard('{Enter}')
      expect(button).toHaveFocus()
      await saves.release(false)

      expect(screen.getByRole('alert')).toHaveTextContent('could not be saved')
      expect(button).toHaveFocus()
    })

    it('goes back to the page after Escape stopped its drag', async () => {
      placePages({
        'Selected week panel': { left: 0, width: 440 },
        'Selected day panel': { left: 460, width: 540 },
      })
      const { user } = await editLayout()
      frame('Selected week').focus()

      carryWeekTo(700, 580)
      await user.keyboard('{Escape}')

      expect(frame('Selected week')).toHaveFocus()
    })
  })

  describe('while saving', () => {
    it('says so, and offers neither Cancel nor Save', async () => {
      const saves = holdSaves(server)
      const { user } = await editLayout()
      await remove(user, 'Selected week')

      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      const cancel = screen.getByRole('button', { name: 'Cancel' })
      const again = screen.getByRole('button', { name: 'Save layout' })
      for (const button of [cancel, again]) {
        expect(button).toHaveAttribute('aria-disabled', 'true')
        expect(button).toBeEnabled()
        await user.click(button)
      }

      expect(
        within(screen.getByRole('region', { name: 'Layout' })).getAllByText('Saving your layout…'),
      ).not.toHaveLength(0)
      expect(editor()).toBeInTheDocument()
      expect(saves.sent).toHaveLength(1)
      await saves.release()
      await screen.findByRole('link', { name: 'Back to planner' })
    })

    it('asks on Back, also about a copy nobody changed', async () => {
      const saves = holdSaves(server)
      const { user, router } = await editLayout()
      await user.click(screen.getByRole('button', { name: 'Save layout' }))

      await act(() => router.navigate(-1))

      expect(screen.getByRole('alertdialog', { name: 'Leave while saving?' })).toBeInTheDocument()
      await saves.release()
    })

    it('keeps asking when saving a copy nobody changed fails meanwhile', async () => {
      const saves = holdSaves(server)
      const { user, router } = await editLayout()
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await act(() => router.navigate(-1))

      await saves.release(false)

      expect(screen.getByRole('alertdialog', { name: 'Leave without saving?' })).toBeInTheDocument()
      expect(editor()).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Keep editing' }))
      expect(screen.getByRole('alert')).toHaveTextContent('Your layout could not be saved.')
    })

    it('leaves for Settings once the save arrives, after "Stay"', async () => {
      const saves = holdSaves(server)
      const { user, router } = await editLayout()
      await remove(user, 'Selected week')
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await act(() => router.navigate(-1))
      await user.click(screen.getByRole('button', { name: 'Stay' }))

      await saves.release()

      await screen.findByRole('link', { name: 'Back to planner' })
      expect(editor()).not.toBeInTheDocument()
      expect((await savedLayout()).type).toBe('panel')
    })

    it('keeps a setting changed after leaving a save that hangs', async () => {
      const saves = holdSaves(server)
      const { user, router } = await editLayout()
      await remove(user, 'Selected week')
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await act(() => router.navigate(-1))
      await user.click(screen.getByRole('button', { name: 'Leave anyway' }))

      await user.click(await screen.findByRole('link', { name: 'General' }))
      await user.selectOptions(screen.getByRole('combobox', { name: 'Week starts on' }), 'Sunday')
      // Longer than the change waits before it is sent.
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)))
      await saves.release()
      await saves.release()

      await waitFor(async () => {
        expect((await api.settings()).weekRule.firstDay).toBe(7)
      })
      expect(screen.getByRole('combobox', { name: 'Week starts on' })).toHaveDisplayValue('Sunday')
    })
  })

  describe('a second finger', () => {
    const finger = (pointerId: number, clientX: number, clientY: number) => ({
      ...at(clientX, clientY),
      pointerId,
      isPrimary: pointerId === 1,
    })

    it('neither takes over the drag nor ends it', async () => {
      placePages({
        'Selected week panel': { left: 0, width: 440 },
        'Selected day panel': { left: 460, width: 540 },
      })
      await editLayout()
      fireEvent.pointerDown(frame('Selected week'), finger(1, 50, 50))
      fireEvent.pointerMove(window, finger(1, 700, 580))
      const hint = () => screen.queryByText(/^Moving Selected week\./)
      expect(hint()).toBeInTheDocument()

      fireEvent.pointerDown(frame('Selected day'), finger(2, 700, 100))
      fireEvent.pointerMove(window, finger(2, 980, 300))
      fireEvent.pointerUp(window, finger(2, 980, 300))
      fireEvent.pointerCancel(window, finger(2, 980, 300))

      expect(hint()).toBeInTheDocument()
      expect(panel('Selected week').getByText('Below Selected day')).toBeInTheDocument()
      fireEvent.pointerUp(window, finger(1, 700, 580))
      expect(hint()).not.toBeInTheDocument()
    })
  })

  describe('saying what changed', () => {
    const said = () =>
      within(screen.getByRole('region', { name: 'Layout' })).getByRole('status').textContent
    const moveButton = async (user: User, name: string) =>
      (await on(user, name)).getByRole('button', { name: /^Move this page/ })

    it('says that a move was kept, with Enter', async () => {
      const { user } = await editLayout()
      ;(await moveButton(user, 'Selected week')).focus()
      await user.keyboard('{Enter}{ArrowDown}{Enter}')

      expect(said()).toBe('Moved')
    })

    it('forgets "Move cancelled" at the next change', async () => {
      const { user } = await editLayout()
      ;(await moveButton(user, 'Selected week')).focus()
      await user.keyboard('{Enter}{ArrowDown}{Escape}')
      expect(said()).toBe('Move cancelled')

      await user.click(screen.getByRole('switch', { name: 'Week strip' }))

      expect(said()).toBe('')
    })

    it('says which page or drawer was added or removed', async () => {
      const { user } = await editLayout()

      await remove(user, 'Selected week')
      expect(said()).toBe('Selected week removed')
      await user.click(screen.getByRole('button', { name: 'Add left drawer' }))
      expect(said()).toBe('Left drawer added')
      const drawer = within(screen.getByRole('group', { name: 'Left drawer' }))
      await user.click(drawer.getByRole('button', { name: 'Remove drawer' }))
      expect(said()).toBe('Left drawer removed')
    })
  })

  describe('a save that is never answered', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('says after ten seconds that it could not save, with everything still there', async () => {
      holdSaves(server)
      const { user } = await editLayout()
      await remove(user, 'Selected week')
      await user.click(screen.getByRole('button', { name: 'Save layout' }))

      await act(() => vi.advanceTimersByTimeAsync(11_000))

      expect(screen.getByRole('alert')).toHaveTextContent('could not be saved')
      expect(panelNames()).toEqual(['Selected day panel'])
      expect(screen.getByRole('button', { name: 'Save layout' })).toHaveAttribute(
        'aria-disabled',
        'false',
      )
    })

    it('does not send a later change before a save asked for earlier', async () => {
      const saves = holdSaves(server)
      const view = renderApp(server, '/day/2026-10-26/settings/general')
      const { user, router } = view
      const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
      const sent = (count: number) =>
        waitFor(() => {
          expect(saves.sent).toHaveLength(count)
        })
      await screen.findByRole('combobox', { name: 'Week starts on' })
      // One change under way, and one waiting for its turn.
      await user.selectOptions(firstDay(), 'Sunday')
      await sent(1)
      await user.selectOptions(firstDay(), 'Saturday')
      await act(() => vi.advanceTimersByTimeAsync(600))
      await user.click(screen.getByRole('link', { name: 'Layout' }))
      await user.click(editActiveLayout())
      await user.click(screen.getByRole('button', { name: 'Save layout' }))
      await act(() => router.navigate(-1))
      await user.click(screen.getByRole('button', { name: 'Leave anyway' }))
      await user.click(await screen.findByRole('link', { name: 'General' }))
      await user.selectOptions(firstDay(), 'Friday')
      await act(() => vi.advanceTimersByTimeAsync(600))

      for (let i = 0; i < 4; i++) await saves.release()

      await waitFor(async () => {
        expect((await api.settings()).weekRule.firstDay).toBe(5)
      })
      expect(firstDay()).toHaveDisplayValue('Friday')
    })
  })

  describe('leaving while saving', () => {
    it('does not promise that the changes will be lost', async () => {
      const saves = holdSaves(server)
      const { user, router } = await editLayout()
      await remove(user, 'Selected week')
      await user.click(screen.getByRole('button', { name: 'Save layout' }))

      await act(() => router.navigate(-1))

      const dialog = screen.getByRole('alertdialog', { name: 'Leave while saving?' })
      expect(dialog).toHaveAccessibleDescription(
        'The layout is still being saved. If you leave now and saving fails, your changes will be lost.',
      )
      expect(within(dialog).getByRole('button', { name: 'Leave anyway' })).toBeInTheDocument()
      await user.click(within(dialog).getByRole('button', { name: 'Stay' }))
      expect(editor()).toBeInTheDocument()
      await saves.release()
    })
  })

  describe('a drag of a page that did not have the focus', () => {
    it.each([
      // Where a browser puts the focus on a press, after the handlers of the press.
      ['on the page’s button, as Chromium does', () => frame('Selected week')],
      [
        'on the editor around it, as WebKit does',
        () => screen.getByRole('region', { name: 'Layout' }),
      ],
    ])('ends with the focus on that page, a press having put it %s', async (_where, pressed) => {
      placePages({
        'Selected week panel': { left: 0, width: 440 },
        'Selected day panel': { left: 460, width: 540 },
      })
      await editLayout()
      screen.getByRole('textbox', { name: 'Layout' }).focus()

      fireEvent.pointerDown(frame('Selected week'), at(50, 50))
      pressed().focus()
      fireEvent.pointerMove(window, at(60, 60))
      fireEvent.pointerMove(window, at(700, 580))
      drop(700, 580)

      expect(frame('Selected week')).toHaveFocus()
    })
  })

  describe('layouts that would not work', () => {
    it('cannot remove the only selected page', async () => {
      const { user } = await editLayout()
      await remove(user, 'Selected week')

      expect(await removeButton(user, 'Selected day')).toBeDisabled()
    })

    it('cannot remove the selected page when the others are neighbours', async () => {
      const { user } = await editLayout()
      await choose(user, 'Selected week', 'Day before')

      expect(await removeButton(user, 'Selected day')).toBeDisabled()
      expect(await removeButton(user, 'Day before')).toBeEnabled()
    })

    it('cannot show a second calendar, nor only a calendar', async () => {
      const { user } = await editLayout()
      const week = await openChoices(user, 'Selected week')
      expect(week.choice('Calendar')).not.toHaveAttribute('aria-disabled')

      await user.click(week.choice('Calendar'))

      const day = await openChoices(user, 'Selected day')
      // One calendar is on the screen already, and the day is the only page to write in.
      expect(day.choice('Calendar')).toHaveAttribute('aria-disabled', 'true')
      expect(panel('Selected day').getByRole('button', { name: 'Remove' })).toBeDisabled()
    })

    it('switches the week strip of the layout off and on in the header, not as a page', async () => {
      const { user } = await editLayout()
      const toggle = () => screen.getByRole('switch', { name: 'Week strip' })
      expect(toggle()).toBeChecked()
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      const { queryChoice } = await openChoices(user, 'Selected week')
      expect(queryChoice('Week strip')).not.toBeInTheDocument()

      await user.click(toggle())
      expect(toggle()).not.toBeChecked()
      await save(user)

      expect(screen.queryByRole('navigation', { name: 'Week' })).not.toBeInTheDocument()
      await waitFor(async () => {
        expect((await savedWholeLayout()).weekStrip).toBe(false)
      })
    })

    it('turns the week strip off and on', async () => {
      const { user } = await editLayout()
      const toggle = () => screen.getByRole('switch', { name: 'Week strip' })
      const top = () => screen.getByRole('region', { name: 'Top' })
      const hidden = 'Hidden, with Today and the calendar.'
      expect(top()).not.toHaveTextContent(hidden)

      await user.click(toggle())
      expect(top()).toHaveTextContent(hidden)

      await user.click(toggle())
      expect(toggle()).toBeChecked()
      expect(top()).not.toHaveTextContent(hidden)
    })

    it('cannot show the same page twice', async () => {
      const { user } = await editLayout()
      const { choice } = await openChoices(user, 'Selected week')

      expect(choice('Selected day')).toHaveAttribute('aria-disabled', 'true')
      expect(choice('Day before')).not.toHaveAttribute('aria-disabled')
      expect(choice('Selected week')).not.toHaveAttribute('aria-disabled')
    })

    it('cannot turn the only page to write in into a read-only one', async () => {
      const { user } = await editLayout()
      await remove(user, 'Selected week')
      const { choice } = await openChoices(user, 'Selected day')

      expect(choice('Day after')).toHaveAttribute('aria-disabled', 'true')
      expect(choice('Week before')).toHaveAttribute('aria-disabled', 'true')
      expect(choice('Selected week')).not.toHaveAttribute('aria-disabled')
    })

    it('keeps adding pages past six', async () => {
      const { user } = await editLayout()

      for (let pages = 2; pages < 7; pages++) {
        await addOn(user, 'Selected day', 'Add a page on the right')
      }

      expect(panels()).toHaveLength(7)
      const day = await on(user, 'Selected day')
      for (const name of [
        'Add a page on the right',
        'Add a page on the left',
        'Add a page above',
        'Add a page below',
      ]) {
        expect(day.getByRole('button', { name })).toBeEnabled()
      }
    })

    it('still shows a page set from elsewhere that the list does not offer', async () => {
      const layout: LayoutNode = {
        type: 'split',
        id: 'pages',
        direction: 'row',
        children: [
          { size: 0.5, node: panelNode('today', 'day', 0) },
          { size: 0.5, node: panelNode('later', 'day', 5) },
        ],
      }
      await api.saveSettings(settingsWithLayout(layout))

      const { user } = await editLayout()

      expect(await shows(user, '5 days after')).toHaveTextContent(/^5 days after$/)
      const { choice } = await openChoices(user, '5 days after')
      expect(choice('5 days after')).toHaveAttribute('aria-selected', 'true')
    })
  })

  describe('the list of what a page shows', () => {
    const active = () =>
      document.getElementById(choiceList()?.getAttribute('aria-activedescendant') ?? '')
    const arrangement = () => screen.queryByRole('group', { name: /^Arrange with / })

    it('says what the page shows, and offers the pages, the calendar and the notes', async () => {
      const { user } = await editLayout()
      const button = await shows(user, 'Selected day')
      expect(button).toHaveAccessibleName('Page shows: Selected day')
      expect(button).toHaveAttribute('aria-haspopup', 'listbox')
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(choiceList()).not.toBeInTheDocument()

      const { all, choice } = await openChoices(user, 'Selected day')

      expect(button).toHaveAttribute('aria-expanded', 'true')
      expect(choiceList()).toHaveFocus()
      expect(all().map((option) => option.textContent)).toEqual([
        'Selected day',
        'Day before',
        'Day after',
        '2 days before',
        '2 days after',
        '3 days before',
        '3 days after',
        'Selected week',
        'Week before',
        'Week after',
        '2 weeks before',
        '2 weeks after',
        'Calendar',
        'Notes browserAny note, with its path to move around',
        'Pinned noteAlways the same note',
      ])
      // The one on show is ticked, and is where the keys start.
      expect(all().filter((o) => o.getAttribute('aria-selected') === 'true')).toEqual([
        choice('Selected day'),
      ])
      expect(active()).toBe(choice('Selected day'))
    })

    it('shows the notes browser in a panel', async () => {
      const { user } = await editLayout()

      await choose(user, 'Selected week', 'Notes browser')

      expect(choiceList()).not.toBeInTheDocument()
      expect(panelNames()).toEqual(['Notes browser panel', 'Selected day panel'])
      expect(showsButton('Notes browser')).toHaveTextContent(/^Notes browser$/)
      expect(showsButton('Notes browser')).toHaveFocus()
      // As the planner names it.
      expect(
        within(frame('Notes browser').parentElement as HTMLElement).getByText('Notes'),
      ).toBeInTheDocument()

      await save(user)
      expect(
        within(await screen.findByRole('region', { name: 'Notes' })).getByRole('heading', {
          name: 'Notes',
        }),
      ).toBeInTheDocument()
      expect(page('Week 44')).not.toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedLayout()).toMatchObject({
          children: [
            { size: 0.45, node: { id: 'week', panel: { type: 'notesBrowser' } } },
            { size: 0.55, node: { id: 'day', panel: { kind: 'day', offset: 0 } } },
          ],
        })
      })
    })

    it('cannot show a second notes browser, nor only a notes browser', async () => {
      const { user } = await editLayout()
      await choose(user, 'Selected week', 'Notes browser')
      await addOn(user, 'Selected day', 'Add a page on the right')

      const { choice } = await openChoices(user, 'Selected week')
      expect(choice('Notes browser')).toHaveAttribute('aria-disabled', 'true')
      await user.click(choice('Notes browser'))
      // Nothing happens, as with any choice that is not available.
      expect(choiceList()).toBeInTheDocument()
      expect(panelNames()).toEqual([
        'Notes browser panel',
        'Selected day panel',
        'Selected week panel',
      ])

      await remove(user, 'Notes browser')
      await remove(user, 'Selected week')
      const only = await openChoices(user, 'Selected day')
      expect(only.choice('Notes browser')).toHaveAttribute('aria-disabled', 'true')
    })

    it('names the notes browser "Notes" on its bar', async () => {
      const { user } = await editLayout()
      await choose(user, 'Selected day', 'Notes browser')
      await arrange(user, 'Selected week', 'One at a time, stacked')

      expect(frame('Notes browser')).toHaveTextContent('NotesNotes browser')
      await save(user)

      expect(screen.getByRole('button', { name: 'Notes', expanded: false })).toBeInTheDocument()
    })

    it.each(['{Enter}', ' ', '{ArrowDown}', '{ArrowUp}'])('opens with %j', async (key) => {
      const { user } = await editLayout()
      const button = await shows(user, 'Selected day')
      act(() => {
        button.focus()
      })

      await user.keyboard(key)

      expect(choiceList()).toHaveFocus()
      expect(active()).toHaveTextContent('Selected day')
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
    })

    it('moves with the arrows, Home and End, over what is not available', async () => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')
      expect(active()).toHaveTextContent('Selected week')

      await user.keyboard('{ArrowUp}')
      expect(active()).toHaveTextContent('3 days after')
      await user.keyboard('{ArrowDown}{ArrowDown}')
      expect(active()).toHaveTextContent('Week before')
      await user.keyboard('{End}')
      expect(active()).toHaveTextContent('Pinned note')
      await user.keyboard('{ArrowDown}')
      expect(active()).toHaveTextContent('Pinned note')
      // The first one, the selected day, is on the screen already.
      await user.keyboard('{Home}')
      expect(active()).toHaveTextContent('Day before')
      await user.keyboard('{ArrowUp}')
      expect(active()).toHaveTextContent('Day before')
      // Moving in the list changes nothing yet.
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
    })

    it('moves to what begins with the letters typed', async () => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')

      await user.keyboard('n')
      expect(active()).toHaveTextContent('Notes browser')
      await user.keyboard('{Escape}')

      // The same letter again goes on to the next one, and around.
      await openChoices(user, 'Selected week')
      await user.keyboard('d')
      expect(active()).toHaveTextContent('Day before')
      await user.keyboard('d')
      expect(active()).toHaveTextContent('Day after')
      await user.keyboard('d')
      expect(active()).toHaveTextContent('Day before')
      await user.keyboard('{Escape}')

      // Several in a row are one word.
      await openChoices(user, 'Selected week')
      await user.keyboard('CAL')
      expect(active()).toHaveTextContent('Calendar')
      await user.keyboard('{Escape}')

      // Not the selected day, which is not available, nor a shortcut.
      await openChoices(user, 'Selected week')
      await user.keyboard('s{Meta>}c{/Meta}')
      expect(active()).toHaveTextContent('Selected week')
    })

    it('takes a space typed with the letters as part of the word', async () => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')

      await user.keyboard('day after')
      expect(active()).toHaveTextContent('Day after')
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])

      // Later, or after another key, it chooses again.
      await new Promise((resolve) => setTimeout(resolve, 750))
      await user.keyboard(' ')
      expect(panelNames()).toEqual(['Day after panel', 'Selected day panel'])

      await openChoices(user, 'Day after')
      await user.keyboard('w{ArrowDown} ')
      expect(panelNames()).toEqual(['Week after panel', 'Selected day panel'])
    })

    it('describes a choice by its line of explanation, which is not in its name', async () => {
      const { user } = await editLayout()
      const { choice } = await openChoices(user, 'Selected week')

      expect(choice('Notes browser')).toHaveAccessibleDescription(
        'Any note, with its path to move around',
      )
      expect(choice('Calendar')).not.toHaveAccessibleDescription()
    })

    it.each(['{Enter}', ' '])('chooses with %j, and gives the focus back', async (key) => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')

      await user.keyboard(`{End}{ArrowUp}{ArrowUp}${key}`)

      expect(choiceList()).not.toBeInTheDocument()
      expect(panelNames()).toEqual(['Calendar panel', 'Selected day panel'])
      expect(showsButton('Calendar')).toHaveFocus()
    })

    it('closes with Escape, which does nothing else', async () => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')
      await user.keyboard('{ArrowDown}')

      await user.keyboard('{Escape}')

      expect(choiceList()).not.toBeInTheDocument()
      expect(showsButton('Selected week')).toHaveFocus()
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(arrangement()).toBeInTheDocument()

      await user.keyboard('{Escape}')
      expect(arrangement()).not.toBeInTheDocument()
    })

    it('closes with a press on its button or elsewhere, and when the focus goes on', async () => {
      const { user } = await editLayout()
      await openChoices(user, 'Selected week')
      await user.click(showsButton('Selected week'))
      expect(choiceList()).not.toBeInTheDocument()
      expect(showsButton('Selected week')).toHaveFocus()

      await openChoices(user, 'Selected week')
      // A tap where nothing takes the focus.
      fireEvent.pointerDown(document.body)
      expect(choiceList()).not.toBeInTheDocument()

      await openChoices(user, 'Selected week')
      await user.tab()
      expect(choiceList()).not.toBeInTheDocument()
      expect(panel('Selected week').getByRole('button', { name: 'Remove' })).toHaveFocus()
    })

    it('moves no page: neither with the arrows, nor by a drag that starts in the list', async () => {
      const { user } = await editLayout()
      await user.click((await on(user, 'Selected week')).getByRole('button', { name: /^Move/ }))
      await user.click(showsButton('Selected week'))
      expect(choiceList()).toHaveFocus()

      await user.keyboard('{ArrowRight}{ArrowDown}{ArrowLeft}{ArrowUp}')
      expect(panelNames()).toEqual(['Selected week panel', 'Selected day panel'])
      expect(separators()[0]).toHaveAttribute('aria-orientation', 'vertical')

      const option = within(choiceList() as HTMLElement).getByRole('option', { name: 'Calendar' })
      fireEvent.pointerDown(option, at(50, 50))
      fireEvent.pointerMove(window, at(700, 580))
      expect(within(editor() as HTMLElement).queryByText(/^Moving /)).not.toBeInTheDocument()
      expect(choiceList()).toBeInTheDocument()
    })
  })
})
