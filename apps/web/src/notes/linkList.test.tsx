import { ROOT_NOTE, layoutOf, type LayoutNode } from '@agendina/core'
import { isolateHistory, redo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Api } from '../api/client.ts'
import {
  cursorPosition,
  editorText,
  insertAtCursor,
  placeCursor,
  replaceText,
  typeAtCursor,
  undoIn,
} from '../test/editor.ts'
import { holdRequests } from '../test/heldSaves.ts'
import { renderApp } from '../test/render.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { settingsWithLayout } from '../test/settings.ts'
import { forgetOpenNotes } from './openNotes.ts'

const APPS = '3f2a0000-0000-4000-8000-000000000001'
const PRESETS = '3f2a0000-0000-4000-8000-000000000002'
const SPREAD = '3f2a0000-0000-4000-8000-000000000003'
const HOME = '3f2a0000-0000-4000-8000-000000000004'

const DAY = 'Saturday, December 26, 2026'
const WEEK = 'Week 52'
const CREATE = /^POST \/api\/notes\/note$/

const page = (kind: 'day' | 'week'): LayoutNode => ({
  ...{ type: 'panel', id: kind, panel: { type: 'note', kind, offset: 0 } },
})
const LAYOUT = layoutOf({
  ...{ type: 'split', id: 'split', direction: 'row' },
  children: [
    page('week'),
    page('day'),
    { type: 'panel', id: 'notes', panel: { type: 'notesBrowser' } } as const,
  ].map((node) => ({ node, size: 1 })),
})

describe('the list that "[[" opens', () => {
  let server: TestServer
  /** Another device, straight to the server. */
  let api: Api

  beforeEach(async () => {
    server = await startTestServer()
    await server.signup()
    api = new Api(server.fetch)
    await api.saveSettings(settingsWithLayout(LAYOUT))
    await api.createNote({ key: APPS, title: 'Apps', parentKey: ROOT_NOTE })
    await api.createNote({ key: PRESETS, title: 'Layout presets', parentKey: APPS })
    await api.createNote({ key: SPREAD, title: 'Weekly spread', parentKey: PRESETS })
    await api.createNote({ key: HOME, title: 'Home', parentKey: ROOT_NOTE })
  })

  afterEach(async () => {
    // Leaving the page saves it, which the closed database would answer with errors.
    server.setOffline(true)
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
    forgetOpenNotes()
    await server.close()
  })

  const text = (name: string) => screen.findByRole('textbox', { name })
  /** The app, with the cursor at the end of `content` on the day. */
  const open = async (content = '', at = content.length) => {
    if (content !== '') await api.saveNote('day', '2026-12-26', content, 0)
    const view = renderApp(server, '/day/2026-12-26', { now: new Date('2026-12-26T10:00:00') })
    const day = await text(DAY)
    // The notes are there.
    await screen.findByRole('button', { name: /^Home/ })
    placeCursor(day, at)
    return { ...view, day }
  }
  const list = () => screen.queryByRole('listbox', { name: 'Link to' })
  const rows = () =>
    within(screen.getByRole('listbox', { name: 'Link to' }))
      .getAllByRole('option')
      .map((option) => option.textContent.replace(/\s/g, ' '))
  const active = () =>
    within(screen.getByRole('listbox', { name: 'Link to' }))
      .getByRole('option', { selected: true })
      .textContent.replace(/\s/g, ' ')
  const press = (on: HTMLElement, key: string, init: object = {}) =>
    fireEvent.keyDown(on, { key, ...init })
  const news = () => {
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
  }
  const titles = async () => (await api.noteTree()).map(({ title }) => title)
  const made = async (title: string) =>
    (await api.noteTree()).filter((note) => note.title === title)
  const linkTo = /^\[packing list\]\(\/note\/([\da-f-]{36})\)$/
  const failed = 'The note “packing list” could not be created.'

  it('has notes with their place, then weeks and days with their dates, then ways to create', async () => {
    const { day } = await open('Try the ')

    typeAtCursor(day, '[[we')

    expect(rows()).toEqual([
      'Weekly spreadNotes › Apps › Layout presets',
      'Week 52Dec 21 – 27, 2026',
      'Week 53Dec 28 – Jan 3',
      'WednesdayDec 23, 2026',
      'Create “we”in Notes',
      'Create “we”…Choose where',
    ])
    expect(active()).toMatch(/^Weekly spread/)
    expect([...document.querySelectorAll('.link-list strong')].map((b) => b.textContent)).toEqual([
      ...['We', 'We', 'We', 'We'],
    ])
  })

  it('writes the link in place of what was typed, with the cursor after it, as one step', async () => {
    const { day } = await open('Try the ')
    typeAtCursor(day, '[[we')

    press(day, 'Enter')

    const written = `Try the [Weekly spread](/note/${SPREAD})`
    expect(editorText(day)).toBe(written)
    expect(cursorPosition(day)).toBe(written.length)
    expect(list()).toBeNull()
    typeAtCursor(day, ' now')
    undoIn(day)
    expect(editorText(day)).toBe(written)
    undoIn(day)
    expect(editorText(day)).toBe('Try the [[we')
    expect(list()).toBeNull()
  })

  it('goes through the rows with the arrows, round and round, and links to weeks and days', async () => {
    const { day } = await open()
    typeAtCursor(day, '[[we')

    press(day, 'ArrowUp')
    expect(active()).toMatch(/^Create “we”…/)
    press(day, 'ArrowDown')
    press(day, 'ArrowDown')
    expect(active()).toMatch(/^Week 52/)
    press(day, 'Enter')

    expect(editorText(day)).toBe('[Week 52](/week/2026-12-21)')
    typeAtCursor(day, ' [[tomor')
    press(day, 'Enter')
    expect(editorText(day)).toBe('[Week 52](/week/2026-12-21) [Sunday](/day/2026-12-27)')
  })

  it('chooses a row that is clicked, and leaves the cursor in the text', async () => {
    const { day, user } = await open()
    typeAtCursor(day, '[[ho')

    await user.click(screen.getByRole('option', { name: /^Home/ }))

    expect(editorText(day)).toBe(`[Home](/note/${HOME})`)
    expect(day).toHaveFocus()
  })

  it('is a listbox that the text, which keeps the focus, points into; the number is announced', async () => {
    const { day } = await open()
    expect(day).not.toHaveAttribute('aria-controls')

    typeAtCursor(day, '[[we')

    expect(day).toHaveFocus()
    expect(day).toHaveAttribute('aria-controls', list()?.id)
    const option = () => screen.getByRole('option', { selected: true })
    expect(day).toHaveAttribute('aria-activedescendant', option().id)
    press(day, 'ArrowDown')
    expect(day).toHaveAttribute('aria-activedescendant', option().id)
    const said = () => document.querySelector('[aria-live="polite"].visually-hidden:not(:empty)')
    expect(said()).toHaveTextContent('6 results')
    press(day, 'Escape')
    expect(said()).toBeNull()
    expect(day).not.toHaveAttribute('aria-activedescendant')
  })

  it('escapes what markdown would read in a title', async () => {
    const odd = '3f2a0000-0000-4000-8000-0000000000aa'
    await api.createNote({ key: odd, title: 'odd [b] \\ *c*', parentKey: 'root' })
    const { day } = await open()
    typeAtCursor(day, '[[odd')
    press(day, 'Enter')
    expect(editorText(day)).toBe(`[odd \\[b\\] \\\\ \\*c\\*](/note/${odd})`)
  })

  it('tells notes of the same name apart, also where their short places are the same', async () => {
    const id = (n: number) => `3f2a0000-0000-4000-8000-00000000001${String(n)}`
    const under = async (n: number, title: string, parentKey: string) => {
      await api.createNote({ key: id(n), title, parentKey })
      return id(n)
    }
    for (const [n, parent] of [
      [0, APPS],
      [3, HOME],
    ] as const) {
      await under(n + 2, 'Plans', await under(n + 1, '2026', await under(n, 'Old', parent)))
    }
    const { day } = await open()

    typeAtCursor(day, '[[Plans')

    expect(rows()).toEqual(['PlansNotes › Apps › Old › 2026', 'PlansNotes › Home › Old › 2026'])
  })

  it('asks the server nothing while one types', async () => {
    const { day } = await open()
    const real = server.fetch
    const asked: string[] = []
    server.fetch = (input, init) => {
      asked.push(input)
      return real(input, init)
    }

    typeAtCursor(day, '[[weekly')
    press(day, 'ArrowDown')

    expect(asked).toEqual([])
  })

  describe('opens', () => {
    it('before text that is there, which stays', async () => {
      const { day } = await open('existing text', 0)
      typeAtCursor(day, '[[ho')
      expect(rows()[0]).toBe('HomeNotes')
      press(day, 'Enter')
      expect(editorText(day)).toBe(`[Home](/note/${HOME})existing text`)
    })

    it('in the middle of a word', async () => {
      const { day } = await open('foobar', 3)
      typeAtCursor(day, '[[ho')
      press(day, 'Enter')
      expect(editorText(day)).toBe(`foo[Home](/note/${HOME})bar`)
    })

    it('not for pasted brackets, but for ones typed after that', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[ho', 'input.paste')
      expect(list()).toBeNull()
      typeAtCursor(day, 'm')
      expect(list()).toBeNull()
      typeAtCursor(day, ' [[ho')
      expect(list()).not.toBeNull()
    })

    it.each([
      ['a code block', '```\n', '\n```'],
      ['code in a line', 'a `b ', '` c'],
      ['HTML', '<div>', '</div>'],
      ['an image', 'look!', ''],
      ['an escaped bracket', 'a \\', ''],
    ])('not in %s', async (_, before, after) => {
      const { day } = await open(before + after, before.length)
      typeAtCursor(day, '[[ho')
      expect(list()).toBeNull()
      press(day, 'Enter')
      expect(editorText(day)).not.toContain('/note/')
    })

    it('in a cell of a table, up to the next one', async () => {
      const table = '| a | b |\n|---|---|\n|  |  |'
      const { day } = await open(table, table.length - 5)
      typeAtCursor(day, '[[ho')
      press(day, 'Enter')
      expect(editorText(day)).toBe(`| a | b |\n|---|---|\n| [Home](/note/${HOME}) |  |`)
      typeAtCursor(day, '[[ho')
      expect(list()).not.toBeNull()
      typeAtCursor(day, '|')
      expect(list()).toBeNull()
    })

    it('not in a title', async () => {
      const { user } = await open()
      await user.click(screen.getByRole('button', { name: /^Home/ }))
      await user.type(await screen.findByRole('textbox', { name: 'Title' }), '[[[[ho')
      expect(list()).toBeNull()
    })

    it('not in a template', async () => {
      renderApp(server, '/day/2026-12-26/settings/templates')
      const template = await text('Day template')
      placeCursor(template, editorText(template).length)
      typeAtCursor(template, '[[we')
      expect(list()).toBeNull()
    })
  })

  describe('closes', () => {
    it('at "]", at a line break, and when the cursor moves away', async () => {
      const { day } = await open()
      const openAgain = () => {
        replaceText(day, '')
        placeCursor(day, 0)
        typeAtCursor(day, '[[ho')
        expect(list()).not.toBeNull()
      }
      openAgain()
      typeAtCursor(day, ']')
      expect(list()).toBeNull()
      openAgain()
      typeAtCursor(day, '\n')
      expect(list()).toBeNull()
      openAgain()
      placeCursor(day, 3)
      expect(list()).toBeNull()
      placeCursor(day, 4)
      expect(list()).toBeNull()
    })

    it('with Escape, until there is a new "[["', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[ho')
      press(day, 'Escape')
      expect(list()).toBeNull()
      typeAtCursor(day, 'me')
      expect(list()).toBeNull()
      expect(editorText(day)).toBe('[[home')
      typeAtCursor(day, ' [[')
      expect(list()).not.toBeNull()
    })

    it('when the text is left', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[ho')
      act(() => {
        day.blur()
      })
      expect(list()).toBeNull()
    })
  })

  describe('leaves the keys alone', () => {
    it.each([
      ['a composition', { isComposing: true }],
      ['one that has just ended, as in Safari', { keyCode: 229 }],
      ['Shift', { shiftKey: true }],
    ])('during %s', async (_, init) => {
      const { day } = await open()
      typeAtCursor(day, '[[ho')
      press(day, 'ArrowDown', init)
      expect(active()).toMatch(/^Home/)
      press(day, 'Enter', init)
      expect(editorText(day)).not.toContain('/note/')
    })

    it('without a row: Enter begins a line', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[   ')
      expect(list()).toBeNull()

      press(day, 'Enter', { keyCode: 13 })

      expect(editorText(day)).toMatch(/^\[\[ *\n/)
      expect(await titles()).toHaveLength(4)
    })
  })

  describe('while it is open', () => {
    it('follows the text that another device changes', async () => {
      const { day } = await open('one\n\nend')
      await waitFor(() => {
        expect(screen.getAllByText('Saved')).not.toHaveLength(0)
      })
      typeAtCursor(day, ' [[ho')
      await api.saveNote('day', '2026-12-26', 'one more\n\nend', 1)
      news()
      // It arrives with the answer to the save of what is typed here.
      await waitFor(
        () => {
          expect(editorText(day)).toBe('one more\n\nend [[ho')
        },
        { timeout: 3000 },
      )
      expect(rows()[0]).toBe('HomeNotes')

      press(day, 'Enter')

      expect(editorText(day)).toBe(`one more\n\nend [Home](/note/${HOME})`)
    })

    it('has a note that is renamed, made or deleted meanwhile as it is then', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[ho')
      press(day, 'ArrowDown')
      expect(active()).toMatch(/^Create “ho”in/)
      await api.updateNote(HOME, { title: 'House' })
      await api.createNote({
        ...{ key: '3f2a0000-0000-4000-8000-000000000077', title: 'Horses', parentKey: ROOT_NOTE },
      })
      news()
      await waitFor(() => {
        expect(rows().slice(0, 2)).toEqual(['HouseNotes', 'HorsesNotes'])
      })
      // What was chosen stays chosen.
      expect(active()).toMatch(/^Create “ho”in/)
      press(day, 'ArrowUp')
      press(day, 'ArrowUp')
      await api.deleteNotes(HOME, 1)
      news()
      await waitFor(() => {
        expect(rows()[0]).toBe('HorsesNotes')
      })
      press(day, 'Enter')
      expect(editorText(day)).toMatch(/^\[Horses\]/)
    })
  })

  describe('creating a note', () => {
    it('puts it in Notes from a day, at once', async () => {
      const { day } = await open()
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      expect(rows()).toEqual([
        'Create “packing list”in Notes',
        'Create “packing list”…Choose where',
      ])

      press(day, 'Enter')

      const [, key] = linkTo.exec(editorText(day)) ?? []
      expect(key).toBeDefined()
      expect(cursorPosition(day)).toBe(editorText(day).length)
      // The link is not one to a deleted note while the server has not answered.
      typeAtCursor(day, '\n')
      await waitFor(() => {
        expect(document.querySelector('a.cm-link')).toHaveTextContent('packing list')
      })
      expect(document.querySelector('.cm-link-gone')).toBeNull()
      // Nor when the notes are read again meanwhile, as after news from another device.
      await api.createNote({
        ...{ key: '3f2a0000-0000-4000-8000-000000000078', title: 'Garden', parentKey: ROOT_NOTE },
      })
      news()
      await screen.findByRole('button', { name: /^Garden/ })
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
      expect(document.querySelector('.cm-link-gone')).toBeNull()
      await held.release()
      await waitFor(async () => {
        expect(await made('packing list')).toMatchObject([{ key, parentKey: ROOT_NOTE }])
      })
      expect(document.querySelector('.cm-link-gone')).toBeNull()
    })

    it('puts it in the note that is written in', async () => {
      const { user } = await open()
      await user.click(screen.getByRole('button', { name: /^Home/ }))
      const home = await text('Home')
      placeCursor(home, 0)
      typeAtCursor(home, '[[packing list')
      expect(rows()[0]).toBe('Create “packing list”in Home')
      press(home, 'Enter')
      await waitFor(async () => {
        expect(await made('packing list')).toMatchObject([{ parentKey: HOME }])
      })
    })

    it('is not offered for the exact title of a note, or for blanks', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[Home')
      expect(rows()).toEqual(['HomeNotes'])
      replaceText(day, '')
      placeCursor(day, 0)
      typeAtCursor(day, '[[ \u00a0 ')
      expect(list()).toBeNull()
    })

    it('cuts a title that is too long', async () => {
      const { day } = await open()
      // Letter by letter, with the list looked through for each, it takes seconds.
      typeAtCursor(day, '[[long ')
      insertAtCursor(day, 'long '.repeat(39))
      typeAtCursor(day, 'long ')
      expect(editorText(day)).toBe(`[[${'long '.repeat(41)}`)
      press(day, 'Enter')
      await waitFor(async () => {
        expect((await titles()).at(-1)).toHaveLength(199)
      })
      expect(editorText(day)).toMatch(/^\[(long ){39}long\]\(/)
    })

    it('undone, takes the link out and keeps the note', async () => {
      const { day } = await open()
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      undoIn(day)
      expect(editorText(day)).toBe('[[packing list')
      await waitFor(async () => {
        expect(await made('packing list')).toHaveLength(1)
      })
      expect(screen.queryByText(failed)).toBeNull()
    })

    it('makes one note when the same title is typed again at once', async () => {
      const { day } = await open()
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      await screen.findByRole('textbox', { name: DAY })
      typeAtCursor(day, ' [[packing list')
      await waitFor(() => {
        expect(rows()).toEqual(['packing listNotes'])
      })
      press(day, 'Enter')
      await held.release()
      const [one, two] = editorText(day).split(') [')
      expect(two).toBe(`${one?.slice(1) ?? ''})`)
      await waitFor(async () => {
        expect(await made('packing list')).toHaveLength(1)
      })
    })

    it('asks where it goes, and creates it there', async () => {
      const { day, user } = await open('Try the ')
      typeAtCursor(day, '[[packing list')
      press(day, 'ArrowDown')
      press(day, 'Enter')

      const dialog = screen.getByRole('dialog', { name: 'Where should “packing list” go?' })
      expect(dialog).toHaveAccessibleDescription('Choose the note to put it in.')
      expect(editorText(day)).toBe('Try the [[packing list')
      within(dialog).getByRole('button', { name: 'Create in Notes' })
      await user.click(within(dialog).getByRole('treeitem', { name: 'Home' }))
      await user.click(within(dialog).getByRole('button', { name: 'Create in Home' }))

      expect(screen.queryByRole('dialog')).toBeNull()
      expect(editorText(day)).toMatch(/^Try the \[packing list\]\(/)
      expect(day).toHaveFocus()
      expect(cursorPosition(day)).toBe(editorText(day).length)
      await waitFor(async () => {
        expect(await made('packing list')).toMatchObject([{ parentKey: HOME }])
      })
    })

    it('gives back the line as typed when that is cancelled', async () => {
      const { day, user } = await open('Try the ')
      typeAtCursor(day, '[[packing list')
      press(day, 'ArrowUp')
      press(day, 'Enter')
      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(editorText(day)).toBe('Try the [[packing list')
      expect(day).toHaveFocus()
      expect(cursorPosition(day)).toBe('Try the [[packing list'.length)
      expect(list()).toBeNull()
      expect(await titles()).toHaveLength(4)
    })
  })

  describe('when the note cannot be made', () => {
    /** Refuses to make notes; `later` on, that works again. */
    const refuse = () => {
      const real = server.fetch
      const state = { refused: 0, later: false }
      server.fetch = (input, init) => {
        if (state.later || !CREATE.test(`${init?.method ?? 'GET'} ${input}`))
          return real(input, init)
        state.refused += 1
        return Promise.resolve(Response.json({ error: 'parent_not_found' }, { status: 400 }))
      }
      return state
    }
    const saved = async () => (await api.getNote('day', '2026-12-26'))?.content

    it('the text goes back to what was typed, and the page says so', async () => {
      const { day } = await open('Try the ')
      const { refused } = refuse()
      expect(refused).toBe(0)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      typeAtCursor(day, ' today')

      expect(await screen.findByText(failed)).toHaveAttribute('role', 'alert')
      expect(editorText(day)).toBe('Try the [[packing list today')
      expect(cursorPosition(day)).toBe('Try the [[packing list today'.length)
      expect(list()).toBeNull()
      await waitFor(
        async () => {
          expect(await saved()).toBe('Try the [[packing list today')
        },
        { timeout: 3000 },
      )
      // Nor is it there to be found.
      typeAtCursor(day, ' [[packing')
      expect(rows()[0]).toMatch(/^Create/)
    })

    it('keeps the words of a link that was changed, without the link', async () => {
      const { day } = await open()
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      const view = EditorView.findFromDOM(day)
      act(() => {
        view?.dispatch({ changes: { from: 1, insert: 'my ' }, userEvent: 'input.type' })
      })
      refuse()
      await held.fail()
      await screen.findByText(failed, {}, { timeout: 4000 })
      expect(editorText(day)).toBe('my packing list')
    })

    it('neither undo nor redo brings the link back', async () => {
      const { day } = await open('Try the ')
      refuse()
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      typeAtCursor(day, ' today')
      await screen.findByText(failed)

      undoIn(day)
      expect(editorText(day)).toBe('Try the [[packing list')
      const view = EditorView.findFromDOM(day)
      act(() => {
        if (view !== null) redo(view)
      })
      expect(editorText(day)).toBe('Try the [[packing list today')
    })

    /** Types `words` as steps of their own to undo, as with pauses between them. */
    const typeInSteps = (day: HTMLElement, words: string[]) => {
      for (const word of words) {
        act(() => {
          EditorView.findFromDOM(day)?.dispatch({ annotations: isolateHistory.of('full') })
        })
        typeAtCursor(day, word)
      }
    }
    const redoIn = (day: HTMLElement) => {
      act(() => {
        const view = EditorView.findFromDOM(day)
        if (view !== null) redo(view)
      })
    }

    it('one undo takes back only the last of what was typed since, and redo brings it again', async () => {
      const { day } = await open('Try the ')
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      typeInSteps(day, [' one', ' two', ' three'])
      refuse()
      await held.fail()
      await screen.findByText(failed, {}, { timeout: 4000 })

      const steps = ['', ' one', ' one two', ' one two three'].map(
        (typed) => `Try the [[packing list${typed}`,
      )
      expect(editorText(day)).toBe(steps[3])
      undoIn(day)
      expect(editorText(day)).toBe(steps[2])
      undoIn(day)
      expect(editorText(day)).toBe(steps[1])
      undoIn(day)
      expect(editorText(day)).toBe(steps[0])
      // The link is no step any more: this is what was typed for it.
      undoIn(day)
      expect(editorText(day)).toBe('Try the ')
      for (const step of steps) {
        redoIn(day)
        expect(editorText(day)).toBe(step)
      }
      undoIn(day)
      typeInSteps(day, [' more'])
      await waitFor(
        async () => {
          expect(await saved()).toBe('Try the [[packing list one two more')
        },
        { timeout: 3000 },
      )
    })

    it('redo does not bring back a link that was undone before the failure', async () => {
      const { day } = await open('Try the ')
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      typeInSteps(day, [' one'])
      undoIn(day)
      undoIn(day)
      const failing = refuse()
      await held.fail()
      await waitFor(
        () => {
          expect(failing.refused).toBe(1)
        },
        { timeout: 4000 },
      )
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

      redoIn(day)
      expect(editorText(day)).toBe('Try the [[packing list one')
    })

    it('undo does not bring the link back on a page that was left and opened again', async () => {
      const { day, router } = await open('Try the ')
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      await act(() => router.navigate('/day/2027-01-06'))
      await act(() => router.navigate('/day/2026-12-26'))
      const again = await text(DAY)
      expect(editorText(again)).toMatch(/\/note\//)
      refuse()
      await held.fail()
      await screen.findByText(failed, {}, { timeout: 4000 })
      expect(editorText(again)).toBe('Try the [[packing list')

      undoIn(again)
      expect(editorText(again)).toBe('Try the [[packing list')
      await waitFor(
        async () => {
          expect(await saved()).toBe('Try the [[packing list')
        },
        { timeout: 3000 },
      )
    })

    describe('with only the answers lost', () => {
      /** The note is made, but this device gets no answer that says so. */
      const loseAnswers = () => {
        const real = server.fetch
        const state = { lost: 0 }
        server.fetch = async (input, init) => {
          const response = await real(input, init)
          if (!CREATE.test(`${init?.method ?? 'GET'} ${input}`)) return response
          state.lost += 1
          throw new TypeError('Failed to fetch')
        }
        return state
      }

      it('undo works as everywhere once the note is there, also over links to it', async () => {
        const { day } = await open()
        loseAnswers()
        typeAtCursor(day, '[[packing list')
        press(day, 'Enter')
        await screen.findByText(failed, {}, { timeout: 6000 })
        // The tree is read again, and has it.
        await screen.findByRole('button', { name: /^packing list/ })
        typeInSteps(day, [' and [[packing l'])
        press(day, 'Enter')
        const linked = editorText(day)
        expect(linked).toMatch(/^\[\[packing list and \[packing list\]\(\/note\//)
        typeInSteps(day, [' one', ' two', ' three'])

        undoIn(day)
        expect(editorText(day)).toBe(`${linked} one two`)
        undoIn(day)
        undoIn(day)
        expect(editorText(day)).toBe(linked)
        redoIn(day)
        expect(editorText(day)).toBe(`${linked} one`)
      }, 15_000)

      it('the link stays when the notes, read again meanwhile, have it', async () => {
        const { day } = await open()
        const losing = loseAnswers()
        typeAtCursor(day, '[[packing list')
        press(day, 'Enter')
        await waitFor(() => {
          expect(losing.lost).toBe(1)
        })
        news()
        await waitFor(
          () => {
            expect(losing.lost).toBe(3)
          },
          { timeout: 6000 },
        )
        await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

        expect(editorText(day)).toMatch(linkTo)
        expect(screen.queryByText(failed)).toBeNull()
        // It opens as the server has it, not as it was made here.
        const [, key = ''] = linkTo.exec(editorText(day)) ?? []
        await api.saveNote('note', key, 'socks', 1)
        typeAtCursor(day, '\n')
        fireEvent.click(await screen.findByRole('link', { name: 'packing list' }))
        const note = await text('packing list')
        await waitFor(() => {
          expect(editorText(note)).toBe('socks')
        })
      }, 15_000)
    })

    it('says nothing when the link was taken out already', async () => {
      const { day } = await open()
      const failing = refuse()
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      undoIn(day)
      await waitFor(() => {
        expect(failing.refused).toBe(1)
      })
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(screen.queryByText(failed)).toBeNull()
      expect(editorText(day)).toBe('[[packing list')
    })

    it('tries again after a lost connection, with the same key', async () => {
      const { day } = await open()
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      await held.fail()
      const [, key] = linkTo.exec(editorText(day)) ?? []
      await waitFor(
        async () => {
          expect(await made('packing list')).toMatchObject([{ key }])
        },
        { timeout: 3000 },
      )
      expect(editorText(day)).toMatch(linkTo)
    })

    it('takes back the link on a page left at once, also one on a second page', async () => {
      const { day, router } = await open('Try the ')
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      const week = await text(WEEK)
      placeCursor(week, 0)
      typeAtCursor(week, '[[pack')
      await waitFor(() => {
        expect(rows()[0]).toBe('packing listNotes')
      })
      press(week, 'Enter')
      await act(() => router.navigate('/day/2027-01-06'))
      expect(screen.queryByRole('textbox', { name: DAY })).toBeNull()
      await waitFor(async () => {
        expect(await saved()).toMatch(/\/note\//)
      })
      refuse()
      await held.fail()

      await waitFor(
        async () => {
          expect(await saved()).toBe('Try the [[packing list')
          expect((await api.getNote('week', '2026-12-21'))?.content).toBe('[[pack')
        },
        { timeout: 4000 },
      )
      await act(() => router.navigate('/day/2026-12-26'))
      expect(await screen.findAllByText(failed)).toHaveLength(2)
      expect(editorText(await text(DAY))).toBe('Try the [[packing list')
    })

    it('keeps the link when something was typed in the note meanwhile', async () => {
      const { day } = await open()
      const held = holdRequests(server, CREATE)
      typeAtCursor(day, '[[packing list')
      press(day, 'Enter')
      typeAtCursor(day, '\n')
      fireEvent.click(await screen.findByRole('link', { name: 'packing list' }))
      const note = await text('packing list')
      placeCursor(note, 0)
      typeAtCursor(note, 'socks')
      const failing = refuse()
      await held.fail()
      await waitFor(
        async () => {
          expect(await made('packing list')).toHaveLength(1)
        },
        { timeout: 4000 },
      )
      await waitFor(
        () => {
          expect(failing.refused).toBe(1)
        },
        { timeout: 4000 },
      )
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(editorText(day)).toMatch(/\/note\//)
      expect(screen.queryByText(failed)).toBeNull()
    })
  })
})
