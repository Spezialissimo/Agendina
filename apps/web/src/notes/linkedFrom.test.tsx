import type { PageKind } from '@agendina/contract'
import { ROOT_NOTE, layoutOf, type Layout, type LayoutNode, type Screen } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { savePageText } from '../editor/savePageText.ts'
import { forgetUnsavedOpenChildren } from '../planner/openChildren.ts'
import { forgetOpenDrawers } from '../planner/openDrawers.ts'
import { savePage } from '../templates/applyTemplate.ts'
import { editorText, replaceText, typeInto } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { PASSWORD, startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const HOME = '3f2a0000-0000-4000-8000-000000000001'
const KITCHEN = '3f2a0000-0000-4000-8000-000000000002'
const NAMELESS = '3f2a0000-0000-4000-8000-000000000003'

const MONDAY = '2026-10-26'
const DAY = 'Monday, October 26, 2026'
const WEEK = 'Week 44'
const TO_DAY = `[Monday](/day/${MONDAY})`
const TO_WEEK = `[Week 44](/week/${MONDAY})`
const TO_HOME = `[Home](/note/${HOME})`

const page = (kind: 'day' | 'week', offset = 0): LayoutNode => ({
  type: 'panel',
  id: `${kind}${String(offset)}`,
  panel: { type: 'note', kind, offset },
})
const browser: LayoutNode = { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } }
const group = (type: 'split' | 'accordion', ...children: LayoutNode[]): LayoutNode => ({
  type,
  id: `the-${type}`,
  direction: type === 'split' ? 'row' : 'column',
  children: children.map((node) => ({ node, size: 1 })),
})
const WEEK_AND_DAY = layoutOf(group('split', page('week'), page('day')))
const WITH_NOTES = layoutOf(group('split', page('day'), browser))

describe('"Linked from"', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  /** The pages whose lists the app asked for. */
  let asked: string[]

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.createNote({ key: KITCHEN, title: 'Kitchen measurements', parentKey: HOME })
    asked = []
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
    forgetOpenNotes()
    forgetUnsavedOpenChildren()
    await server.close()
  })

  /** Writes a page on the other device, over what is there. */
  const write = async (kind: PageKind, key: string, content: string) => {
    const revision = (await api.getNote(kind, key))?.revision ?? 0
    const saved = await savePageText(api, kind, key, content, revision)
    expect(saved.status).toBe('saved')
  }
  const open = async (
    layout: Layout = WEEK_AND_DAY,
    { linkedFrom = true, on = 'desktop' }: { linkedFrom?: boolean; on?: Screen } = {},
  ) => {
    const settings = settingsWithLayout(layout, { linkedFrom })
    forgetOpenDrawers(settings.layouts.active.desktop)
    await api.saveSettings(settings)
    const { fetch } = server
    server.fetch = (input, init) => {
      const [, of] = /^\/api\/notes\/(.*)\/backlinks$/.exec(input) ?? []
      if (of !== undefined) asked.push(of)
      return fetch(input, init)
    }
    return renderApp(server, `/day/${MONDAY}`, { screen: on })
  }
  const text = (name: string) => screen.findByRole('textbox', { name })
  const section = (where: string) =>
    within(screen.getByRole('region', { name: where })).queryByRole('region', {
      name: 'Linked from',
    })
  /** The entries at the end of a page: the title, then the lines. */
  const entries = (where: string) => {
    const found = section(where)
    if (found === null) return []
    return within(found)
      .getAllByRole('button')
      .map((entry) => Array.from(entry.children, (line) => line.textContent))
  }
  const shows = (where: string, expected: string[][]) =>
    waitFor(() => {
      expect(entries(where)).toEqual(expected)
    })
  const entry = (where: string, name: RegExp) =>
    within(screen.getByRole('region', { name: where })).findByRole('button', { name })
  const poll = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })

  describe('at the end of a page', () => {
    it('has a button for each page that links to it, with every line', async () => {
      await write('note', KITCHEN, `# Sizes\n\nMeasured on ${TO_DAY}: 312 cm\n- not ${TO_DAY}\n\nx`)
      // The week and its first day have the same key.
      await write('day', '2026-10-24', `> to ${TO_DAY}\n\nin ${TO_WEEK}`)
      await write('week', '2026-10-19', `wait for ${TO_DAY}`)
      await open()
      await text(DAY)

      await shows(DAY, [
        ['Kitchen measurements', 'Measured on Monday: 312 cm', 'not Monday'],
        ['Saturday, Oct 24', 'to Monday'],
        ['Week 43', 'wait for Monday'],
      ])
      await shows(WEEK, [['Saturday, Oct 24', 'in Week 44']])
      const words = [...(section(DAY)?.querySelectorAll('mark') ?? [])]
      expect(words.map((word) => word.textContent)).toEqual(Array(4).fill('Monday'))
      expect(within(screen.getByRole('region', { name: DAY })).getByText('Linked from')).toBe(
        section(DAY)?.querySelector('h3'),
      )
    })

    it('lists notes by title, then weeks and days, newest first', async () => {
      const titles = ['banana', 'Cherry', '', 'Apple', 'banana']
      for (const [i, title] of titles.entries()) {
        const key = `4a2a0000-0000-4000-8000-00000000000${String(i)}`
        await api.createNote({ key, title, parentKey: ROOT_NOTE })
        await write('note', key, `${String(i)} ${TO_DAY}`)
      }
      for (const day of ['2026-10-24', '2025-12-31', '2026-10-19', '2026-10-27']) {
        await write('day', day, TO_DAY)
      }
      await write('week', '2026-10-19', TO_DAY)
      await open()
      await text(DAY)

      await waitFor(() => {
        expect(entries(DAY)).toHaveLength(10)
      })
      expect(entries(DAY).map(([title, line]) => (line === 'Monday' ? title : line))).toEqual([
        ...['2 Monday', '3 Monday', '0 Monday', '4 Monday', '1 Monday'],
        ...[
          'Tuesday, Oct 27',
          'Saturday, Oct 24',
          'Week 43',
          'Monday, Oct 19',
          'Wednesday, Dec 31, 2025',
        ],
      ])
    })

    it('does not come before the text, which would push it down', async () => {
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      await write('day', MONDAY, 'here')
      const pages = holdRequests(server, new RegExp(`^GET .*/day/${MONDAY}$`))
      await open()
      await waitFor(() => {
        expect(pages.count()).toBe(1)
      })
      await rest()
      expect(section(DAY)).toBeNull()

      await pages.release()

      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])
    })

    it('is not there when nothing links to it', async () => {
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      await open()
      await text(WEEK)
      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])

      expect(section(WEEK)).toBeNull()
    })

    it('shows on a note, after the notes inside it, and not links of the note to itself', async () => {
      await write('note', HOME, `I am ${TO_HOME}`)
      await write('day', MONDAY, `see ${TO_HOME}`)
      await open(WITH_NOTES)
      await text(DAY)
      fireEvent.click(await screen.findByRole('button', { name: /^Home/ }))

      await shows('Home', [['Monday, Oct 26', 'see Home']])
      const inside = screen.getByRole('region', { name: /^Notes inside/ })
      expect(
        inside.compareDocumentPosition(section('Home') as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0)
    })

    it('shows on a week for a link to any of its days as a week, not for one to a day', async () => {
      await write(
        'day',
        '2026-10-01',
        'the [last](/week/2026-11-01)\n\nthe [next](/week/2026-11-02)',
      )
      await write('day', '2026-10-02', '[Sunday](/day/2026-11-01)')
      await write('week', MONDAY, `this is ${TO_WEEK}`)
      await open()

      await text(WEEK)
      await shows(WEEK, [['Thursday, Oct 1', 'the last']])
    })

    it('leaves out a page whose text no longer has the link', async () => {
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      // A release that sends no list: the server keeps the old one.
      await write('day', '2026-10-23', `to ${TO_DAY}`)
      await api.saveNote('day', '2026-10-23', 'to Monday', 1)
      expect(await api.backlinks('day', MONDAY)).toHaveLength(2)
      await open()

      await text(DAY)
      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])
    })

    it('says "Untitled" for a note without a title, and the year of a page of another', async () => {
      await api.createNote({ key: NAMELESS, title: ' ', parentKey: ROOT_NOTE })
      await write('note', NAMELESS, `to ${TO_DAY}`)
      await write('day', '2025-10-24', `to ${TO_DAY}`)
      await write('week', '2025-12-29', `to ${TO_DAY}`)
      await write('week', '2025-12-22', `to ${TO_DAY}`)
      await open()

      await text(DAY)
      await shows(DAY, [
        ['Untitled', 'to Monday'],
        ['Week 1', 'to Monday'],
        ['Week 52, 2025', 'to Monday'],
        ['Friday, Oct 24, 2025', 'to Monday'],
      ])
    })

    it('keeps unsafe text as text, with nothing in it to follow', async () => {
      await write(
        'day',
        '2026-10-24',
        `<img src=x onerror=alert(1)> [y](javascript:alert) [z](https://a.example) ${TO_DAY}`,
      )
      await open()

      await text(DAY)
      await shows(DAY, [
        ['Saturday, Oct 24', '<img src=x onerror=alert(1)> [y](javascript:alert) z Monday'],
      ])
      expect(section(DAY)?.querySelector('a, img')).toBeNull()
    })

    it('shows on the phone', async () => {
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      await open(WEEK_AND_DAY, { on: 'phone' })

      await text(DAY)
      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])
    })
  })

  describe('an entry', () => {
    it('opens a day as the week strip does', async () => {
      await write('day', '2026-10-28', `to ${TO_DAY}`)
      const { user, router } = await open()
      await text(DAY)

      await user.click(await entry(DAY, /^Wednesday, Oct 28/))

      expect(await text('Wednesday, October 28, 2026')).toHaveFocus()
      expect(router.state.location.pathname).toBe('/day/2026-10-28')
    })

    it('does nothing at the second press of a double click', async () => {
      await write('day', '2026-10-28', `to ${TO_DAY}`)
      const { router } = await open()
      await text(DAY)

      fireEvent.click(await entry(DAY, /^Wednesday/), { detail: 2 })

      expect(router.state.location.pathname).toBe(`/day/${MONDAY}`)
    })

    it('puts the cursor in a page that is on screen', async () => {
      await write('week', MONDAY, `to ${TO_DAY}`)
      const { user, router } = await open()
      await text(DAY)

      await user.click(await entry(DAY, /^Week 44/))

      expect(await text(WEEK)).toHaveFocus()
      expect(router.state.location.pathname).toBe(`/day/${MONDAY}`)
    })

    it('opens a note over the page it is in, whose list is not read while it is covered', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      const { user } = await open()
      await text(DAY)

      await user.click(await entry(DAY, /^Kitchen/))

      expect(await text('Kitchen measurements')).toHaveFocus()
      expect(screen.getByRole('button', { name: /^Back to Monday/ })).toBeVisible()
      asked = []
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      await poll()
      expect(asked).not.toContain(`day/${MONDAY}`)
      expect(asked).toContain(`note/${KITCHEN}`)
    })

    it('opens a note in the browser of the layout', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      const { user } = await open(WITH_NOTES)
      await text(DAY)

      await user.click(await entry(DAY, /^Kitchen/))

      expect(await text('Kitchen measurements')).toHaveFocus()
      expect(await text(DAY)).toBeVisible()
    })

    it('says so when its note turns out to be deleted', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      const { user } = await open()
      await text(DAY)
      const kitchen = await entry(DAY, /^Kitchen/)
      await api.deleteNotes(KITCHEN, 1)

      await user.click(kitchen)

      expect(await screen.findByText('This note was deleted.')).toBeVisible()
    })
  })

  describe('is up to date', () => {
    it('after a save here, and not before', async () => {
      await open()
      const day = await text(DAY)
      await text(WEEK)
      const saves = holdRequests(server, /^PUT .*\/day\//)

      typeInto(day, `see ${TO_WEEK}`)
      await waitFor(() => {
        expect(saves.count()).toBe(1)
      })
      await poll()
      expect(section(WEEK)).toBeNull()
      await saves.release()
      await poll()

      await shows(WEEK, [['Monday, Oct 26', 'see Week 44']])
    })

    it('after changes on another device: a link, its line, the title and a deletion', async () => {
      await open()
      await text(DAY)
      await text(WEEK)

      await write('note', KITCHEN, `on ${TO_DAY}`)
      await poll()
      await shows(DAY, [['Kitchen measurements', 'on Monday']])

      await write('note', KITCHEN, `also on ${TO_DAY}`)
      await poll()
      await shows(DAY, [['Kitchen measurements', 'also on Monday']])

      await api.updateNote(KITCHEN, { title: 'Kitchen' })
      await poll()
      await shows(DAY, [['Kitchen', 'also on Monday']])

      await api.deleteNotes(KITCHEN, 1)
      await poll()
      expect(section(DAY)).toBeNull()
    })

    it('after the server merged a save here with another one', async () => {
      await write('day', MONDAY, 'one\n\ntwo\n\nthree')
      await open()
      const day = await text(DAY)
      await text(WEEK)
      await write('day', MONDAY, `one\n\ntwo\n\nfrom there ${TO_WEEK}`)

      replaceText(day, `from here ${TO_WEEK}\n\ntwo\n\nthree`)
      await waitFor(async () => {
        const saved = await api.getNote('day', MONDAY)
        expect(saved?.content).toMatch(/^from here.*from there/s)
      })
      await poll()

      await shows(WEEK, [['Monday, Oct 26', 'from here Week 44', 'from there Week 44']])
    })

    it('after a page is brought up to its template, but not for a page that only shows it', async () => {
      const template = `- plan ${TO_WEEK}`
      await write('day', '2026-10-27', 'old')
      const saved = await api.saveTemplate('day', template, 0)
      if (saved.status !== 'saved') throw new Error('not saved')
      await open(layoutOf(group('split', page('week'), page('day'), page('day', 2))))
      await waitFor(async () => {
        expect(editorText(await text('Wednesday, October 28, 2026'))).toBe(template)
      })
      expect(section(WEEK)).toBeNull()

      const old = { key: '2026-10-27', revision: 1 }
      await savePage(api, 'day', old, 'old', template, { revision: 1, content: template })
      await poll()

      await shows(WEEK, [['Tuesday, Oct 27', 'plan Week 44']])
    })

    it('when the change comes while the list is first read', async () => {
      const lists = holdRequests(server, /backlinks$/, 'answer')
      await open()
      await text(DAY)
      await waitFor(() => {
        expect(lists.count()).toBe(2)
      })

      await write('note', KITCHEN, `on ${TO_DAY}`)
      await poll()
      await lists.release()

      await shows(DAY, [['Kitchen measurements', 'on Monday']])
    })

    it.each([
      ['for the first time', false],
      ['again', true],
    ])('when a list is read %s for longer than the polls, as somebody types', async (_, before) => {
      if (before) {
        await write('note', KITCHEN, `once ${TO_DAY}`)
        await open()
        await shows(DAY, [['Kitchen measurements', 'once Monday']])
      }
      const lists = holdRequests(server, /day.*backlinks$/, 'answer')
      if (!before) {
        await open()
        await text(DAY)
        await waitFor(() => {
          expect(lists.count()).toBe(1)
        })
      }

      asked = []
      for (const words of ['on', 'on the', 'on the last']) {
        await write('note', KITCHEN, `${words} ${TO_DAY}`)
        await poll()
      }

      // The read that is under way goes on: dropped for each change, it would never be done.
      const ofDay = () => asked.filter((page) => page === `day/${MONDAY}`).length
      expect(ofDay()).toBe(before ? 1 : 0)

      await lists.release()

      await shows(DAY, [['Kitchen measurements', 'on the last Monday']])
      expect(ofDay()).toBe(before ? 2 : 1)
    })

    it('when what changes could not be asked at the start', async () => {
      const news = holdRequests(server, /^GET .*\/api\/changes/)
      await open()
      await waitFor(() => {
        expect(news.count()).toBeGreaterThan(0)
      })
      await news.fail()
      await text(DAY)
      await text(WEEK)
      await write('note', KITCHEN, `on ${TO_DAY}`)

      await poll()

      await shows(DAY, [['Kitchen measurements', 'on Monday']])
    })

    it('at once after a note is deleted here', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      const { user } = await open(WITH_NOTES)
      await text(DAY)
      await user.click(await entry(DAY, /^Kitchen/))
      await text('Kitchen measurements')
      await user.click(screen.getByRole('button', { name: /^More/ }))
      await user.click(screen.getByRole('menuitem', { name: /^Delete/ }))
      // Only what the deletion itself does: no news from the server.
      const news = holdRequests(server, /^GET .*\/api\/changes/)
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Delete/ }),
      )

      await waitFor(() => {
        expect(section(DAY)).toBeNull()
      })
      await news.release()
    })

    it('without asking again for the page being written in', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      await open(layoutOf(page('day')))
      const day = await text(DAY)
      await shows(DAY, [['Kitchen measurements', 'on Monday']])
      asked = []

      typeInto(day, 'more')
      await waitFor(async () => {
        expect((await api.getNote('day', MONDAY))?.content).toBe('more')
      })
      await poll()

      expect(asked).toEqual([])
    })
  })

  describe('that cannot be read', () => {
    it('is not there, says nothing, and comes by itself', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const lists = holdRequests(server, /backlinks$/)
      await open()
      await text(DAY)
      await waitFor(() => {
        expect(lists.count()).toBe(2)
      })
      expect(section(DAY)).toBeNull()
      await lists.fail()
      expect(section(DAY)).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(6000))

      await shows(DAY, [['Kitchen measurements', 'on Monday']])
    })

    it('stays as it was', async () => {
      await write('note', KITCHEN, `on ${TO_DAY}`)
      await open()
      await text(DAY)
      await shows(DAY, [['Kitchen measurements', 'on Monday']])
      const lists = holdRequests(server, /backlinks$/)
      await write('note', KITCHEN, `also on ${TO_DAY}`)
      await poll()
      await waitFor(() => {
        expect(lists.count()).toBeGreaterThan(0)
      })

      await lists.fail()

      expect(entries(DAY)).toEqual([['Kitchen measurements', 'on Monday']])
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  describe('turned off in Settings', () => {
    it('is nowhere, and the server is asked for nothing', async () => {
      await write('day', '2026-10-24', `to ${TO_DAY} ${TO_WEEK} ${TO_HOME}`)
      await open(layoutOf(group('split', page('week'), page('day'), browser)), {
        linkedFrom: false,
      })
      await text(DAY)
      await text(WEEK)
      fireEvent.click(await screen.findByRole('button', { name: /^Home/ }))
      await text('Home')
      await write('day', '2026-10-23', `to ${TO_DAY}`)
      await poll()

      expect(screen.queryByText('Linked from')).toBeNull()
      expect(asked).toEqual([])
    })

    it.each(['desktop', 'phone'] as const)('is switched there, on the %s', async (on) => {
      await write('day', '2026-10-24', `to ${TO_DAY}`)
      const { user, router } = await open(WEEK_AND_DAY, { on })
      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])
      const switchIt = async () => {
        await act(() => router.navigate(`/day/${MONDAY}/settings/general`))
        await user.click(await screen.findByRole('switch', { name: 'Show Linked from' }))
        await act(() => router.navigate(`/day/${MONDAY}`))
      }

      await switchIt()
      expect(section(DAY)).toBeNull()
      await waitFor(async () => {
        expect((await api.settings()).linkedFrom).toBe(false)
      })

      await switchIt()
      await shows(DAY, [['Saturday, Oct 24', 'to Monday']])
    })
  })

  it('shows nothing of one account to the next', async () => {
    await write('note', KITCHEN, `on ${TO_DAY}`)
    await api.setInstanceSettings({ signupOpen: true })
    const { user, router } = await open()
    await shows(DAY, [['Kitchen measurements', 'on Monday']])

    await act(() => router.navigate(`/day/${MONDAY}/settings/general`))
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    await screen.findByRole('button', { name: 'Sign in' })
    const lists = holdRequests(server, /backlinks$/)
    await server.signup('other@example.com')
    await user.type(screen.getByLabelText('Email'), 'other@example.com')
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await act(() => router.navigate(`/day/${MONDAY}`))

    await text(DAY)
    expect(screen.queryByText('Linked from')).toBeNull()
    await lists.release()
    await rest()
    expect(screen.queryByText('Linked from')).toBeNull()
  })

  it('has every line of a page with very many, and draws again only what changed', async () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `${String(i)} on ${TO_DAY}`)
    await write('note', KITCHEN, lines.join('\n'))
    await write('day', '2026-10-24', `to ${TO_DAY}`)
    await open()
    await text(DAY)
    await waitFor(() => {
      expect(entries(DAY)[0]).toHaveLength(1001)
    })
    const before = await entry(DAY, /^Kitchen/)
    const line = before.lastElementChild

    await write('day', '2026-10-24', `soon to ${TO_DAY}`)
    await poll()

    await waitFor(() => {
      expect(entries(DAY)[1]).toEqual(['Saturday, Oct 24', 'soon to Monday'])
    })
    expect(before.lastElementChild).toBe(line)
  })
})
