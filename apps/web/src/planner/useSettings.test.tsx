import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api } from '../api/client.ts'
import { holdSaves } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'

describe('a setting changed while another is being saved', () => {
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

  it.each([
    ['arrives', true],
    ['fails', false],
  ])('is sent after it, when the first save %s', async (_how, arrives) => {
    const saves = holdSaves(server)
    const { user } = renderApp(server, '/day/2026-10-26/settings/general')
    const firstDay = () => screen.getByRole('combobox', { name: 'Week starts on' })
    await screen.findByRole('combobox', { name: 'Week starts on' })

    await user.selectOptions(firstDay(), 'Sunday')
    await waitFor(() => {
      expect(saves.sent).toHaveLength(1)
    })
    await user.selectOptions(firstDay(), 'Saturday')
    // Longer than a change waits before it is sent: one request at a time, so that the older
    // cannot arrive last.
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(saves.sent).toHaveLength(1)

    await saves.release(arrives)
    await waitFor(() => {
      expect(saves.sent).toHaveLength(2)
    })
    await saves.release()

    await waitFor(async () => {
      expect((await api.settings()).weekRule.firstDay).toBe(6)
    })
    expect(firstDay()).toHaveDisplayValue('Saturday')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
