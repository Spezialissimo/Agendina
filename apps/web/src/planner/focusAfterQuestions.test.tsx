import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText } from '../test/editor.ts'
import { tap } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

const TODAY = 'Monday, October 26, 2026'
const TITLE = 'This page also changed on another device'

describe('where the focus goes', () => {
  let server: TestServer
  let api: Api

  beforeEach(async () => {
    localStorage.clear()
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.saveNote('day', '2026-10-26', 'a\nb\nc', 0)
  })

  afterEach(async () => {
    await server.close()
  })

  const open = async () => {
    const view = renderApp(server, '/day/2026-10-26')
    const textbox = await screen.findByRole('textbox', { name: TODAY })
    await waitFor(() => {
      expect(editorText(textbox)).toBe('a\nb\nc')
    })
    return { ...view, textbox }
  }
  type View = Awaited<ReturnType<typeof open>>

  const conflict = async (view: View, { focused }: { focused: boolean }) => {
    await api.saveNote('day', '2026-10-26', 'a\nB-other\nc', 1)
    if (focused) placeCursor(view.textbox, 0)
    replaceText(view.textbox, 'a\nB-mine\nc')
    return screen.findByRole('group', { name: TITLE }, { timeout: 3000 })
  }

  const notice = () => screen.getByRole('heading', { name: TITLE }).parentElement
  const week = () => screen.findByRole('textbox', { name: 'Week 44' })

  const signOutFromPalette = async ({ user }: View) => {
    await user.keyboard('{Meta>}k{/Meta}')
    await user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'sign out{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
  }

  it('goes to the conflict notice when it takes the place of the editor typed in', async () => {
    const view = await open()

    await conflict(view, { focused: true })

    expect(notice()).toHaveFocus()
  })

  it('stays put when the editor replaced did not have it', async () => {
    const view = await open()

    await conflict(view, { focused: false })

    expect(document.body).toHaveFocus()
  })

  it('goes back to the page written in after Stay, asked from the palette', async () => {
    const view = await open()
    await conflict(view, { focused: true })
    placeCursor(await week(), 0)

    await signOutFromPalette(view)

    expect(await week()).toHaveFocus()
  })

  it('goes to the conflict notice after Stay when no page is left to write in', async () => {
    const view = await open()
    await conflict(view, { focused: true })

    await signOutFromPalette(view)

    expect(notice()).toHaveFocus()
  })

  it('leaves the keyboard down after Stay once a finger was last used', async () => {
    const view = await open()
    await conflict(view, { focused: false })
    const page = await week()
    placeCursor(page, 0)
    await view.user.keyboard('{Meta>}k{/Meta}')
    await view.user.type(screen.getByRole('combobox', { name: 'Search commands' }), 'sign out')
    tap(screen.getByRole('option', { name: /Sign out/ }))

    tap(await screen.findByRole('button', { name: 'Stay' }))

    expect(page).not.toHaveFocus()
  })

  // Safari does not focus a button that is clicked, as `fireEvent.click` does not.
  it('returns to Sign out after Stay, also where a click does not focus', async () => {
    const view = await open()
    await conflict(view, { focused: false })
    await view.user.click(screen.getByRole('button', { name: 'Settings' }))
    const button = await screen.findByRole('button', { name: 'Sign out' })
    act(() => {
      ;(document.activeElement as HTMLElement).blur()
    })

    fireEvent.click(button)
    await view.user.click(await screen.findByRole('button', { name: 'Stay' }))

    expect(button).toHaveFocus()
  })

  it('returns to the editor after Save page, also where a click does not focus', async () => {
    const view = await open()
    await conflict(view, { focused: true })

    // Safari takes it from where it was as the button is pressed.
    act(() => {
      ;(document.activeElement as HTMLElement).blur()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save page' }))

    await waitFor(async () => {
      expect(await screen.findByRole('textbox', { name: TODAY })).toHaveFocus()
    })
  })

  it('goes to the Settings button on leaving Settings with nothing to return to', async () => {
    const view = await open()
    await view.user.click(screen.getByRole('button', { name: 'Settings' }))
    await view.user.click(screen.getByRole('link', { name: 'Layout' }))
    await view.user.click(await screen.findByRole('button', { name: 'New layout' }))
    await view.user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('navigation', { name: 'Settings' })

    await view.user.keyboard('{Escape}')
    await view.user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
    })
  })
})
