import type { NoteKind, PageKind, PageTarget } from '@agendina/contract'
import { ROOT_NOTE, layoutOf } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { forgetOpenNotes } from '../notes/openNotes.ts'
import { applyTemplate } from '../templates/applyTemplate.ts'
import { replaceText, typeInto } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { savePageText } from './savePageText.ts'

const KEY = '2026-10-26'
const TODAY = 'Monday, October 26, 2026'
const HOME = '3f2a0000-0000-4000-8000-000000000001'
const SHED = '3f2a0000-0000-4000-8000-000000000002'
const TO_HOME = `[Home](/note/${HOME})`
const TO_SHED = `[Shed](/note/${SHED})`
const TO_WEEK = '[Week 52](/week/2026-12-21)'
const home: PageTarget = { kind: 'note', key: HOME }
const shed: PageTarget = { kind: 'note', key: SHED }
const week: PageTarget = { kind: 'week', key: '2026-12-21' }

interface Save {
  content: string
  baseRevision: number
  links?: PageTarget[]
}

describe('the list of links of a page', () => {
  let server: TestServer
  let api: Api
  /** The saves of texts that the app sent. */
  let sent: (Save & { path: string })[]
  /** Says what becomes of the save that is being sent. */
  let outcome: (save: Save) => 'arrives' | 'is lost' | 'is not answered'

  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      shouldAdvanceTime: true,
    })
    server = await startTestServer()
    await server.signup()
    const real = server.fetch
    api = new Api(real)
    sent = []
    outcome = () => 'arrives'
    server.fetch = async (input, init) => {
      if (init?.method !== 'PUT' || !input.startsWith('/api/notes/')) return real(input, init)
      const save = JSON.parse(init.body as string) as Save
      sent.push({ ...save, path: input.slice('/api/notes/'.length) })
      const becomes = outcome(save)
      if (becomes === 'is lost') throw new TypeError('Failed to fetch')
      const response = await real(input, init)
      if (becomes === 'is not answered') throw new TypeError('Failed to fetch')
      return response
    }
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const editor = (name = TODAY) => screen.findByRole('textbox', { name })
  const stored = async (kind: PageKind = 'day', key = KEY) => {
    const links = await server.db
      .selectFrom('note_links')
      .innerJoin('notes', 'notes.id', 'note_links.note_id')
      .select(['target_kind', 'target_key'])
      .where('notes.kind', '=', kind)
      .where('notes.key', '=', key)
      .orderBy('target_key')
      .execute()
    return links.map((link) => ({ kind: link.target_kind, key: link.target_key }))
  }
  const eventually = async (links: PageTarget[], kind?: PageKind, key?: string) => {
    await waitFor(async () => {
      expect(await stored(kind, key)).toEqual(links)
    })
  }

  it('goes with what is typed, each page once', async () => {
    renderApp(server, `/day/${KEY}`)

    typeInto(await editor(), `${TO_HOME} ${TO_WEEK} ${TO_HOME} https://a.example [x](/note/x)`)
    await later(800)
    await eventually([week, home])

    replaceText(await editor(), `only ${TO_WEEK}`)
    await later(800)
    await eventually([week])
    replaceText(await editor(), 'none')
    await later(800)
    await eventually([])
    expect(sent.map(({ links }) => links)).toEqual([[home, week], [week], []])
  })

  it('goes with what is saved on leaving the page', async () => {
    const { router } = renderApp(server, `/day/${KEY}`)
    typeInto(await editor(), TO_HOME)
    await act(() => router.navigate('/day/2026-11-20'))
    await eventually([home])

    typeInto(await editor('Friday, November 20, 2026'), TO_SHED)
    act(() => {
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    })
    await eventually([shed], 'day', '2026-11-20')
  })

  it('goes with the decision about a conflict', async () => {
    await api.saveNote('day', KEY, 'base', 0)
    const { user } = renderApp(server, `/day/${KEY}`)
    const page = await editor()
    await api.saveNote('day', KEY, `theirs ${TO_SHED}`, 1)
    replaceText(page, `mine ${TO_HOME}`)
    await later(800)

    const screenOfConflict = await screen.findByRole('group', {
      name: 'This page also changed on another device',
    })
    await user.click(within(screenOfConflict).getByRole('button', { name: 'Save page' }))

    await eventually([home, shed])
  })

  it('goes with a note that only its title brings back', async () => {
    await api.saveSettings(
      settingsWithLayout(
        layoutOf({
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
        }),
      ),
    )
    await api.createNote({ key: SHED, title: 'Shed', parentKey: ROOT_NOTE })
    await api.saveNote('note', SHED, `see ${TO_HOME}`, 1)
    const { user } = renderApp(server, `/day/${KEY}`)
    await user.click(await screen.findByRole('button', { name: /^Shed/ }))
    const title = await screen.findByRole('textbox', { name: 'Title' })
    await waitFor(() => {
      expect(title).toHaveValue('Shed')
    })
    await editor('Shed')

    await api.deleteNotes(SHED, 1)
    fireEvent.change(title, { target: { value: 'Garden shed' } })
    await later(800)

    await waitFor(async () => {
      expect(await api.getNote('note', SHED)).toMatchObject({ title: 'Garden shed' })
    })
    await eventually([home], 'note', SHED)
  })

  it('is not sent for a page that still shows its template', async () => {
    await api.saveTemplate('day', `plan ${TO_HOME}`, 0)
    const { router } = renderApp(server, `/day/${KEY}`)
    await editor()
    await later(5000)
    await act(() => router.navigate('/day/2026-11-20'))
    await editor('Friday, November 20, 2026')
    await later(5000)

    expect(sent).toEqual([])
    expect(await server.db.selectFrom('note_links').selectAll().execute()).toEqual([])
  })

  it('goes with the first text on a page made from a template', async () => {
    await api.saveTemplate('day', `plan ${TO_HOME}`, 0)
    renderApp(server, `/day/${KEY}`)

    typeInto(await editor(), ` ${TO_SHED}`)
    await later(800)

    await eventually([home, shed])
  })

  it('never keeps a text with very many links from being saved', async () => {
    renderApp(server, `/day/${KEY}`)
    const key = (i: number) => `3f2a0000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const text = Array.from({ length: 1500 }, (_, i) => `[n](/note/${key(i)})`).join('\n')

    typeInto(await editor(), text)
    await later(800)

    await waitFor(async () => {
      expect((await api.getNote('day', KEY))?.content).toBe(text)
    })
    expect(await stored()).toHaveLength(1000)
  })

  describe('after the server merged the text', () => {
    const BASE = `one ${TO_SHED}\n\ntwo\n\nthree`
    /** Theirs drops the link to the shed; mine adds one to home. */
    const THEIRS = BASE.replace(TO_SHED, 'gone')
    const MINE = BASE.replace('three', TO_HOME)
    const MERGED = THEIRS.replace('three', TO_HOME)

    const merge = async () => {
      await api.saveNote('day', KEY, BASE, 0, { links: [shed] })
      renderApp(server, `/day/${KEY}`)
      const page = await editor()
      await api.saveNote('day', KEY, THEIRS, 1, { links: [] })
      replaceText(page, MINE)
      await later(800)
    }
    const followUps = () => sent.filter(({ content }) => content === MERGED)

    it('is sent for the merged text, once', async () => {
      await merge()

      await eventually([home])
      expect((await api.getNote('day', KEY))?.revision).toBe(3)
      await later(60_000)
      expect(followUps()).toMatchObject([{ baseRevision: 3, links: [home] }])
      expect(sent).toHaveLength(2)
    })

    it.each(['is lost', 'is not answered'] as const)(
      'is sent again when that %s, and says nothing of it',
      async (first) => {
        let failures = 2
        outcome = ({ content }) => (content === MERGED && failures-- > 0 ? first : 'arrives')
        await merge()
        await waitFor(() => {
          expect(followUps()).toHaveLength(1)
        })
        const status = within(screen.getByRole('region', { name: TODAY })).getByRole('status')
        expect(status).toHaveTextContent('Saved')

        await later(60_000)

        await eventually([home])
        expect(followUps()).toHaveLength(3)
        expect((await api.getNote('day', KEY))?.revision).toBe(3)
      },
    )

    it('is sent when the answer to a save was lost, as the next try is a merge', async () => {
      await api.saveNote('day', KEY, 'one', 0)
      renderApp(server, `/day/${KEY}`)
      const page = await editor()
      let first = true
      outcome = () => {
        const becomes = first ? 'is not answered' : 'arrives'
        first = false
        return becomes
      }
      replaceText(page, `one ${TO_HOME}`)
      await later(800)
      await eventually([home])
      await later(5000)

      await waitFor(() => {
        expect(sent.map(({ baseRevision, links }) => [baseRevision, links])).toEqual([
          [1, [home]],
          [1, [home]],
          [2, [home]],
        ])
      })
      expect(await stored()).toEqual([home])
      expect((await api.getNote('day', KEY))?.revision).toBe(2)
    })

    it('is sent also when the merged text is what was sent', async () => {
      await api.saveNote('day', KEY, `one\n\n${TO_SHED}\n\nthree`, 0, { links: [shed] })
      renderApp(server, `/day/${KEY}`)
      const page = await editor()
      // Both take the link away; the other release sends no list.
      await api.saveNote('day', KEY, 'one\n\ntwo\n\nthree', 1)
      replaceText(page, `one\n\ntwo\n\n${TO_HOME}`)
      await later(800)

      await eventually([home])
      expect(sent.map(({ content }) => content)).toEqual([
        `one\n\ntwo\n\n${TO_HOME}`,
        `one\n\ntwo\n\n${TO_HOME}`,
      ])
    })

    it('is that of the newest text when more was saved before it was sent again', async () => {
      let fails = true
      outcome = ({ content }) => (content === MERGED && fails ? 'is lost' : 'arrives')
      await merge()
      await waitFor(() => {
        expect(followUps()).toHaveLength(1)
      })
      fails = false
      await api.saveNote('day', KEY, `${MERGED} ${TO_WEEK}`, 3, { links: [home, week] })

      await later(60_000)

      expect(await stored()).toEqual([week, home])
      expect(sent.at(-1)).toMatchObject({ baseRevision: 4, links: [home, week] })
      expect(await api.getNote('day', KEY)).toMatchObject({
        content: `${MERGED} ${TO_WEEK}`,
        revision: 4,
      })
    })

    it('is not tried again when the server refuses it', async () => {
      await merge()
      await eventually([home])
      const { fetch } = server
      let refused = 0
      server.fetch = (input, init) => {
        if (!(init?.body as string | undefined)?.includes('"baseRevision":5'))
          return fetch(input, init)
        refused++
        return Promise.resolve(Response.json({ error: 'invalid_request' }, { status: 400 }))
      }
      await api.saveNote('day', KEY, `${MERGED}\n\nmore`, 3)
      const mine = new Api((input, init) => server.fetch(input, init))
      const result = await savePageText(mine, 'day', KEY, `new\n\n${MERGED}`, 3)
      expect(result).toMatchObject({ status: 'saved', merged: true, note: { revision: 5 } })

      await later(120_000)

      expect(refused).toBe(1)
    })

    it('is not tried again once its account signed out', async () => {
      await api.saveNote('day', KEY, BASE, 0, { links: [shed] })
      await api.saveNote('day', KEY, THEIRS, 1, { links: [] })
      let ended = false
      let requests = 0
      const mine = new Api(
        (input, init) => {
          requests++
          return server.fetch(input, init)
        },
        () => ended,
      )
      outcome = ({ content }) => (content === MERGED ? 'is lost' : 'arrives')
      await savePageText(mine, 'day', KEY, MINE, 1)
      await waitFor(() => {
        expect(followUps()).toHaveLength(1)
      })
      ended = true
      const before = requests

      await later(120_000)

      expect(requests).toBe(before)
    })

    it('does not bring back a note that is deleted by then', async () => {
      await api.createNote({ key: SHED, title: 'Shed', parentKey: ROOT_NOTE })
      await api.saveNote('note', SHED, 'a\n\nb', 1)
      const appApi = new Api((input, init) => server.fetch(input, init))
      await api.saveNote('note', SHED, 'a2\n\nb', 2)
      outcome = ({ baseRevision }) => (baseRevision === 2 ? 'arrives' : 'is lost')
      await savePageText(appApi, 'note', SHED, `a\n\n${TO_HOME}`, 2, {})
      outcome = () => 'arrives'
      await api.deleteNotes(SHED, 1)

      await later(120_000)

      expect(await api.getNote('note', SHED)).toBeNull()
      expect(await stored('note', SHED)).toEqual([])
    })
  })

  it.each(['day', 'week'] as const)(
    'never writes back a %s that is deleted by then',
    async (kind) => {
      await api.saveNote(kind, KEY, 'a\n\nb', 0)
      await api.saveNote(kind, KEY, 'a2\n\nb', 1)
      const appApi = new Api((input, init) => server.fetch(input, init))
      const lists = holdRequests(server, /^PUT /)
      // The save itself arrives; the list for the merged text is held back.
      const saving = savePageText(appApi, kind, KEY, `a\n\n${TO_HOME}`, 1, {})
      await waitFor(() => {
        expect(lists.count()).toBe(1)
      })
      const again = holdRequests(server, /^PUT /)
      await lists.release()
      await saving
      await waitFor(() => {
        expect(again.count()).toBe(1)
      })
      const res = await server.fetch(`/api/notes/${kind}/${KEY}?baseRevision=3`, {
        method: 'DELETE',
      })
      expect(res.ok).toBe(true)

      await again.release()
      await later(120_000)

      expect(await api.getNote(kind, KEY)).toBeNull()
      expect(await stored(kind, KEY)).toEqual([])
    },
  )

  describe('of pages brought up to a template', () => {
    const template = async (kind: NoteKind, texts: string[]) => {
      for (const [i, text] of texts.entries()) await api.saveTemplate(kind, text, i)
      return { revision: texts.length, content: texts.at(-1) ?? '' }
    }
    const apply = (next: { revision: number; content: string }) =>
      applyTemplate(new Api((input, init) => server.fetch(input, init)), 'week', KEY, next)

    it('goes with each of them', async () => {
      const next = await template('week', ['one', `one ${TO_HOME}`])
      await api.saveNote('week', KEY, `one\n\n${TO_SHED}`, 0, { templateRevision: 1 })

      expect(await apply(next)).toMatchObject({ updated: 1 })

      await eventually([home, shed], 'week')
    })

    it('is sent for the merged text when the page changed meanwhile', async () => {
      const next = await template('week', ['one\n\ntwo', `one\n\ntwo ${TO_HOME}`])
      await api.saveNote('week', KEY, `one\n\ntwo\n\n${TO_SHED}`, 0, {
        templateRevision: 1,
        links: [shed],
      })
      const { fetch } = server
      let raced = false
      server.fetch = async (input, init) => {
        if (!raced && init?.method === 'PUT') {
          raced = true
          await api.saveNote('week', KEY, 'one\n\ntwo\n\nnothing', 1, { links: [] })
        }
        return fetch(input, init)
      }

      expect(await apply(next)).toMatchObject({ updated: 1 })

      await eventually([home], 'week')
    })
  })
})
