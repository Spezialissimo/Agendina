import type { Note } from '@agendina/contract'
import { ROOT_NOTE, type LayoutNode } from '@agendina/core'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { Location } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import { SAVE_DELAY_MS, retryDelay } from '../editor/autosave.ts'
import { editorText, placeCursor, replaceText, typeInto } from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { rest } from '../test/pointer.ts'
import { renderApp } from '../test/render.tsx'
import { settingsWithLayout } from '../test/settings.ts'
import { startTestServer, type TestServer } from '../test/server.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PLAN = '3f2a0000-0000-4000-8000-000000000002'
const HOME = '3f2a0000-0000-4000-8000-000000000003'
const IDEAS = '3f2a0000-0000-4000-8000-000000000004'
const DAY = 'Monday, October 26, 2026'
const STORAGE_KEY = 'agendina.notes'
const FAILED = 'The note could not be created.'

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

describe('the notes browser', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    let made = 0
    // Each note is made at a time of its own: the cards are in that order.
    server = await startTestServer({
      now: () => new Date(Date.parse('2026-10-26T09:00:00Z') + 1000 * made++),
    })
    await server.signup()
    api = new Api(server.fetch)
    await api.saveSettings(settingsWithLayout(dayAndBrowser))
    // Notes / Apps / Plan / Ideas, and Notes / Home
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PLAN, title: 'Plan', parentKey: APPS })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
    await api.createNote({ key: IDEAS, title: 'Ideas', parentKey: PLAN })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    // First: an app still on screen would remember its open notes for the next test.
    cleanup()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const browser = () => {
    const found = document.querySelector<HTMLElement>('[data-page-kind="note"]')
    if (found === null) throw new Error('No notes browser on screen')
    return found
  }
  const inBrowser = () => within(browser())
  const textOf = (title: string) => screen.findByRole('textbox', { name: title })
  const titleField = () => inBrowser().getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' })
  const newNote = () => inBrowser().getByRole('button', { name: 'New note here' })
  const path = () =>
    within(inBrowser().getByRole('navigation', { name: 'Where this note is' }))
      .getAllByRole('button')
      .map((button) => button.textContent)
  const cards = () => within(inBrowser().getByRole('region', { name: 'Notes inside' }))
  const card = (name: string | RegExp) => cards().findByRole('button', { name })
  const level = (name: string) =>
    within(inBrowser().getByRole('navigation', { name: 'Where this note is' })).getByRole(
      'button',
      { name },
    )
  /** Waits until the browser shows the note called `title`, ready to write in. */
  const standsOn = async (title: string) => {
    await waitFor(() => {
      expect(browser()).toHaveAccessibleName(title)
    })
    await textOf(title)
  }
  const back = (router: { navigate: (delta: number) => Promise<void> }, delta = -1) =>
    act(() => router.navigate(delta))
  /** What the next question about changes brings. */
  const news = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await rest()
    })
  const content = async (key: string) => (await api.getNote('note', key))?.content
  const write = (key: string, text: string, revision = 1) =>
    api.saveNote('note', key, text, revision)

  const open = async (at: Parameters<typeof renderApp>[1] = '/day/2026-10-26') => {
    const view = renderApp(server, at)
    await textOf(DAY)
    return view
  }
  /** The browser on Plan, reached through Apps. */
  const openPlan = async () => {
    const view = await open()
    await standsOn('Notes')
    await view.user.click(await card(/^Apps/))
    await standsOn('Apps')
    await view.user.click(await card(/^Plan/))
    await standsOn('Plan')
    return view
  }

  describe('the header', () => {
    it('of the top note is the heading "Notes", with neither a path nor a title to write', async () => {
      await open()
      await standsOn('Notes')

      expect(inBrowser().getByRole('heading', { name: 'Notes' })).toBeVisible()
      expect(inBrowser().queryByRole('navigation')).not.toBeInTheDocument()
      expect(inBrowser().queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
      expect(newNote()).toBeVisible()
    })

    it('says where a note is, without the note itself, and leads there', async () => {
      const { user } = await openPlan()
      expect(path()).toEqual(['Notes', 'Apps'])
      expect(titleField()).toHaveValue('Plan')

      await user.click(level('Apps'))

      await standsOn('Apps')
      expect(path()).toEqual(['Notes'])
    })

    it('shows Saved and Aa only while the note is written in, title or text', async () => {
      const { user } = await openPlan()
      const aa = () => inBrowser().queryByRole('button', { name: /^Aa, / })
      expect(aa()).toBeVisible()
      expect(inBrowser().getByText('Saved')).toBeVisible()

      placeCursor(await textOf(DAY), 0)
      expect(aa()).not.toBeInTheDocument()
      expect(inBrowser().getByText('Saved')).not.toBeVisible()

      await user.click(titleField())
      expect(aa()).toBeVisible()
      await user.click(await inBrowser().findByRole('button', { name: /^Aa, / }))
      expect(browser()).toHaveAttribute('data-text-size', 'large')
      expect(screen.getByRole('region', { name: DAY })).toHaveAttribute('data-text-size', 'medium')
    })

    it('names the page and its text after the title, also while that is typed', async () => {
      const { user } = await openPlan()

      await user.type(titleField(), ' B')

      await standsOn('Plan B')
      await waitFor(async () => {
        expect((await api.getNote('note', PLAN))?.title).toBe('Plan B')
      })
    })

    it('goes from the title to the text with Enter', async () => {
      const { user } = await openPlan()

      await user.type(titleField(), '{Enter}')

      expect(await textOf('Plan')).toHaveFocus()
      expect(titleField()).toHaveValue('Plan')
      expect(editorText(await textOf('Plan'))).toBe('')
    })

    it('stays in the title for the Enter that ends a word in an input method', async () => {
      const { user } = await openPlan()
      await user.click(titleField())

      // Chrome and Firefox; then Safari, which ends the composition before the key.
      fireEvent.keyDown(titleField(), { key: 'Enter', isComposing: true })
      expect(titleField()).toHaveFocus()
      fireEvent.keyDown(titleField(), { key: 'Enter', keyCode: 229 })
      expect(titleField()).toHaveFocus()
      fireEvent.keyDown(titleField(), { key: 'Enter', keyCode: 13 })
      expect(await textOf('Plan')).toHaveFocus()
    })

    it('keeps the cursor where it was when the end of a full title is cut', async () => {
      await api.updateNote(PLAN, { title: 'x'.repeat(200) })
      const { user } = await open()
      await user.click(await card(/^Apps/))
      await user.click(await card(/^x/))
      await waitFor(() => {
        expect(titleField().value).toHaveLength(200)
      })

      await user.type(titleField(), 'ab', { initialSelectionStart: 2, initialSelectionEnd: 2 })

      expect(titleField().value).toBe(`xxab${'x'.repeat(196)}`)
      expect(titleField().selectionStart).toBe(4)
    })
  })

  describe('the title of a note that is not loaded yet', () => {
    const stored = { title: 'Plan', content: '' }
    /** The app opened again on Plan, with the reads that match held back. */
    const reopenOnPlan = async (held: RegExp) => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ [settingsWithLayout(dayAndBrowser).layouts.active.desktop]: PLAN }),
      )
      const reading = holdRequests(server, held)
      const view = renderApp(server, '/day/2026-10-26')
      await textOf(DAY)
      return { ...view, reading }
    }
    const NOTE = new RegExp(`^GET /api/notes/note/${PLAN}$`)

    it('cannot be typed in while the note and the tree are read', async () => {
      const { user, reading } = await reopenOnPlan(
        new RegExp(`^GET /api/notes/(tree|note/${PLAN})$`),
      )
      await user.click(titleField())
      await user.keyboard('x')

      expect(titleField()).toHaveValue('')
      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).toHaveAttribute('aria-busy', 'true')
      expect(titleField()).toHaveAttribute('placeholder', 'Loading…')
      await reading.release()

      await waitFor(() => {
        expect(titleField()).toHaveValue('Plan')
      })
      expect(titleField()).not.toHaveAttribute('readonly')
      expect(titleField()).not.toHaveAttribute('aria-busy', 'true')
      // The cursor that was put in it is still there.
      expect(titleField()).toHaveFocus()
      await user.keyboard('{End} B')
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Plan B' })
      })
    })

    it('shows as the tree has it, but cannot be changed: that may be out of date', async () => {
      const { user, reading } = await reopenOnPlan(NOTE)
      await waitFor(() => {
        expect(titleField()).toHaveValue('Plan')
      })
      await api.updateNote(PLAN, { title: 'Newer' })

      await user.click(titleField())
      await user.keyboard('x')
      expect(titleField()).toHaveValue('Plan')
      await reading.release()

      await waitFor(() => {
        expect(titleField()).toHaveValue('Newer')
      })
      await user.keyboard('{End}!')
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Newer!' })
      })
    })

    it('says that it was not loaded when the reads fail, and is not busy any more', async () => {
      const { reading } = await reopenOnPlan(new RegExp(`^GET /api/notes/(tree|note/${PLAN})$`))
      await reading.fail()
      expect(await inBrowser().findByText(/could not be loaded/)).toBeVisible()

      expect(titleField()).toHaveAttribute('placeholder', 'Not loaded')
      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).not.toHaveAttribute('aria-busy', 'true')
    })

    it('cannot be typed in when the note cannot be read, until it is', async () => {
      const { user, reading } = await reopenOnPlan(NOTE)
      await reading.fail()
      expect(await inBrowser().findByRole('alert')).toHaveTextContent(/could not be loaded/)

      await user.click(titleField())
      await user.keyboard('x')
      await act(async () => {
        window.dispatchEvent(new Event('online'))
        await rest()
      })
      await news()

      expect(await api.getNote('note', PLAN)).toMatchObject(stored)
    })
  })

  describe('the title of a note shown earlier, which is still in the cache', () => {
    const NOTE = new RegExp(`^GET /api/notes/note/${PLAN}$`)
    const saveTime = () =>
      act(() => new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 100)))

    describe.each([
      ['the tree', /^$/],
      // The news of the change itself then has to do.
      ['no tree', /^GET \/api\/notes\/tree$/],
    ])('changed elsewhere since, with news of it and %s', (_, tree) => {
      it.each(['held', 'failing'])('cannot be changed while the read is %s', async (how) => {
        const { user } = await openPlan()
        await user.click(level('Apps'))
        await standsOn('Apps')
        await api.updateNote(PLAN, { title: 'Newer' })
        const readingTree = holdRequests(server, tree)
        await news()
        const reading = holdRequests(server, NOTE)
        await user.click(await card(/^Newer/))
        if (how === 'failing') await reading.fail()

        await user.click(titleField())
        await user.keyboard('x')

        expect(titleField()).toHaveAttribute('readonly')
        expect(titleField()).toHaveValue(readingTree.count() === 0 ? 'Newer' : 'Plan')
        if (how === 'held') {
          await reading.release()
          await waitFor(() => {
            expect(titleField()).toHaveValue('Newer')
          })
          expect(titleField()).not.toHaveAttribute('readonly')
          expect(titleField()).toHaveFocus()
        }
        await saveTime()
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Newer' })
      })
    })

    it('cannot be changed when only the tree has told of a newer one', async () => {
      const { user } = await openPlan()
      await user.click(level('Apps'))
      await standsOn('Apps')
      holdRequests(server, /^GET \/api\/changes/)
      await api.updateNote(PLAN, { title: 'Newer' })
      // Something made here reads the tree again.
      await user.click(newNote())
      await standsOn('Untitled')
      await user.click(level('Apps'))
      await standsOn('Apps')
      holdRequests(server, NOTE)
      await user.click(await card(/^Newer/))

      await user.click(titleField())
      await user.keyboard('x')

      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).toHaveValue('Newer')
    })

    it('can be changed offline when nothing newer is known', async () => {
      const { user } = await openPlan()
      await user.click(level('Apps'))
      await standsOn('Apps')
      server.setOffline(true)
      await user.click(await card(/^Plan/))
      await act(rest)

      await user.click(titleField())
      await user.keyboard('{End} B')

      expect(titleField()).toHaveValue('Plan B')
      server.setOffline(false)
      act(() => {
        window.dispatchEvent(new Event('online'))
      })
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Plan B' })
      })
    })

    it('waits for the read, cursor and all, when news of a change comes before a key', async () => {
      const { user } = await openPlan()
      await user.click(titleField())
      titleField().setSelectionRange(2, 2)
      fireEvent.select(titleField())
      await api.updateNote(PLAN, { title: 'Newer' })
      const reading = holdRequests(server, NOTE)
      await news()

      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).toHaveFocus()
      await user.keyboard('x')
      await reading.release()

      await waitFor(() => {
        expect(titleField()).not.toHaveAttribute('readonly')
      })
      expect(titleField()).toHaveValue('Newer')
      expect(titleField()).toHaveFocus()
      expect(titleField().selectionStart).toBe(2)
    })

    it('can be written in a new note when news of it comes before the answer', async () => {
      const { user, router } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      const { openNotes } = router.state.location.state as { openNotes: { browser: string } }
      const key = openNotes.browser
      await api.createNote({ key, title: '', parentKey: PLAN })
      await news()

      await user.keyboard('Mine')

      expect(titleField()).toHaveValue('Mine')
      await post.release()
      await waitFor(async () => {
        expect(await api.getNote('note', key)).toMatchObject({ title: 'Mine' })
      })
    })

    it('goes on being typed when news of a change comes after a key', async () => {
      const { user } = await openPlan()
      await user.click(titleField())
      await user.keyboard('{End}x')
      await api.updateNote(PLAN, { title: 'Newer' })
      const reading = holdRequests(server, NOTE)
      await news()

      expect(titleField()).not.toHaveAttribute('readonly')
      await user.keyboard('y')
      await reading.release()
      await user.keyboard('z')

      expect(titleField()).toHaveValue('Planxyz')
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Planxyz' })
      })
    })
  })

  describe('the title of a note known to be out of date', () => {
    const NOTE = new RegExp(`^GET /api/notes/note/${PLAN}$`)

    it('stays locked when an older answer to an own save comes after the news', async () => {
      const { user } = await openPlan()
      const put = holdRequests(server, /^PUT /, 'answer')
      typeInto(await textOf('Plan'), 'Ship it')
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await api.updateNote(PLAN, { title: 'Newer' })
      const reading = holdRequests(server, new RegExp(`^GET /api/notes/(tree|note/${PLAN})$`))
      await news()

      await put.release()
      await user.click(titleField())
      await user.keyboard('x')

      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).toHaveValue('Plan')
      await reading.release()
      await waitFor(() => {
        expect(titleField()).toHaveValue('Newer')
      })
      expect(titleField()).not.toHaveAttribute('readonly')
      expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Newer', content: 'Ship it' })
    })

    /** Lets reads of Plan fail, and counts those of any note. */
    const failReads = () => {
      const real = server.fetch
      let count = 0
      server.fetch = (input, init) => {
        const request = `${init?.method ?? 'GET'} ${input}`
        if (/^GET \/api\/notes\/note\/[^/]+$/.test(request)) count++
        return NOTE.test(request)
          ? Promise.reject(new TypeError('Failed to fetch'))
          : real(input, init)
      }
      return {
        count: () => count,
        stop: () => {
          server.fetch = real
        },
      }
    }
    const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

    it('is read again by itself after a failed read, and can be written then', async () => {
      await openPlan()
      await api.updateNote(PLAN, { title: 'Newer' })
      const reads = failReads()
      await news()
      expect(reads.count()).toBe(1)
      expect(titleField()).toHaveAttribute('readonly')

      await wait(retryDelay(0) + 200)
      expect(reads.count()).toBe(2)
      reads.stop()

      await waitFor(
        () => {
          expect(titleField()).not.toHaveAttribute('readonly')
        },
        { timeout: retryDelay(1) + 1000 },
      )
      expect(titleField()).toHaveValue('Newer')
    }, 15_000)

    it.each(['left', 'deleted'])('is not read again once it is %s', async (how) => {
      const { user } = await openPlan()
      await api.updateNote(PLAN, { title: 'Newer' })
      const reads = failReads()
      await news()
      if (how === 'left') await user.click(level('Apps'))
      else {
        await api.deleteNotes(PLAN, 2)
        await news()
      }
      await standsOn('Apps')
      await act(rest)
      const before = reads.count()

      await wait(retryDelay(0) + 300)

      expect(reads.count()).toBe(before)
    })
  })

  describe('the title of a note shown earlier, which the cache has dropped since', () => {
    const NOTE = new RegExp(`^GET /api/notes/note/${PLAN}$`)
    /** Plan was on show, and left; `meanwhile` happens; then its query is dropped, as after 5 minutes. */
    const planDropped = async (
      meanwhile?: (view: ReturnType<typeof renderApp>) => Promise<void>,
    ) => {
      const mounted = vi.spyOn(QueryClient.prototype, 'mount')
      const view = await openPlan()
      await meanwhile?.(view)
      await view.user.click(level('Apps'))
      await standsOn('Apps')
      // The account's: the one mounted before it knows only who is signed in.
      const queryClient = mounted.mock.contexts.at(-1) as QueryClient
      await act(rest)
      queryClient.removeQueries({ queryKey: ['note', 'note', PLAN] })
      return view
    }

    it.each(['held', 'failing'])('cannot be changed while the read is %s', async (how) => {
      const { user } = await planDropped()
      await api.updateNote(PLAN, { title: 'Newer' })
      const reading = holdRequests(server, NOTE)
      await user.click(await card(/^Plan/))
      if (how === 'failing') {
        await reading.fail()
        expect(await inBrowser().findByText(/could not be loaded/)).toBeVisible()
      }

      await user.click(titleField())
      await user.keyboard('x')

      expect(titleField()).toHaveAttribute('readonly')
      expect(titleField()).not.toHaveValue('Planx')
      if (how === 'held') {
        await reading.release()
        await waitFor(() => {
          expect(titleField()).toHaveValue('Newer')
        })
        expect(titleField()).not.toHaveAttribute('readonly')
      }
      await act(() => new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 100)))
      expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Newer' })
    })

    it('can be changed while it is itself not saved', async () => {
      const real = server.fetch
      const { user } = await planDropped(async (view) => {
        server.fetch = (input, init) =>
          init?.method === 'PATCH' || NOTE.test(`${init?.method ?? 'GET'} ${input}`)
            ? Promise.reject(new TypeError('Failed to fetch'))
            : real(input, init)
        await view.user.type(titleField(), ' B')
      })
      await user.click(await card(/^Plan/))
      expect(await inBrowser().findByText(/could not be loaded/)).toBeVisible()

      await user.type(titleField(), 'C')

      expect(titleField()).toHaveValue('Plan BC')
      server.fetch = real
      act(() => {
        window.dispatchEvent(new Event('online'))
      })
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Plan BC' })
      })
    })
  })

  describe('the cards', () => {
    it('show each note inside: its formatted text, and how many notes it holds', async () => {
      await write(APPS, '# Ideas\n\n- [ ] **Ship** [it](https://example.com)')
      await api.createNote({
        key: '3f2a0000-0000-4000-8000-000000000009',
        title: '',
        parentKey: ROOT_NOTE,
      })
      await open()
      await standsOn('Notes')

      const apps = await card('Apps 1 note inside')
      expect(cards().getAllByRole('button')).toHaveLength(3)
      expect(apps.textContent).toContain('Ship it')
      expect(apps.textContent).not.toMatch(/[#*[\]]/)
      expect(await card('Home Nothing written yet')).toBeVisible()
      expect(await card('Untitled Nothing written yet')).toBeVisible()
      expect(cards().getByRole('heading')).toHaveTextContent('Notes inside 3')
    })

    it('hold no controls of their own', async () => {
      await write(APPS, '- [ ] [link](https://example.com)')
      await open()
      const apps = await card(/^Apps/)

      expect(within(apps).queryByRole('link')).not.toBeInTheDocument()
      expect(within(apps).queryByRole('checkbox')).not.toBeInTheDocument()
      expect(apps.querySelector('input')?.closest('[inert]')).not.toBeNull()
    })

    it.each(['a click', '{Enter}', ' '])(
      'open their note with %j, with the cursor in it',
      async (how) => {
        await write(APPS, 'About apps')
        const { user } = await open()
        const apps = await card(/^Apps/)

        if (how === 'a click') await user.click(apps)
        else {
          act(() => {
            apps.focus()
          })
          await user.keyboard(how)
        }

        await standsOn('Apps')
        expect(await textOf('Apps')).toHaveFocus()
        expect(editorText(await textOf('Apps'))).toBe('About apps')
      },
    )

    it('are not there for a note that holds none', async () => {
      const { user } = await open()

      await user.click(await card(/^Home/))
      await standsOn('Home')

      expect(inBrowser().queryByRole('region', { name: 'Notes inside' })).not.toBeInTheDocument()
    })

    it('show every one of many notes', async () => {
      for (let i = 0; i < 60; i++) {
        const key = `3f2a0000-0000-4000-8000-1000000000${String(i).padStart(2, '0')}`
        await api.createNote({ key, title: `Note ${String(i)}`, parentKey: HOME })
      }
      const { user } = await open()
      await user.click(await card('Home Nothing written yet 60 notes inside'))
      await standsOn('Home')

      await waitFor(() => {
        expect(cards().getAllByRole('button')).toHaveLength(60)
      })
    })

    it('say so when they cannot be loaded', async () => {
      const real = server.fetch
      server.fetch = (input, init) =>
        input.endsWith('/children') ? Promise.reject(new TypeError('lost')) : real(input, init)
      await open()
      await standsOn('Notes')

      expect(await inBrowser().findByRole('alert')).toHaveTextContent(
        'The notes inside could not be loaded.',
      )
    })
  })

  describe('"New note here"', () => {
    const inside = (key: string) => api.noteChildren(key)

    it('makes a note inside the one on show, with the cursor in its title', async () => {
      const { user } = await openPlan()

      await user.click(newNote())

      expect(titleField()).toHaveFocus()
      expect(titleField()).toHaveValue('')
      expect(titleField()).toHaveAttribute('placeholder', 'Untitled')
      expect(browser()).toHaveAccessibleName('Untitled')
      expect(path()).toEqual(['Notes', 'Apps', 'Plan'])
      expect(within(browser()).getByText('Write something…')).toBeVisible()

      await user.keyboard('Packing{Enter}')
      const text = await textOf('Packing')
      expect(text).toHaveFocus()
      typeInto(text, 'Socks')

      await waitFor(async () => {
        const [, packing] = await inside(PLAN)
        expect(packing).toMatchObject({ title: 'Packing', content: 'Socks', parentKey: PLAN })
      })
      await user.click(level('Plan'))
      expect(await card('Packing')).toBeVisible()
    })

    it('says when it fails, and leaves everything as it was', async () => {
      const { user, router } = await openPlan()
      server.setOffline(true)

      await user.click(newNote())

      expect(await screen.findByText(FAILED)).toHaveAttribute('role', 'alert')
      await standsOn('Plan')
      server.setOffline(false)
      await back(router)
      await standsOn('Apps')
      expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
      expect(await inside(PLAN)).toHaveLength(1)

      // What was not made is not there to go forward to either.
      await back(router, 2)
      await standsOn('Plan')
      await rest()
      await standsOn('Plan')
    })

    it('keeps what is typed before the answer', async () => {
      const post = holdRequests(server, /^POST /)
      const { user } = await openPlan()
      await user.click(newNote())

      await user.keyboard('Packing{Enter}')
      typeInto(await textOf('Packing'), 'Socks')
      await post.release()

      expect(titleField()).toHaveValue('Packing')
      expect(editorText(await textOf('Packing'))).toBe('Socks')
      expect(await textOf('Packing')).toHaveFocus()
      await waitFor(async () => {
        expect((await inside(PLAN))[1]).toMatchObject({ title: 'Packing', content: 'Socks' })
      })
    })

    it('keeps what is typed also when it fails, and makes the note once that works', async () => {
      const { user } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await user.keyboard('Packing{Enter}')
      typeInto(await textOf('Packing'), 'Socks')

      server.setOffline(true)
      await post.fail()
      expect(await inBrowser().findByText('Offline, will retry')).toBeVisible()
      expect(titleField()).toHaveValue('Packing')
      expect(editorText(await textOf('Packing'))).toBe('Socks')
      server.setOffline(false)

      await waitFor(
        async () => {
          expect(await inside(PLAN)).toMatchObject([
            { title: 'Ideas' },
            { title: 'Packing', content: 'Socks', parentKey: PLAN },
          ])
        },
        { timeout: 4000 },
      )
      expect(await inBrowser().findByText('Saved')).toBeVisible()
      expect(titleField()).toHaveValue('Packing')
    })

    it('makes one note for a double click, and none while one is being made', async () => {
      const { user } = await openPlan()
      const post = holdRequests(server, /^POST /)

      await user.dblClick(newNote())
      expect(newNote()).toHaveAttribute('aria-disabled', 'true')
      await user.click(newNote())
      await post.release()

      await waitFor(() => {
        expect(newNote()).not.toHaveAttribute('aria-disabled', 'true')
      })
      const made = (await inside(PLAN))[1] as Note
      expect(await inside(PLAN)).toHaveLength(2)
      expect(await inside(made.key)).toEqual([])
    })

    it('says so before and after a step back that takes its time', async () => {
      const { user, router } = await openPlan()
      const real = router.navigate.bind(router) as (...args: unknown[]) => Promise<void>
      const steps: unknown[] = []
      const navigate = vi.spyOn(router, 'navigate')
      navigate.mockImplementation((...args: unknown[]) => {
        if (typeof args[0] !== 'number') return real(...args)
        steps.push(args[0])
        return Promise.resolve()
      })
      server.setOffline(true)
      await user.click(newNote())
      expect(await screen.findByText(FAILED)).toBeVisible()
      await standsOn('Plan')
      expect(steps).toEqual([-1])
      server.setOffline(false)

      navigate.mockRestore()
      await act(() => real(-1))

      await standsOn('Plan')
      expect(screen.getByText(FAILED)).toBeVisible()
      await back(router)
      await standsOn('Apps')
    })

    it('makes one note when it is tried again after the answer was lost', async () => {
      const { user } = await openPlan()
      const post = holdRequests(server, /^POST /, 'answer')
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await post.fail()
      await screen.findByText(FAILED)
      await standsOn('Plan')

      await user.click(newNote())

      expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
      await user.keyboard('Packing')
      await waitFor(async () => {
        expect((await inside(PLAN)).map(({ title }) => title)).toEqual(['Ideas', 'Packing'])
      })
    })

    it('leaves no double entry when it fails after going elsewhere and Back', async () => {
      const { user, router } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await user.click(level('Notes'))
      await standsOn('Notes')
      await back(router)
      await standsOn('Untitled')

      await post.fail()

      await screen.findByText(FAILED)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
    })

    it('leaves no double entry when it fails after a click on the day on show', async () => {
      const { user, router } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await user.click(screen.getByRole('link', { name: /^Mon 26/ }))
      await standsOn('Untitled')

      await post.fail()

      await screen.findByText(FAILED)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
    })

    it('leaves the day alone when it fails after a change of day', async () => {
      const { user, router } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')

      await post.fail()

      await screen.findByText(FAILED)
      await standsOn('Plan')
      expect(router.state.location.pathname).toBe('/day/2026-11-02')
      // Past the entry of the note that was not made.
      await back(router)
      await textOf(DAY)
      await standsOn('Plan')
    })

    it('stands on the note it was made in also after a reload on another day', async () => {
      const { user, router, unmount } = await openPlan()
      const post = holdRequests(server, /^POST /)
      await user.click(newNote())
      await waitFor(() => {
        expect(post.count()).toBe(1)
      })
      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')
      await post.fail()
      await screen.findByText(FAILED)
      const at = router.state.location
      unmount()
      forgetOpenNotes()

      renderApp(server, [at])
      await textOf('Monday, November 2, 2026')

      await standsOn('Plan')
    })

    it('goes to the place above when the note it was made in is gone', async () => {
      const { user } = await openPlan()
      await api.deleteNotes(PLAN, 2)

      await user.click(newNote())

      expect(await screen.findByText(FAILED)).toBeVisible()
      await standsOn('Apps')
    })
  })

  describe('Back and Forward', () => {
    /** Notes → Apps → Plan → next week. */
    const planThenNextWeek = async () => {
      const view = await openPlan()
      await view.user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')
      return view
    }

    it('go to what the browser showed over several entries at once', async () => {
      const { router } = await planThenNextWeek()

      await back(router, -3)
      await standsOn('Notes')
      await back(router, 3)

      await textOf('Monday, November 2, 2026')
      await standsOn('Plan')
    })

    it('go to it also where days were changed faster than they are shown', async () => {
      const { user, router } = await openPlan()
      const next = screen.getByRole('button', { name: 'Next week' })
      // Rendered only after both, but two events: what the first one queued is done by then.
      await act(async () => {
        next.click()
        await Promise.resolve()
        next.click()
      })
      await user.click(level('Notes'))
      await standsOn('Notes')

      // To the day in between, which was never shown.
      await back(router, -2)

      await textOf('Monday, November 2, 2026')
      await standsOn('Plan')
    })

    it('go to it where the planner was come back to from Settings', async () => {
      const { user, router } = await openPlan()
      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.click(await screen.findByRole('link', { name: /Back/ }))
      await standsOn('Plan')
      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')
      await user.click(level('Notes'))
      await standsOn('Notes')

      await back(router, -2)

      await textOf(DAY)
      await standsOn('Plan')
    })

    it('go to it from the first entry, which was there before anything was opened', async () => {
      const { user, router } = await open().then(async (view) => {
        await standsOn('Notes')
        return view
      })
      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')
      await user.click(await card(/^Home/))
      await standsOn('Home')

      await back(router, -2)

      await textOf(DAY)
      await standsOn('Notes')
    })

    it('stand after a reload on what this tab showed, wherever another tab went', async () => {
      const first = await planThenNextWeek()
      const at = first.router.state.location
      first.unmount()
      forgetOpenNotes()
      const [layout] = Object.keys(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as object)
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ [layout ?? '']: HOME }))

      renderApp(server, [at])
      await textOf('Monday, November 2, 2026')

      await standsOn('Plan')
    })

    it('have one entry for each change of day, as without a browser', async () => {
      const { router } = await planThenNextWeek()

      await back(router)

      await textOf(DAY)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
    })

    it('hold nothing of the notes in a layout without a browser', async () => {
      await api.saveSettings(
        settingsWithLayout({
          type: 'panel',
          id: 'day',
          panel: { type: 'note', kind: 'day', offset: 0 },
        }),
      )
      const { user, router } = await open()
      const key = router.state.location.key
      await rest()
      expect(router.state.location.key).toBe(key)

      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')

      expect(router.state.location.state).toBeNull()
    })

    it('go through what the browser showed', async () => {
      const { router } = await openPlan()

      await back(router)
      await standsOn('Apps')
      await back(router)
      await standsOn('Notes')
      await back(router, 2)
      await standsOn('Plan')
      expect(router.state.location.pathname).toBe('/day/2026-10-26')
    })

    it('go through it over a change of day, which leaves the browser alone', async () => {
      const { user, router } = await openPlan()

      await user.click(screen.getByRole('button', { name: 'Next week' }))
      await textOf('Monday, November 2, 2026')
      await standsOn('Plan')
      await user.click(level('Apps'))
      await standsOn('Apps')

      await back(router)
      await standsOn('Plan')
      expect(router.state.location.pathname).toBe('/day/2026-11-02')
      await back(router)
      await textOf(DAY)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
    })

    it('go through it over a visit to Settings', async () => {
      const { user, router } = await openPlan()

      await user.click(screen.getByRole('button', { name: 'Settings' }))
      await user.click(await screen.findByRole('link', { name: /Back/ }))
      await standsOn('Plan')
      await user.click(level('Notes'))
      await standsOn('Notes')

      await back(router)
      await standsOn('Plan')
      await back(router)
      expect(router.state.location.pathname).toContain('settings')
      await back(router)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
    })

    it('go through it after a reload, which leaves the browser where it was', async () => {
      const first = await openPlan()
      const entries: Location[] = [first.router.state.location]
      for (let i = 0; i < 2; i++) {
        await back(first.router)
        entries.unshift(first.router.state.location)
      }
      await back(first.router, 2)
      await standsOn('Plan')
      first.unmount()
      forgetOpenNotes()

      const { router } = await open(entries)
      await standsOn('Plan')
      await back(router)
      await standsOn('Apps')
      await back(router)
      await standsOn('Notes')
    })

    it('keep what else the history entry holds', async () => {
      const { user } = await (async () => {
        const view = await open([{ pathname: '/day/2026-10-26', state: { other: 'kept' } }])
        await standsOn('Notes')
        await view.user.click(await card(/^Apps/))
        await standsOn('Apps')
        await back(view.router)
        await standsOn('Notes')
        expect(view.router.state.location.state).toMatchObject({ other: 'kept' })
        return view
      })()
      await user.click(await card(/^Home/))
      await standsOn('Home')
    })

    it('keep what else the entry holds after a click on the day on show', async () => {
      const { user, router } = await open([
        { pathname: '/day/2026-10-26', state: { other: 'kept' } },
      ])
      await standsOn('Notes')

      await user.click(screen.getByRole('link', { name: /^Mon 26/ }))
      await rest()

      expect(router.state.location.state).toMatchObject({ other: 'kept' })
    })

    it.each([
      ['nonsense', { openNotes: 'nonsense' }],
      ['another shape', { openNotes: { layout: 3, browser: PLAN } }],
      ['something that is no note', { openNotes: { layout: 'x', browser: '../day', covers: {} } }],
    ])('pass over %s in the history entry', async (_, state) => {
      await open([{ pathname: '/day/2026-10-26', state }])

      await standsOn('Notes')
    })
  })

  describe('where the browser stands', () => {
    it('is kept on this device, by layout, without a history', async () => {
      const first = await openPlan()
      first.unmount()
      forgetOpenNotes()

      await open()

      await standsOn('Plan')
    })

    it('does not follow another tab', async () => {
      await openPlan()
      const stored = localStorage.getItem(STORAGE_KEY) ?? ''
      expect(stored).toContain(PLAN)

      act(() => {
        localStorage.setItem(STORAGE_KEY, stored.replace(PLAN, HOME))
        window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }))
      })
      await rest()

      await standsOn('Plan')
    })

    it.each(['blocked', 'full'])('works while the storage is %s', async (how) => {
      const fail = () => {
        throw new DOMException('No', how === 'full' ? 'QuotaExceededError' : 'SecurityError')
      }
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail)
      if (how === 'blocked') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail)

      const { router } = await openPlan()
      await back(router)

      await standsOn('Apps')
    })

    it.each([
      ['no JSON', () => '{'],
      ['a list', () => '["root"]'],
      ['null', () => 'null'],
      ['no notes', (stored: string) => stored.replace(PLAN, '../../etc')],
      ['numbers', (stored: string) => stored.replace(`"${PLAN}"`, '7')],
    ])('is "Notes" when the storage holds %s', async (_, broken) => {
      const first = await openPlan()
      first.unmount()
      forgetOpenNotes()
      localStorage.setItem(STORAGE_KEY, broken(localStorage.getItem(STORAGE_KEY) ?? ''))

      const { user } = await open()
      await standsOn('Notes')
      await user.click(await card(/^Home/))

      await standsOn('Home')
      expect(localStorage.getItem(STORAGE_KEY)).toContain(HOME)
    })
  })

  describe('a note deleted on another device', () => {
    it('makes room for the nearest place above, and Back never shows it', async () => {
      const { user, router } = await openPlan()
      await user.click(await card(/^Ideas/))
      await standsOn('Ideas')

      await api.deleteNotes(PLAN, 2)
      await news()

      await standsOn('Apps')
      const shown: (string | null)[] = []
      const observer = new MutationObserver(() => {
        shown.push(
          document.querySelector('[data-page-kind="note"]')?.getAttribute('aria-label') ?? null,
        )
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true })
      // The entry of Plan.
      await back(router)
      await rest()
      await standsOn('Apps')
      await back(router)
      await rest()
      await standsOn('Apps')
      await back(router)
      await standsOn('Notes')
      observer.disconnect()
      // It stood on Apps all the while: only the last step changed anything.
      expect(shown).toContain('Notes')
      expect(shown).not.toContain('Plan')
      expect(shown).not.toContain('Ideas')
      expect(await content(PLAN)).toBeUndefined()
    })

    describe.each(['shown earlier', 'on show'])(
      'and brought back there, when it was %s',
      (when) => {
        const deletedAndBack = async () => {
          const view = await openPlan()
          if (when === 'shown earlier') {
            await view.user.click(level('Apps'))
            await standsOn('Apps')
          }
          await api.deleteNotes(PLAN, 2)
          await news()
          await standsOn('Apps')
          const place = { title: 'Plan', parentKey: APPS }
          const back = await api.saveNote('note', PLAN, 'Again', 0, place)
          expect(back.status).not.toBe('conflict')
          return view
        }
        const NOTE = new RegExp(`^GET /api/notes/note/${PLAN}$`)
        const staysOnPlan = async () => {
          await act(rest)
          expect(browser()).toHaveAttribute('data-page-key', PLAN)
        }

        it('opens with the first click', async () => {
          const { user } = await deletedAndBack()
          await news()

          await user.click(await card(/^Plan/))

          await staysOnPlan()
          await standsOn('Plan')
          expect(editorText(await textOf('Plan'))).toBe('Again')
        })

        it('opens while the read is held', async () => {
          const { user } = await deletedAndBack()
          await news()
          const plan = await card(/^Plan/)
          const reading = holdRequests(server, NOTE)

          await user.click(plan)

          await staysOnPlan()
          expect(titleField()).toHaveAttribute('readonly')
          await reading.release()
          await standsOn('Plan')
        })

        it('opens offline, and says that it could not be loaded', async () => {
          const { user } = await deletedAndBack()
          await news()
          const plan = await card(/^Plan/)
          server.setOffline(true)

          await user.click(plan)

          await staysOnPlan()
          expect(await inBrowser().findByText(/could not be loaded/)).toBeVisible()
        })

        it('opens from a list that knows of it before the news does', async () => {
          const { user } = await deletedAndBack()
          holdRequests(server, /^GET \/api\/changes/)
          // Something made here reads the lists again.
          await user.click(newNote())
          await standsOn('Untitled')
          await user.click(level('Apps'))

          await user.click(await card(/^Plan/))

          await staysOnPlan()
          await standsOn('Plan')
        })
      },
    )

    it('stays when it was brought back there and what was typed here is taken back', async () => {
      await write(PLAN, 'one')
      await openPlan()
      const text = await textOf('Plan')
      typeInto(text, ' two')
      await api.deleteNotes(PLAN, 2)
      await news()
      await api.saveNote('note', PLAN, 'Again', 0, { title: 'Plan', parentKey: APPS })
      const reading = holdRequests(server, new RegExp(`^GET /api/notes/note/${PLAN}$`))
      await news()

      replaceText(text, 'one')
      await act(() => new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 100)))

      expect(browser()).toHaveAttribute('data-page-key', PLAN)
      await reading.release()
      await waitFor(async () => {
        expect(editorText(await textOf('Plan'))).toBe('Again')
      })
    })

    it.each([
      ['leaves the browser on "Notes"', 'Notes'],
      ['and in its history moves the browser to the nearest place above', 'Apps'],
    ])('while the app was closed %s', async (_, title) => {
      const first = await openPlan()
      const at = first.router.state.location
      first.unmount()
      forgetOpenNotes()
      await api.deleteNotes(PLAN, 2)

      await open(title === 'Apps' ? [at] : undefined)

      await standsOn(title)
    })

    it('stays while text typed in it is not saved, which brings it back', async () => {
      await write(PLAN, 'one')
      await openPlan()
      const put = holdRequests(server, /^PUT /)
      typeInto(await textOf('Plan'), ' two')

      await api.deleteNotes(PLAN, 2)
      await news()
      await standsOn('Plan')
      expect(editorText(await textOf('Plan'))).toBe('one two')
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await put.release()

      await waitFor(async () => {
        expect(await content(PLAN)).toBe('one two')
      })
      await standsOn('Plan')
    })

    it('can still be given another title while its text is not saved', async () => {
      const { user } = await openPlan()
      const put = holdRequests(server, /^PUT /)
      typeInto(await textOf('Plan'), 'one')
      await api.deleteNotes(PLAN, 2)
      await news()

      await user.type(titleField(), ' B')

      expect(titleField()).toHaveValue('Plan B')
      await put.release()
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({ title: 'Plan B', content: 'one' })
      })
    })

    it.each(['text', 'title'])('leaves no cursor of its %s in the other note', async (where) => {
      const { user } = await openPlan()
      if (where === 'text') placeCursor(await textOf('Plan'), 0)
      else await user.click(titleField())

      await api.deleteNotes(PLAN, 2)
      await news()
      await standsOn('Apps')

      expect(browser()).toHaveFocus()
      await user.keyboard('typed on')
      await rest()
      expect(titleField()).toHaveValue('Apps')
      expect(editorText(await textOf('Apps'))).toBe('')
    })
  })

  describe('leaving a note', () => {
    it('saves its text and title, each in the note they were typed in', async () => {
      const { user, router } = await openPlan()
      typeInto(await textOf('Plan'), 'Ship it')
      await user.type(titleField(), ' B')

      await back(router)

      await standsOn('Apps')
      await user.keyboard('typed on')
      await waitFor(async () => {
        expect(await api.getNote('note', PLAN)).toMatchObject({
          title: 'Plan B',
          content: 'Ship it',
        })
      })
      expect(await api.getNote('note', APPS)).toMatchObject({ title: 'Apps', content: '' })
      expect(titleField()).toHaveValue('Apps')
      expect(editorText(await textOf('Apps'))).toBe('')
    })

    it('keeps its conflict, and shows it again', async () => {
      await write(PLAN, 'one')
      const { user } = await openPlan()
      const put = holdRequests(server, /^PUT /)
      replaceText(await textOf('Plan'), 'mine')
      await write(PLAN, 'theirs', 2)
      await waitFor(() => {
        expect(put.count()).toBe(1)
      })
      await put.release()
      expect(await inBrowser().findByText(/Conflict: this page changed elsewhere/)).toBeVisible()

      await user.click(level('Apps'))
      await standsOn('Apps')
      expect(browser().querySelector('.conflict')).toBeNull()
      await user.click(await card(/^Plan/))

      expect(await inBrowser().findByText(/Conflict: this page changed elsewhere/)).toBeVisible()
      expect(await content(PLAN)).toBe('theirs')
    })

    it('never shows the title of another note meanwhile', async () => {
      const { user } = await openPlan()
      const reading = holdRequests(server, new RegExp(`^GET /api/notes/note/${HOME}$`))
      await user.click(level('Notes'))
      await standsOn('Notes')

      fireEvent.click(await card(/^Home/))

      expect(titleField()).toHaveValue('Home')
      expect(browser()).toHaveAccessibleName('Home')
      await reading.release()
    })
  })
})
