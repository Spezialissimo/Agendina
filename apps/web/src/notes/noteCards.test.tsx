import { ROOT_NOTE, type LayoutNode } from '@agendina/core'
import { screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'
import { titleOf } from './titleOf.ts'

vi.mock('./titleOf.ts', { spy: true })

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'

const dayAndBrowser: LayoutNode = {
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

let server: TestServer

beforeEach(async () => {
  server = await startTestServer()
  await server.signup()
  const api = new Api(server.fetch)
  await api.saveSettings(settingsWithLayout(dayAndBrowser))
  await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
  await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
})

afterEach(async () => {
  localStorage.clear()
  forgetOpenNotes()
  await server.close()
})

/** How often the card of Plan was drawn: a card asks what to call its note, text and all. */
const drawn = () =>
  vi
    .mocked(titleOf)
    .mock.calls.filter(([note]) => 'content' in note && 'key' in note && note.key === PLAN).length

it('does not draw the cards again for each key typed in the title', async () => {
  const { user } = renderApp(server, '/day/2026-10-26')
  await user.click(await screen.findByRole('button', { name: /^Apps/ }))
  const browser = await screen.findByRole('region', { name: 'Apps' })
  await within(browser).findByRole('button', { name: /^Plan/ })
  await user.click(within(browser).getByRole('textbox', { name: 'Title' }))
  const before = drawn()
  expect(before).toBeGreaterThan(0)

  await user.keyboard('abc')

  expect(within(browser).getByRole('textbox', { name: 'Title' })).toHaveValue('Appsabc')
  expect(drawn()).toBe(before)
})
