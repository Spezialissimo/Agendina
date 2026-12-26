import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText, typeInto } from '../test/editor.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

const TODAY = 'Monday, October 26, 2026'

describe('writing on a page', () => {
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

  const stored = async (kind: 'day' | 'week', key: string) =>
    (await api.getNote(kind, key))?.content
  const editor = (name: string) => screen.findByRole('textbox', { name })
  const status = (name: string) => within(screen.getByRole('region', { name })).getByRole('status')

  it('saves what you type shortly after you stop', async () => {
    renderApp(server, '/day/2026-10-26')

    typeInto(await editor(TODAY), '- [ ] Finish report')

    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('- [ ] Finish report')
    })
    await waitFor(() => {
      expect(status(TODAY)).toHaveTextContent('Saved')
    })
  })

  it('writes on the week page too', async () => {
    renderApp(server, '/day/2026-10-26')

    typeInto(await editor('Week 44'), '| Squat | [x] |')

    await waitFor(async () => {
      expect(await stored('week', '2026-10-26')).toBe('| Squat | [x] |')
    })
  })

  it('shows the stored text as soon as the editor appears, so nothing typed can be lost', async () => {
    await api.saveNote('day', '2026-10-26', 'already written', 0)
    renderApp(server, '/day/2026-10-26')

    expect(editorText(await editor(TODAY))).toBe('already written')
  })

  it('continues from what was saved before', async () => {
    await api.saveNote('day', '2026-10-26', 'first line', 0)
    renderApp(server, '/day/2026-10-26')

    const textbox = await editor(TODAY)
    await waitFor(() => {
      expect(editorText(textbox)).toBe('first line')
    })
    typeInto(textbox, '\nsecond line')

    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('first line\nsecond line')
    })
    expect((await api.getNote('day', '2026-10-26'))?.revision).toBe(2)
  })

  it('saves immediately when you move to another day', async () => {
    const { user, router } = renderApp(server, '/day/2026-10-26')

    typeInto(await editor(TODAY), 'quick note')
    await user.keyboard('{Meta>}{Shift>}[Period]{/Shift}{/Meta}')

    expect(router.state.location.pathname).toBe('/day/2026-10-27')
    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('quick note')
    })
  })

  it('marks the day as written in the week strip', async () => {
    renderApp(server, '/day/2026-10-26')

    typeInto(await editor(TODAY), 'something')

    expect(
      await screen.findByRole('link', { name: 'Mon 26, today, written' }, { timeout: 3000 }),
    ).toBeInTheDocument()
  })

  it('takes in changes saved meanwhile from another device', async () => {
    await api.saveNote('day', '2026-10-26', '- [ ] Call dentist\n- [ ] Run 5km', 0)
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)
    await waitFor(() => {
      expect(editorText(textbox)).toBe('- [ ] Call dentist\n- [ ] Run 5km')
    })

    await api.saveNote('day', '2026-10-26', '- [x] Call dentist\n- [ ] Run 5km', 1) // the phone
    typeInto(textbox, '\nFelt good')

    await waitFor(() => {
      expect(editorText(textbox)).toBe('- [x] Call dentist\n- [ ] Run 5km\nFelt good')
    })
    expect(await stored('day', '2026-10-26')).toBe('- [x] Call dentist\n- [ ] Run 5km\nFelt good')
  })

  it('stops and asks how to resolve when the same line was changed elsewhere', async () => {
    await api.saveNote('day', '2026-10-26', 'Run 5km', 0)
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)
    await waitFor(() => {
      expect(editorText(textbox)).toBe('Run 5km')
    })

    await api.saveNote('day', '2026-10-26', 'Run 10km', 1)
    replaceText(textbox, 'Run 8km')

    await waitFor(() => {
      expect(status(TODAY)).toHaveTextContent('Conflict')
    })
    // Your text is kept in the resolve panel (see conflicts.test.tsx), never overwritten.
    const resolver = screen.getByRole('group', { name: 'This page also changed on another device' })
    expect(within(resolver).getByRole('radio', { name: /Keep mine/ })).toHaveAccessibleDescription(
      'Run 8km',
    )
    expect(await stored('day', '2026-10-26')).toBe('Run 10km')
  })

  it('keeps your text while offline and saves when the connection is back', async () => {
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)

    server.setOffline(true)
    typeInto(textbox, 'written on the train')
    await waitFor(() => {
      expect(status(TODAY)).toHaveTextContent('Offline')
    })

    server.setOffline(false)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('written on the train')
    })
    await waitFor(() => {
      expect(status(TODAY)).toHaveTextContent('Saved')
    })
  })

  it('keeps the page and what was typed when the connection drops after it opened', async () => {
    const fetch = server.fetch
    let failedSessionChecks = 0
    server.fetch = async (input, init) => {
      try {
        return await fetch(input, init)
      } catch (error) {
        if (input.includes('/api/auth/state')) failedSessionChecks++
        throw error
      }
    }
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)

    server.setOffline(true)
    typeInto(textbox, 'written on a flaky connection')
    // The browser reports the connection back while the server still cannot be reached.
    act(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => {
      expect(failedSessionChecks).toBe(1)
    })

    expect(screen.queryByText(/You're offline/)).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: TODAY })).toBe(textbox)
    expect(editorText(textbox)).toBe('written on a flaky connection')

    server.setOffline(false)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('written on a flaky connection')
    })
  })

  it('shows what another device wrote when you come back to the window', async () => {
    await api.saveNote('day', '2026-10-26', 'from the laptop', 0)
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)
    await waitFor(() => {
      expect(editorText(textbox)).toBe('from the laptop')
    })

    await api.saveNote('day', '2026-10-26', 'from the laptop\nfrom the phone', 1)
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    await waitFor(() => {
      expect(editorText(textbox)).toBe('from the laptop\nfrom the phone')
    })
  })

  it('warns before closing the tab with unsaved text', async () => {
    renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)
    server.setOffline(true)
    typeInto(textbox, 'not saved yet')

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('ticks the to-do on the cursor’s line with ⌘↩', async () => {
    await api.saveNote('day', '2026-10-26', '- [ ] Finish report\n- [ ] Call dentist', 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const textbox = await editor(TODAY)
    placeCursor(textbox, '- [ ] Call'.length + '- [ ] Finish report\n'.length)

    await user.keyboard('{Meta>}{Enter}{/Meta}')

    expect(editorText(textbox)).toBe('- [ ] Finish report\n- [x] Call dentist')
    await waitFor(async () => {
      expect(await stored('day', '2026-10-26')).toBe('- [ ] Finish report\n- [x] Call dentist')
    })
  })

  it('adds a table column from the command palette, on the page being edited', async () => {
    const table = '| Exercise | Mo |\n|---|---|\n| Squat | [x] |'
    await api.saveNote('week', '2026-10-26', table, 0)
    const { user } = renderApp(server, '/day/2026-10-26')
    const week = await editor('Week 44')
    placeCursor(week, table.indexOf('Mo') + 1)

    await user.keyboard('{Meta>}{k}{/Meta}')
    await user.keyboard('add table column{Enter}')

    expect(editorText(week)).toBe(
      '| Exercise | Mo  |     |\n| -------- | --- | --- |\n| Squat    | [x] | [ ] |',
    )
  })

  it('does not offer editing on read-only neighbour pages', async () => {
    renderApp(server, '/day/2026-10-26')
    await editor(TODAY)
    await editor('Week 44')

    expect(screen.getAllByRole('textbox')).toHaveLength(2)
  })
})
