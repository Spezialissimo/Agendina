import { DEFAULT_SETTINGS } from '@agendina/contract'
import {
  DEFAULT_LAYOUTS,
  MAX_CUSTOM_LAYOUTS,
  OPEN_PLANNER,
  activeLayout,
  setWeekStrip,
  layoutsFor,
} from '@agendina/core'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'

// Monday 26 October 2026 starts ISO week 44.
const MONDAY = 'Monday, October 26, 2026'

describe('named layouts', () => {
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

  type User = ReturnType<typeof renderApp>['user']

  const page = () => within(screen.getByRole('main'))
  const list = () => within(page().getByRole('list', { name: 'Layouts' }))
  const listed = (): string[] =>
    list()
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)
  const card = (name: string) => {
    const found = list().getByRole('heading', { level: 3, name }).closest('li')
    if (found === null) throw new Error(`No card for ${name}`)
    return found
  }
  /** The layouts marked as the one in use. */
  const applied = () => listed().filter((name) => within(card(name)).queryByText('Applied'))
  const apply = async (user: User, name: string) => {
    await user.click(page().getByRole('button', { name: `Apply ${name}` }))
  }
  const panel = (name: string) => within(screen.getByRole('group', { name: `${name} panel` }))
  /** The controls of a page in the layout editor: selects it first, as only that one has them. */
  const on = async (user: User, name: string) => {
    await user.click(
      panel(name).getByRole('button', { name: new RegExp(`^${name}(, selected)?$`) }),
    )
    return panel(name)
  }
  const panelNames = () =>
    screen.queryAllByRole('group', { name: /panel$/ }).map((p) => p.getAttribute('aria-label'))
  const weekPage = () => screen.queryByRole('region', { name: 'Week 44' })
  /** The splitter between the week and the day. */
  const separator = () => {
    const found = screen
      .getAllByRole('separator', { name: 'Resize pages' })
      .find((s) => s.getAttribute('aria-orientation') === 'vertical')
    if (found === undefined) throw new Error('No splitter between the pages')
    return found
  }

  const savedLayouts = async () => (await api.settings()).layouts
  const savedDesktopNames = async () =>
    layoutsFor(await savedLayouts(), 'desktop').map((l) => l.name)
  const savedActive = async () => activeLayout(await savedLayouts(), 'desktop').name

  const start = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    await screen.findByRole('textbox', { name: MONDAY })
    return view
  }
  const openSettings = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('link', { name: 'Layout' }))
  }
  const closeSettings = async (user: User) => {
    await user.click(screen.getByRole('link', { name: 'Back to planner' }))
  }
  /** From the pages: opens the layout editor with a button in Settings, e.g. "Edit Mornings". */
  const openEditor = async (user: User, button: string) => {
    await openSettings(user)
    await user.click(page().getByRole('button', { name: button }))
    await screen.findByRole('region', { name: 'Layout' })
  }
  /** Saves, and goes on from Settings to the pages. */
  const saveEditor = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Save layout' }))
    await closeSettingsWhenShown(user)
    // The pages are back (a saved layout may have no week strip to wait for).
    await screen.findAllByRole('textbox')
  }
  /** Cancels, and goes on from Settings to the pages. */
  const cancelEditor = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await closeSettingsWhenShown(user)
  }
  const closeSettingsWhenShown = async (user: User) => {
    await user.click(await screen.findByRole('link', { name: 'Back to planner' }))
    await screen.findByRole('button', { name: 'Settings' })
  }
  /** Turns Open planner into a layout with the day page only, as a new custom layout. */
  const dayOnlyLayout = async (user: User) => {
    await openEditor(user, 'Duplicate and edit Open planner')
    await user.click((await on(user, 'Selected week')).getByRole('button', { name: 'Remove' }))
    await user.click(screen.getByRole('switch', { name: 'Week strip' }))
    await saveEditor(user)
  }

  it('offers Open planner, chosen, as the only layout at first', async () => {
    const { user } = await start()
    await openSettings(user)

    expect(listed()).toEqual(['Open planner'])
    expect(applied()).toEqual(['Open planner'])
    // A preset is only duplicated, to be edited.
    expect(page().getByRole('button', { name: 'Duplicate and edit Open planner' })).toBeVisible()
    expect(page().queryByRole('button', { name: 'Edit Open planner' })).not.toBeInTheDocument()
    expect(page().queryByRole('button', { name: 'Delete Open planner' })).not.toBeInTheDocument()
  })

  it('never lists Phone journal among the desktop layouts', async () => {
    // Even when the desktop was somehow told to show it.
    await api.saveSettings({
      ...DEFAULT_SETTINGS,
      layouts: { ...DEFAULT_LAYOUTS, active: { desktop: 'phone-journal', phone: 'phone-journal' } },
    })
    const { user } = await start()
    expect(weekPage()).toBeInTheDocument()
    await openSettings(user)

    expect(listed()).toEqual(['Open planner'])
    expect(applied()).toEqual(['Open planner'])
  })

  describe('editing a preset', () => {
    it('names the copy after it unless named otherwise', async () => {
      const { user } = await start()
      await openEditor(user, 'Duplicate and edit Open planner')

      expect(screen.getByRole('textbox', { name: 'Layout' })).toHaveValue('Open planner copy')
    })

    it('saves the result as "Open planner copy", leaving Open planner as it was', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)

      expect(weekPage()).not.toBeInTheDocument()
      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Open planner copy'])
      expect(applied()).toEqual(['Open planner copy'])

      await apply(user, 'Open planner')
      await closeSettings(user)
      expect(weekPage()).toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedActive()).toBe('Open planner')
      })
    })

    it('duplicates it even when nothing was changed', async () => {
      const { user } = await start()
      await openEditor(user, 'Duplicate and edit Open planner')
      await saveEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Open planner copy'])
      expect(applied()).toEqual(['Open planner copy'])
    })
  })

  describe('custom layouts', () => {
    it('are created from the layout on show, numbered, and kept', async () => {
      const { user } = await start()
      await openEditor(user, 'New layout')
      // It starts as the layout on show.
      expect(panel('Selected week')).toBeDefined()
      await saveEditor(user)
      await openEditor(user, 'New layout')
      await saveEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Custom layout 1', 'Custom layout 2'])
      expect(applied()).toEqual(['Custom layout 2'])
      await waitFor(async () => {
        expect(await savedDesktopNames()).toEqual([
          'Open planner',
          'Custom layout 1',
          'Custom layout 2',
        ])
      })
      expect(await savedActive()).toBe('Custom layout 2')
    })

    it('are not created when the editor is cancelled', async () => {
      const { user } = await start()
      await openEditor(user, 'New layout')
      await cancelEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner'])
    })

    it('are edited in place', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)
      await openEditor(user, 'Edit Open planner copy')
      await user.click(
        (await on(user, 'Selected day')).getByRole('button', { name: 'Add a page below' }),
      )
      await saveEditor(user)

      // The page added is the first one the layout did not show: the week.
      expect(await screen.findByRole('region', { name: 'Week 44' })).toBeInTheDocument()
      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Open planner copy'])
    })

    it('are edited from their card when not on show, and then shown', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)
      await openSettings(user)
      await apply(user, 'Open planner')
      await user.click(page().getByRole('button', { name: 'Edit Open planner copy' }))

      expect(panelNames()).toEqual(['Selected day panel'])
      await user.click(
        (await on(user, 'Selected day')).getByRole('button', { name: 'Add a page below' }),
      )
      await saveEditor(user)

      expect(await screen.findByRole('region', { name: 'Week 44' })).toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedActive()).toBe('Open planner copy')
      })
      expect(await savedDesktopNames()).toEqual(['Open planner', 'Open planner copy'])
    })

    it('are renamed in the layout editor', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)
      await openEditor(user, 'Edit Open planner copy')

      const name = screen.getByRole('textbox', { name: 'Layout' })
      expect(name).toHaveValue('Open planner copy')
      await user.clear(name)
      await user.type(name, 'Mornings')
      await saveEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Mornings'])
      await waitFor(async () => {
        expect(await savedDesktopNames()).toEqual(['Open planner', 'Mornings'])
      })
    })

    it('are named when created', async () => {
      const { user } = await start()
      await openEditor(user, 'New layout')
      await user.clear(screen.getByRole('textbox', { name: 'Layout' }))
      await user.type(screen.getByRole('textbox', { name: 'Layout' }), 'Evenings')
      await saveEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Evenings'])
    })

    it('keep their name when the editor is cancelled or the name left blank', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)

      await openEditor(user, 'Edit Open planner copy')
      await user.type(screen.getByRole('textbox', { name: 'Layout' }), ' and more')
      await cancelEditor(user)
      await openEditor(user, 'Edit Open planner copy')
      expect(screen.getByRole('textbox', { name: 'Layout' })).toHaveValue('Open planner copy')
      await user.clear(screen.getByRole('textbox', { name: 'Layout' }))
      await saveEditor(user)

      await openSettings(user)
      expect(listed()).toEqual(['Open planner', 'Open planner copy'])
    })

    it('are deleted only once confirmed', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)
      await openSettings(user)

      await user.click(page().getByRole('button', { name: 'Delete Open planner copy' }))
      expect(page().getByText('Delete “Open planner copy”?')).toBeInTheDocument()
      await user.click(page().getByRole('button', { name: 'Keep' }))

      expect(listed()).toEqual(['Open planner', 'Open planner copy'])
      expect(applied()).toEqual(['Open planner copy'])
      // Longer than the delay settings are saved after.
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(await savedDesktopNames()).toEqual(['Open planner', 'Open planner copy'])
    })

    it('are deleted; deleting the one on show goes back to Open planner', async () => {
      const { user } = await start()
      await dayOnlyLayout(user)
      await openSettings(user)

      await user.click(page().getByRole('button', { name: 'Delete Open planner copy' }))
      await user.click(page().getByRole('button', { name: 'Delete layout' }))

      expect(listed()).toEqual(['Open planner'])
      expect(applied()).toEqual(['Open planner'])
      await closeSettings(user)
      expect(weekPage()).toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedDesktopNames()).toEqual(['Open planner'])
      })
    })
  })

  describe('the cards', () => {
    const actions = (name: string) =>
      within(card(name))
        .getAllByRole('button')
        .map((button) => button.textContent)
    const saveMine = () => api.saveSettings(settingsWithLayout(setWeekStrip(OPEN_PLANNER, false)))

    it('marks the layout in use as Applied, and applies another', async () => {
      await saveMine()
      const { user } = await start()
      await openSettings(user)
      expect(applied()).toEqual(['Custom layout 1'])

      await apply(user, 'Open planner')

      expect(applied()).toEqual(['Open planner'])
      expect(within(card('Open planner')).getByText('Applied')).toHaveFocus()
      expect(page().queryByRole('button', { name: 'Apply Open planner' })).not.toBeInTheDocument()
      await closeSettings(user)
      expect(screen.getByRole('navigation', { name: 'Week' })).toBeInTheDocument()
      await waitFor(async () => {
        expect(await savedActive()).toBe('Open planner')
      })
    })

    it('shows every action of a layout without pointing at it', async () => {
      await saveMine()
      const { user } = await start()
      await openSettings(user)

      expect(actions('Open planner')).toEqual(['Apply', 'Duplicate and edit'])
      expect(actions('Custom layout 1')).toEqual(['Edit', 'Duplicate', 'Delete'])
      for (const button of page().getAllByRole('button')) expect(button).toBeVisible()
    })

    it('duplicates a layout after it, without applying the copy', async () => {
      await saveMine()
      const { user } = await start()
      await openSettings(user)

      await user.click(page().getByRole('button', { name: 'Duplicate Custom layout 1' }))

      expect(listed()).toEqual(['Open planner', 'Custom layout 1', 'Custom layout 1 copy'])
      expect(applied()).toEqual(['Custom layout 1'])
      expect(page().getByRole('button', { name: 'Duplicate Custom layout 1' })).toHaveFocus()
      await waitFor(async () => {
        expect(await savedDesktopNames()).toEqual([
          'Open planner',
          'Custom layout 1',
          'Custom layout 1 copy',
        ])
      })
    })

    it('confirms a deletion on the card, with Keep focused', async () => {
      await saveMine()
      const { user, router } = await start()
      await openSettings(user)

      await user.click(page().getByRole('button', { name: 'Delete Custom layout 1' }))

      const confirm = screen.getByRole('alertdialog', { name: 'Delete “Custom layout 1”?' })
      // On the card of that layout.
      expect(confirm.closest('li')?.querySelector('.layout-preview')).not.toBeNull()
      expect(confirm).toHaveAccessibleDescription('Only the layout goes. Your writing stays.')
      expect(within(confirm).getByRole('button', { name: 'Keep' })).toHaveFocus()

      await user.keyboard('{Escape}')

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/layout')
      expect(listed()).toEqual(['Open planner', 'Custom layout 1'])
      expect(page().getByRole('button', { name: 'Delete Custom layout 1' })).toHaveFocus()

      // With nothing to cancel, Escape leaves Settings.
      await user.keyboard('{Escape}')
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it.each(['the heading', 'nothing'])(
      'keeps the layout on Escape while asking, with the focus on %s',
      async (where) => {
        await saveMine()
        const { user, router } = await start()
        await openSettings(user)
        await user.click(page().getByRole('button', { name: 'Delete Custom layout 1' }))
        if (where === 'the heading') {
          await user.click(page().getByRole('heading', { level: 2, name: 'Layout' }))
        } else {
          act(() => {
            ;(document.activeElement as HTMLElement).blur()
          })
        }

        await user.keyboard('{Escape}')

        expect(router.state.location.pathname).toBe('/day/2026-10-26/settings/layout')
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        expect(listed()).toEqual(['Open planner', 'Custom layout 1'])
        expect(page().getByRole('button', { name: 'Delete Custom layout 1' })).toHaveFocus()
      },
    )

    it('keeps the focus on the page after a deletion', async () => {
      await saveMine()
      const { user } = await start()
      await openSettings(user)

      await user.click(page().getByRole('button', { name: 'Delete Custom layout 1' }))
      await user.click(page().getByRole('button', { name: 'Delete layout' }))

      expect(page().getByRole('heading', { level: 2, name: 'Layout' })).toHaveFocus()
    })
  })

  describe('switching layouts', () => {
    it('keeps the splitter sizes of each layout', async () => {
      const { user } = await start()
      separator().focus()
      await user.keyboard('{ArrowRight}{ArrowRight}')
      expect(separator()).toHaveAttribute('aria-valuenow', '55')
      await openEditor(user, 'New layout')
      await saveEditor(user)
      separator().focus()
      await user.keyboard('{ArrowRight}{ArrowRight}')
      expect(separator()).toHaveAttribute('aria-valuenow', '65')

      await openSettings(user)
      await apply(user, 'Open planner')
      await closeSettings(user)
      expect(separator()).toHaveAttribute('aria-valuenow', '55')

      await openSettings(user)
      await apply(user, 'Custom layout 1')
      await closeSettings(user)
      expect(separator()).toHaveAttribute('aria-valuenow', '65')
    })

    it('shows the chosen layout after a reload', async () => {
      const first = await start()
      await dayOnlyLayout(first.user)
      await openSettings(first.user)
      await apply(first.user, 'Open planner')
      await apply(first.user, 'Open planner copy')
      await waitFor(async () => {
        expect(await savedActive()).toBe('Open planner copy')
      })
      first.unmount()

      await start()
      expect(weekPage()).not.toBeInTheDocument()
    })
  })

  it('draws the drawers on the layout card', async () => {
    await api.saveSettings(
      settingsWithLayout({
        weekStrip: true,
        main: OPEN_PLANNER.main,
        drawers: {
          left: {
            node: {
              type: 'panel',
              id: 'tomorrow',
              panel: { type: 'note', kind: 'day', offset: 1 },
            },
            size: 0.3,
            closeOnBlur: true,
          },
        },
      }),
    )
    const { user } = await start()
    await openSettings(user)

    expect(card('Custom layout 1').querySelectorAll('[data-drawer]')).toHaveLength(1)
    expect(card('Custom layout 1').querySelector('[data-drawer="left"]')).toHaveTextContent(
      'Day after',
    )
    expect(card('Open planner').querySelector('[data-drawer]')).toBeNull()
  })

  it('names the notes browser "Notes" on a layout card', async () => {
    await api.saveSettings(
      settingsWithLayout({
        type: 'split',
        id: 'pages',
        direction: 'row',
        children: [
          { size: 0.5, node: { type: 'panel', id: 'b', panel: { type: 'notesBrowser' } } },
          {
            size: 0.5,
            node: { type: 'panel', id: 'd', panel: { type: 'note', kind: 'day', offset: 0 } },
          },
        ],
      }),
    )
    const { user } = await start()
    await openSettings(user)

    const boxes = card('Custom layout 1').querySelectorAll('.layout-preview-page')
    expect([...boxes].map((box) => box.textContent)).toEqual(['Notes', 'Day'])
  })

  it('draws the week strip along the top of a layout card when its switch is on', async () => {
    await api.saveSettings(settingsWithLayout(setWeekStrip(OPEN_PLANNER, false)))
    const { user } = await start()
    await openSettings(user)

    const preview = (name: string) => card(name).querySelector('.layout-preview')
    expect(preview('Open planner')?.firstElementChild).toHaveClass('layout-preview-strip')
    expect(preview('Custom layout 1')?.querySelector('.layout-preview-strip')).toBeNull()
  })

  describe(`with ${String(MAX_CUSTOM_LAYOUTS)} custom layouts`, () => {
    beforeEach(async () => {
      const custom = Array.from({ length: MAX_CUSTOM_LAYOUTS }, (_, i) => ({
        id: `custom-${String(i + 1)}`,
        name: `Custom layout ${String(i + 1)}`,
        layout: OPEN_PLANNER,
      }))
      await api.saveSettings({
        ...DEFAULT_SETTINGS,
        layouts: { ...DEFAULT_LAYOUTS, custom, active: { ...DEFAULT_LAYOUTS.active } },
      })
    })

    it('offers no new layout until one is deleted', async () => {
      const { user } = await start()
      await openSettings(user)

      expect(page().getByRole('button', { name: 'New layout' })).toBeDisabled()
      expect(page().getByRole('button', { name: 'Duplicate and edit Open planner' })).toBeDisabled()
      expect(page().getByText(/Delete a layout to make another/)).toBeInTheDocument()
      expect(page().getByRole('button', { name: 'Edit Custom layout 1' })).toBeEnabled()

      await user.click(page().getByRole('button', { name: 'Delete Custom layout 100' }))
      await user.click(page().getByRole('button', { name: 'Delete layout' }))

      expect(page().getByRole('button', { name: 'New layout' })).toBeEnabled()
      expect(page().getByRole('button', { name: 'Duplicate and edit Open planner' })).toBeEnabled()
    })

    it('says why above the cards, near where the focus goes', async () => {
      const full = await api.settings()
      await api.saveSettings({
        ...full,
        layouts: { ...full.layouts, custom: full.layouts.custom.slice(1) },
      })
      const { user } = await start()
      await openSettings(user)
      expect(page().queryByText(/Delete a layout to make another/)).not.toBeInTheDocument()

      await user.click(page().getByRole('button', { name: 'Duplicate Custom layout 2' }))

      expect(page().getByRole('heading', { level: 2, name: 'Layout' })).toHaveFocus()
      const why = page().getByText(/Delete a layout to make another/)
      const cards = page().getByRole('list', { name: 'Layouts' })
      expect(why.compareDocumentPosition(cards)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })

    it('does not offer to edit Open planner from the command palette', async () => {
      const { user } = await start()

      await user.keyboard('{Meta>}k{/Meta}')
      await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'edit')

      expect(screen.getByRole('option', { name: /Edit day template/ })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: /Edit layout/ })).not.toBeInTheDocument()
    })
  })
})
