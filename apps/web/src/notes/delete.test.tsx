import { ROOT_NOTE, buildNoteTree, layoutOf, type LayoutNode } from '@agendina/core'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { editorText, placeCursor, replaceText } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes, rememberTree } from './openNotes.ts'

const key = (n: number) => `3f2a0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const APPS = key(1)
const PLAN = key(2)
const IDEAS = key(3)
const LATER = key(4)
const HOME = key(5)
const NEW = key(6)
const DAY = 'Monday, October 26, 2026'
const PALETTE = '{Meta>}k{/Meta}'
const FAILED = 'The note could not be deleted.'
const CHANGED = 'The notes inside it changed meanwhile. Nothing was deleted.'

const dayAndNotes: LayoutNode = {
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

describe('deleting a note', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api
  let layoutId: string

  beforeEach(async () => {
    let made = 0
    server = await startTestServer({
      now: () => new Date(Date.parse('2026-10-26T09:00:00Z') + 1000 * made++),
    })
    await server.signup()
    api = new Api(server.fetch)
    const settings = settingsWithLayout(layoutOf(dayAndNotes))
    layoutId = settings.layouts.active.desktop
    await api.saveSettings(settings)
    // Notes / Apps / Plan / Ideas / Later, and Notes / Home
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.createNote({ key: IDEAS, title: 'Ideas', parentKey: PLAN })
    await api.createNote({ key: LATER, title: 'Later', parentKey: IDEAS })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
  })

  afterEach(async () => {
    // First: an app still on screen would remember its open notes for the next test.
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  const browser = () => {
    const found = document.querySelector<HTMLElement>('[data-page-kind="note"]')
    if (found === null) throw new Error('No notes browser on screen')
    return found
  }
  const open = async (at: string, title: string) => {
    localStorage.setItem('agendina.notes', JSON.stringify({ [layoutId]: at }))
    const view = renderApp(server, '/day/2026-10-26')
    await text(DAY)
    await text(title)
    return view
  }
  type User = Awaited<ReturnType<typeof open>>['user']
  const more = () => within(browser()).getByRole('button', { name: 'More for this note' })
  const dialog = () => screen.queryByRole('alertdialog')
  const inDialog = () => within(screen.getByRole('alertdialog'))
  const keep = () => inDialog().getByRole('button', { name: 'Keep' })
  const go = () => inDialog().getByRole('button', { name: /^Delete/ })
  const ask = async (user: User) => {
    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    await inDialog().findByRole('button', { name: /^Delete \d/ })
  }
  const closed = () =>
    waitFor(() => {
      expect(dialog()).not.toBeInTheDocument()
    })
  const standsOn = (title: string) =>
    waitFor(() => {
      expect(browser()).toHaveAccessibleName(title)
    })
  const card = (name: RegExp) => within(browser()).findByRole('button', { name })
  const typeTitle = async (value: string) => {
    fireEvent.change(await text('Title'), { target: { value } })
  }
  const news = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })
  /** The titles of all notes that the server has. */
  const notes = async () => (await api.noteTree()).map(({ title }) => title)
  const ALL = ['Apps', 'Plan', 'Ideas', 'Later', 'Home']
  /** From here on, timers move by `later`. */
  const fakeTimers = () =>
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      shouldAdvanceTime: true,
    })
  const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  describe('the question', () => {
    it.each([
      [
        LATER,
        'Later',
        '1 note',
        '“Later” has no notes inside it. Links to it keep their words, but no longer open anything.',
      ],
      [
        IDEAS,
        'Ideas',
        '2 notes',
        '“Ideas” and the note inside it. Links to them keep their words, but no longer open anything.',
      ],
      [
        APPS,
        'Apps',
        '4 notes',
        '“Apps”, the note inside it and 2 deeper down. Links to them keep their words, but no longer open anything.',
      ],
    ])('counts every level: %s', async (at, title, count, words) => {
      const { user } = await open(at, title)
      await ask(user)

      expect(dialog()).toHaveAccessibleName(`Delete ${count}?`)
      expect(dialog()).toHaveAccessibleDescription(words)
      expect(go()).toHaveTextContent(`Delete ${count}`)
      expect(keep()).toHaveFocus()
    })

    it('says how many are inside when there are more', async () => {
      await api.createNote({ key: NEW, title: 'Tables', parentKey: APPS })
      const { user } = await open(APPS, 'Apps')
      await ask(user)

      expect(dialog()).toHaveAccessibleName('Delete 5 notes?')
      expect(dialog()).toHaveAccessibleDescription(
        /^“Apps”, the 2 notes inside it and 2 deeper down\./,
      )
    })

    it.each(['Keep', '{Escape}'])('deletes nothing with %s', async (how) => {
      const { user } = await open(PLAN, 'Plan')
      await ask(user)

      if (how === 'Keep') await user.click(keep())
      else await user.keyboard(how)

      expect(dialog()).not.toBeInTheDocument()
      expect(more()).toHaveFocus()
      expect(await notes()).toEqual(ALL)
    })

    it('goes when the browser goes back', async () => {
      const { user, router } = await open(APPS, 'Apps')
      await user.click(await card(/^Plan/))
      await text('Plan')
      await ask(user)

      await act(() => router.navigate(-1))

      expect(dialog()).not.toBeInTheDocument()
      await standsOn('Apps')
      expect(await notes()).toEqual(ALL)
    })

    it('goes when the note is deleted elsewhere meanwhile', async () => {
      const { user } = await open(PLAN, 'Plan')
      await ask(user)

      await api.deleteNotes(PLAN, 3)
      await news()

      await closed()
      await standsOn('Apps')
    })
  })

  it('deletes everything inside, and stands on the note above with the focus', async () => {
    const { user } = await open(PLAN, 'Plan')
    await ask(user)

    await user.click(go())

    await closed()
    await standsOn('Apps')
    expect(browser()).toHaveFocus()
    expect(await notes()).toEqual(['Apps', 'Home'])
    expect(within(browser()).queryByRole('button', { name: /^Plan/ })).not.toBeInTheDocument()
  })

  it('never shows a deleted note with Back and Forward, over several entries', async () => {
    const { user, router } = await open(APPS, 'Apps')
    await user.click(await card(/^Plan/))
    await text('Plan')
    await user.click(await card(/^Ideas/))
    await text('Ideas')
    await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
    await text('Plan')
    await ask(user)
    await user.click(go())
    await closed()
    await standsOn('Apps')

    const seen = new Set<string>()
    const look = new MutationObserver(() => seen.add(browser().dataset.pageKey ?? ''))
    look.observe(document.body, { subtree: true, childList: true, attributes: true })
    for (const step of [-1, -1, -1, 1, 1, 1]) {
      await act(() => router.navigate(step))
      await act(rest)
      await standsOn('Apps')
    }
    look.disconnect()

    expect([...seen].filter((each) => each !== APPS)).toEqual([])
  })

  it('shows a note with Back that another device brought back', async () => {
    const { user, router } = await open(APPS, 'Apps')
    await user.click(await card(/^Plan/))
    await text('Plan')
    await user.click(await card(/^Ideas/))
    await text('Ideas')
    await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
    await text('Plan')
    await ask(user)
    await user.click(go())
    await closed()
    await api.saveNote('note', IDEAS, 'typed elsewhere', 1, { title: 'Ideas', parentKey: PLAN })
    await news()
    await act(rest)

    await act(() => router.navigate(-1))

    expect(editorText(await text('Ideas'))).toBe('typed elsewhere')
    expect(await notes()).toEqual(['Apps', 'Ideas', 'Home'])
  })

  describe('after a reload, once notes were deleted elsewhere', () => {
    /** Notes / Apps / Plan / Ideas / Later were opened one by one, then "Notes"; Ideas is gone. */
    const reloaded = async (steps: number) => {
      const first = await open(ROOT_NOTE, 'Notes')
      for (const title of ['Apps', 'Plan', 'Ideas', 'Later']) {
        await first.user.click(await card(new RegExp(`^${title}`)))
        await text(title)
      }
      await act(rest)
      const entries = [first.router.state.location]
      for (let i = 0; i < 4; i++) {
        await act(() => first.router.navigate(-1))
        await act(rest)
        entries.unshift(first.router.state.location)
      }
      first.unmount()
      forgetOpenNotes()
      await api.deleteNotes(IDEAS, 2)
      const seen = new Set<string>()
      const look = new MutationObserver(() => {
        const page = document.querySelector<HTMLElement>('[data-page-kind="note"]')
        if (page !== null) seen.add(`${page.dataset.pageKey ?? ''} ${page.ariaLabel ?? ''}`)
      })
      look.observe(document.body, { subtree: true, childList: true, attributes: true })
      const { router } = renderApp(server, entries.slice(0, steps))
      await text(DAY)
      return { router, seen, look }
    }

    it('Forward and Back go to the nearest note above that is there', async () => {
      const { router, seen, look } = await reloaded(5)
      await standsOn('Plan')
      await act(() => router.navigate(-4))
      await standsOn('Notes')
      await act(rest)
      seen.clear()

      for (const step of [3, 1, -1]) {
        await act(() => router.navigate(step))
        await act(rest)
        await standsOn('Plan')
      }

      look.disconnect()
      expect([...seen].filter((each) => each.startsWith(IDEAS) || each.startsWith(LATER))).toEqual(
        [],
      )
    })

    it('the entry it opens on does so too, and never shows a note without a name', async () => {
      const { seen, look } = await reloaded(5)

      await standsOn('Plan')

      look.disconnect()
      expect([...seen].filter((each) => each.endsWith('Untitled'))).toEqual([])
    })
  })

  it.each(['the app opened on', 'was just made'])(
    'Back after a reload goes to the note above one that %s and was deleted elsewhere',
    async (how) => {
      const first = await open(
        how === 'was just made' ? APPS : PLAN,
        how === 'was just made' ? 'Apps' : 'Plan',
      )
      if (how === 'was just made') {
        await first.user.click(within(browser()).getByRole('button', { name: 'New note here' }))
        await standsOn('Untitled')
      }
      await act(rest)
      const made = browser().dataset.pageKey ?? ''
      const at = first.router.state.location
      await first.user.click(screen.getByRole('button', { name: 'Next week' }))
      await text('Monday, November 2, 2026')
      await act(rest)
      // With the browser elsewhere, so that no other entry knows where the note was.
      await first.user.click(within(browser()).getByRole('button', { name: 'Notes' }))
      await standsOn('Notes')
      const entries = [at, first.router.state.location]
      first.unmount()
      forgetOpenNotes()
      await api.deleteNotes(made, how === 'was just made' ? 1 : 3)
      const { router } = renderApp(server, entries)
      await text('Monday, November 2, 2026')
      await act(rest)

      await act(() => router.navigate(-1))

      await text(DAY)
      await standsOn('Apps')
    },
  )

  it('opens the note of an entry without its place, when it is learnt right after Back', async () => {
    const at = { layout: layoutId, covers: {} }
    const { router } = renderApp(server, [
      { pathname: '/day/2026-10-26', state: { openNotes: { ...at, browser: IDEAS } } },
      { pathname: '/day/2026-10-26', state: { openNotes: { ...at, browser: APPS } } },
    ])
    await standsOn('Apps')
    const tree = buildNoteTree(await api.noteTree())

    await act(async () => {
      const going = router.navigate(-1)
      rememberTree(tree)
      await going
    })
    await act(rest)

    await standsOn('Ideas')
    expect(router.state.location.state).toMatchObject({
      openNotes: { browser: IDEAS, above: [PLAN, APPS, ROOT_NOTE] },
    })
  })

  it('keeps the question open while the notes load, and the history entry learns the place', async () => {
    const tree = holdRequests(server, /^GET .*tree/)
    const { user, router } = await open(PLAN, 'Plan')
    await user.click(more())
    await user.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    expect(dialog()).toBeVisible()

    await tree.release()
    await act(rest)

    expect(router.state.location.state).toMatchObject({ openNotes: { above: [APPS, ROOT_NOTE] } })
    expect(dialog()).toHaveAccessibleName('Delete 3 notes?')
  })

  it.each(['title', 'conflict'])(
    'goes back to a note deleted elsewhere for its unsaved %s',
    async (what) => {
      const { user, router } = await open(APPS, 'Apps')
      await user.click(await card(/^Plan/))
      await text('Plan')
      if (what === 'title') {
        holdRequests(server, /^PATCH /)
        await typeTitle('Plan B')
      } else {
        await api.saveNote('note', PLAN, 'theirs', 1)
        replaceText(await text('Plan'), 'mine')
        await screen.findByRole('group', { name: 'This page also changed on another device' })
      }
      await user.click(within(browser()).getByRole('button', { name: 'Apps' }))
      await standsOn('Apps')
      await api.deleteNotes(PLAN, 3)
      await news()

      await act(() => router.navigate(-1))
      await act(rest)

      expect(browser().dataset.pageKey).toBe(PLAN)
      if (what === 'title') expect(await text('Title')).toHaveValue('Plan B')
      else {
        expect(
          screen.getByRole('group', { name: 'This page also changed on another device' }),
        ).toBeVisible()
      }
    },
  )

  describe('with something unsaved', () => {
    it('stays deleted right after typing its text and title', async () => {
      const { user } = await open(PLAN, 'Plan')
      fakeTimers()
      await typeTitle('Plan B')
      replaceText(await text('Plan B'), 'Typed just now')
      await ask(user)
      await user.click(go())
      await closed()

      await later(60_000)

      expect(await notes()).toEqual(['Apps', 'Home'])
      await standsOn('Apps')
    })

    it('waits for a save under way', async () => {
      const { user } = await open(PLAN, 'Plan')
      const put = holdRequests(server, /^PUT /)
      const deletion = holdRequests(server, /^DELETE /)
      replaceText(await text('Plan'), 'On its way')
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await ask(user)
      await user.click(go())
      await act(rest)
      expect(deletion.count()).toBe(0)

      await put.release()
      await waitFor(() => {
        expect(deletion.count()).toBe(1)
      })
      await deletion.release()

      await closed()
      expect(await notes()).toEqual(['Apps', 'Home'])
    })

    it('stays deleted when a retry was waiting, for the note and one inside it', async () => {
      const { user } = await open(PLAN, 'Plan')
      await user.click(await card(/^Ideas/))
      await text('Ideas')
      fakeTimers()
      server.setOffline(true)
      await typeTitle('Ideas B')
      replaceText(await text('Ideas B'), 'left behind')
      await later(5000)
      await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
      await text('Plan')
      replaceText(await text('Plan'), 'here too')
      await later(1000)
      server.setOffline(false)

      await ask(user)
      await user.click(go())
      await closed()
      await later(120_000)

      expect(await notes()).toEqual(['Apps', 'Home'])
    })

    it.each([
      [
        'text',
        async () => {
          replaceText(await text('Plan'), 'not saved')
        },
      ],
      ['title', () => typeTitle('Plan B')],
    ])('deletes nothing when the %s cannot be saved', async (_what, type) => {
      const { user } = await open(PLAN, 'Plan')
      const real = server.fetch
      let asked = 0
      server.fetch = (input, init) => {
        if (init?.method === 'DELETE') asked += 1
        if (init?.method === 'PUT' || init?.method === 'PATCH') {
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        return real(input, init)
      }
      await type()
      await ask(user)
      await user.click(go())

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      expect(asked).toBe(0)
      expect(await notes()).toEqual(ALL)
      server.fetch = real

      await user.click(go())
      await closed()
      expect(await notes()).toEqual(['Apps', 'Home'])
    })

    it('deletes nothing when a conflict came while the question was read', async () => {
      const { user } = await open(PLAN, 'Plan')
      await api.saveNote('note', PLAN, 'theirs', 1)
      const save = holdRequests(server, /^PUT /)
      replaceText(await text('Plan'), 'mine')
      await ask(user)
      await waitFor(() => {
        expect(save.count()).toBe(1)
      })
      await save.release()
      const conflict = () =>
        screen.getByRole('group', {
          name: 'This page also changed on another device',
          hidden: true,
        })
      await waitFor(conflict)

      for (let press = 0; press < 2; press++) {
        await user.click(go())
        expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
        expect(await notes()).toEqual(ALL)
      }

      // Read by now: asked again, it can be deleted with it.
      await user.click(keep())
      expect(conflict()).toBeVisible()
      await ask(user)
      await user.click(go())
      await closed()
      expect(await notes()).toEqual(['Apps', 'Home'])
    })

    it('deletes nothing when saving finds a conflict, which stays to be decided', async () => {
      const { user } = await open(PLAN, 'Plan')
      await api.saveNote('note', PLAN, 'theirs', 1)
      replaceText(await text('Plan'), 'mine')
      await ask(user)

      await user.click(go())

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      expect(await notes()).toEqual(ALL)
      await user.click(keep())
      expect(
        screen.getByRole('group', { name: 'This page also changed on another device' }),
      ).toBeVisible()
    })

    it.each([
      ['the note', PLAN, 'Plan'],
      ['the note, left and opened again', PLAN, 'Plan'],
      ['one inside it', IDEAS, 'Ideas'],
    ])('drops a kept conflict of %s', async (which, at, title) => {
      const { user } = await open(at, title)
      await api.saveNote('note', at, 'theirs', 1)
      replaceText(await text(title), 'mine')
      await screen.findByRole('group', { name: 'This page also changed on another device' })
      if (which.includes('left')) {
        await user.click(within(browser()).getByRole('button', { name: 'Apps' }))
        await user.click(await card(/^Plan/))
        await screen.findByRole('group', { name: 'This page also changed on another device' })
      }
      if (at === IDEAS) {
        await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
        await text('Plan')
      }
      await ask(user)
      await user.click(go())
      await closed()
      await standsOn('Apps')

      await user.keyboard(PALETTE)
      await user.keyboard('sign out{Enter}')

      await screen.findByRole('button', { name: 'Sign in' })
      expect(dialog()).not.toBeInTheDocument()
    })

    it('counts a note just made inside it, with what was typed there', async () => {
      const { user } = await open(LATER, 'Later')
      const post = holdRequests(server, /^POST /)
      const patch = holdRequests(server, /^PATCH /)
      await user.click(within(browser()).getByRole('button', { name: 'New note here' }))
      await standsOn('Untitled')
      await typeTitle('Brand new')
      await user.click(within(browser()).getByRole('button', { name: 'Later' }))
      await text('Later')
      await ask(user)
      expect(dialog()).toHaveAccessibleName('Delete 1 note?')

      await user.click(go())
      await patch.release()

      await waitFor(() => {
        expect(dialog()).toHaveAccessibleName('Delete 2 notes?')
      })
      expect(await notes()).toContain('Brand new')
      await post.release()
    })
  })

  it('asks again with the new number when it changed, and deletes nothing before', async () => {
    const { user } = await open(PLAN, 'Plan')
    await ask(user)
    await api.createNote({ key: NEW, title: 'New', parentKey: LATER })

    await user.click(go())

    await waitFor(() => {
      expect(dialog()).toHaveAccessibleName('Delete 4 notes?')
    })
    expect(inDialog().getByRole('alert')).toHaveTextContent(CHANGED)
    // Not on the button that deletes: a second press would agree to a number not seen yet.
    expect(keep()).toHaveFocus()
    expect(await notes()).toEqual([...ALL, 'New'])

    await user.click(go())
    await closed()
    expect(await notes()).toEqual(['Apps', 'Home'])
  })

  it('keeps the number asked about while the notes change elsewhere', async () => {
    const { user } = await open(PLAN, 'Plan')
    await ask(user)
    await api.createNote({ key: NEW, title: 'New', parentKey: LATER })
    await news()

    expect(dialog()).toHaveAccessibleName('Delete 3 notes?')
  })

  it('leaves a note that was moved out meanwhile alone, with its kept conflict', async () => {
    const { user } = await open(IDEAS, 'Ideas')
    await api.saveNote('note', IDEAS, 'theirs', 1)
    replaceText(await text('Ideas'), 'mine')
    await screen.findByRole('group', { name: 'This page also changed on another device' })
    await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
    await text('Plan')
    await ask(user)
    // Another one goes in for each that goes out: the number is the same, so it is asked again.
    await api.updateNote(IDEAS, { parentKey: HOME })
    await api.createNote({ key: NEW, title: 'New', parentKey: PLAN })
    await api.createNote({ key: key(7), title: 'Newer', parentKey: PLAN })

    await user.click(go())
    expect(await inDialog().findByRole('alert')).toHaveTextContent(CHANGED)
    expect(dialog()).toHaveAccessibleName('Delete 3 notes?')
    expect(dialog()).toHaveAccessibleDescription(/^“Plan” and the 2 notes inside it\./)
    expect(keep()).toHaveFocus()
    expect(await notes()).toEqual([...ALL, 'New', 'Newer'])

    await user.click(go())
    await closed()
    expect(await notes()).toEqual(['Apps', 'Ideas', 'Later', 'Home'])

    await user.click(within(browser()).getByRole('button', { name: 'Notes' }))
    await user.click(await card(/^Home/))
    await user.click(await card(/^Ideas/))
    expect(
      await screen.findByRole('group', { name: 'This page also changed on another device' }),
    ).toBeVisible()
  })

  it('leaves one alone that came back before the answer, with its kept conflict', async () => {
    const { user } = await open(IDEAS, 'Ideas')
    await api.saveNote('note', IDEAS, 'theirs', 1)
    replaceText(await text('Ideas'), 'mine')
    await screen.findByRole('group', { name: 'This page also changed on another device' })
    await user.click(within(browser()).getByRole('button', { name: 'Plan' }))
    await text('Plan')
    await ask(user)
    const deletion = holdRequests(server, /^DELETE /, 'answer')
    await user.click(go())
    await waitFor(async () => {
      expect(await notes()).toEqual(['Apps', 'Home'])
    })
    await api.saveNote('note', IDEAS, 'theirs again', 2, { title: 'Ideas', parentKey: HOME })

    await deletion.release()
    await closed()

    await user.click(within(browser()).getByRole('button', { name: 'Notes' }))
    await user.click(await card(/^Home/))
    await user.click(await card(/^Ideas/))
    expect(
      await screen.findByRole('group', { name: 'This page also changed on another device' }),
    ).toBeVisible()
  })

  it('comes back, reachable, with what is typed on another device afterwards', async () => {
    const { user } = await open(PLAN, 'Plan')
    await ask(user)
    await user.click(go())
    await closed()

    await api.saveNote('note', PLAN, 'typed elsewhere', 1, { title: 'Plan', parentKey: APPS })
    await news()

    await user.click(await card(/^Plan/))
    expect(editorText(await text('Plan'))).toBe('typed elsewhere')
    replaceText(await text('Plan'), 'and here')
    await waitFor(async () => {
      expect((await api.getNote('note', PLAN))?.content).toBe('and here')
    })
  })

  describe('while under way', () => {
    const underWay = async (what: 'request' | 'answer' = 'request') => {
      const view = await open(APPS, 'Apps')
      await view.user.click(await card(/^Plan/))
      await text('Plan')
      const deletion = holdRequests(server, /^DELETE /, what)
      await ask(view.user)
      await view.user.click(go())
      await waitFor(() => {
        expect(deletion.count()).toBe(1)
      })
      return { ...view, deletion }
    }

    it('shows it, and takes no second press', async () => {
      const { user, deletion } = await underWay()

      expect(go()).toHaveAttribute('aria-busy', 'true')
      expect(go()).toHaveAttribute('aria-disabled', 'true')
      expect(go()).toHaveFocus()
      expect(keep()).toHaveAttribute('aria-disabled', 'true')
      await user.click(go())
      await user.keyboard('{Enter}')
      expect(deletion.count()).toBe(1)

      await deletion.release()
      await closed()
    })

    it('stays until the outcome, with Escape, Keep and Back: nothing can be typed', async () => {
      const { user, router, deletion } = await underWay()

      await user.keyboard('{Escape}')
      await user.click(keep())
      await act(() => router.navigate(-1))

      expect(dialog()).toBeVisible()
      expect(browser().closest('[inert]')).not.toBeNull()
      await deletion.release()
      await closed()
      expect(await notes()).toEqual(['Apps', 'Home'])
      await standsOn('Apps')
    })

    it('can be stopped as long as only the text is being saved', async () => {
      const { user } = await open(PLAN, 'Plan')
      const put = holdRequests(server, /^PUT /)
      replaceText(await text('Plan'), 'On its way')
      await ask(user)
      await user.click(go())
      expect(go()).toHaveAttribute('aria-busy', 'true')

      await user.click(keep())
      expect(dialog()).not.toBeInTheDocument()
      await put.release()
      await act(rest)

      expect(await notes()).toEqual(ALL)
      expect(editorText(await text('Plan'))).toBe('On its way')
    })

    it('goes on as after a success when only the answer is lost', async () => {
      const { deletion } = await underWay('answer')

      await deletion.fail()

      await closed()
      await standsOn('Apps')
      expect(browser()).toHaveFocus()
    })

    it('drops a kept conflict also when only the answer is lost', async () => {
      const { user } = await open(PLAN, 'Plan')
      await api.saveNote('note', PLAN, 'theirs', 1)
      replaceText(await text('Plan'), 'mine')
      await screen.findByRole('group', { name: 'This page also changed on another device' })
      const deletion = holdRequests(server, /^DELETE /, 'answer')
      await ask(user)
      await user.click(go())
      await waitFor(() => {
        expect(deletion.count()).toBe(1)
      })

      await deletion.fail()

      await closed()
      await standsOn('Apps')
    })

    it('goes on so too when the notes can only be read later', async () => {
      const { deletion } = await underWay('answer')
      server.setOffline(true)
      await deletion.fail()
      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)

      server.setOffline(false)
      await news()

      await closed()
      await standsOn('Apps')
    })

    it('says that it failed without a connection, and keeps what is typed then', async () => {
      const { user, deletion } = await underWay()
      await deletion.fail()

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      expect(go()).toHaveFocus()
      await user.click(keep())
      replaceText(await text('Plan'), 'still here')
      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.content).toBe('still here')
      })
      expect(await notes()).toEqual(ALL)
    })

    it('says so too when no answer comes in time', async () => {
      const { user } = await open(PLAN, 'Plan')
      const deletion = holdRequests(server, /^DELETE /)
      await ask(user)
      fakeTimers()
      await user.click(go())
      await waitFor(() => {
        expect(deletion.count()).toBe(1)
      })

      await later(10_000)

      expect(await inDialog().findByRole('alert')).toHaveTextContent(FAILED)
      await user.click(keep())
      expect(dialog()).not.toBeInTheDocument()
      await deletion.fail()
    })

    it('does not delete after all once it was given up, with what was typed since', async () => {
      const { user } = await open(PLAN, 'Plan')
      const deletion = holdRequests(server, /^DELETE /)
      await ask(user)
      fakeTimers()
      await user.click(go())
      await waitFor(() => {
        expect(deletion.count()).toBe(1)
      })
      await later(10_000)
      await inDialog().findByRole('alert')
      await user.click(keep())
      replaceText(await text('Plan'), 'typed since')
      await later(1000)
      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.content).toBe('typed since')
      })

      await deletion.release()

      expect(await notes()).toEqual(ALL)
      expect((await api.getNote('note', PLAN))?.content).toBe('typed since')
    })
  })

  describe('is offered', () => {
    const offered = async (user: User) => {
      await user.keyboard(PALETTE)
      const found = screen.queryByRole('option', { name: 'Delete note…' }) !== null
      await user.keyboard('{Escape}')
      return found
    }

    it('in the palette while the cursor is in a note that is not "Notes"', async () => {
      const { user } = await open(PLAN, 'Plan')
      placeCursor(await text(DAY), 0)
      expect(await offered(user)).toBe(false)
      placeCursor(await text('Plan'), 0)
      expect(await offered(user)).toBe(true)

      await user.click(within(browser()).getByRole('button', { name: 'Notes' }))
      placeCursor(await text('Notes'), 0)
      expect(await offered(user)).toBe(false)
    })

    it('and asks from there, giving the cursor back with Keep', async () => {
      const { user } = await open(PLAN, 'Plan')
      placeCursor(await text('Plan'), 0)
      await user.keyboard(PALETTE)
      await user.keyboard('delete note{Enter}')
      expect(dialog()).toHaveAccessibleName('Delete 3 notes?')

      await user.keyboard('{Enter}')

      expect(dialog()).not.toBeInTheDocument()
      expect(await text('Plan')).toHaveFocus()
      expect(await notes()).toEqual(ALL)
    })
  })
})
