import type { Note } from '@agendina/contract'
import { ROOT_NOTE, type DayKey } from '@agendina/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useMemo } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { PageFocus, PageFocusContext } from '../planner/pageFocus.ts'
import { PlannerContext } from '../planner/PlannerContext.tsx'
import { NotesBrowser } from './NotesBrowser.tsx'
import { forgetOpenNotes, OpenNotesContext, useOpenNotes } from './openNotes.ts'
import '../styles.css'

const id = (n: number) => `3f2a0000-0000-4000-8000-${String(n).padStart(12, '0')}`

const note = (n: number, title: string, parentKey: string, content = ''): Note => ({
  kind: 'note',
  key: id(n),
  title,
  parentKey,
  content,
  revision: 1,
  templateId: null,
  templateRevision: null,
  updatedAt: new Date(Date.UTC(2026, 9, 26, 9) + n).toISOString(),
})

/** Answers reads from `notes`, as browser mode has no server; what is saved does not arrive. */
const apiOf = (notes: Note[]) =>
  new Api((url, init) => {
    if (init?.method === 'PUT') return Promise.reject(new TypeError('Failed to fetch'))
    if (url.endsWith('/tree')) {
      const tree = notes.map(({ key, title, parentKey, revision, updatedAt }) => ({
        key,
        title,
        parentKey,
        createdAt: updatedAt,
        revision,
      }))
      return Promise.resolve(Response.json({ notes: tree }))
    }
    const [, key, children] = /\/note\/([^/]+)(\/children)?$/.exec(url) ?? []
    if (children !== undefined) {
      return Promise.resolve(Response.json({ notes: notes.filter((n) => n.parentKey === key) }))
    }
    const found = notes.find((n) => n.key === key)
    return Promise.resolve(
      found === undefined
        ? Response.json({ error: 'not_found' }, { status: 404 })
        : Response.json({ note: found }),
    )
  })

const currentDay = () => '2026-10-26' as DayKey

function Panel({ width }: { width: number }) {
  const { browser } = useOpenNotes('test')
  const here = useMemo(
    () => ({
      layoutId: 'test',
      shown: new Map([['notes', { note: browser, role: 'browser' as const, editable: true }]]),
      currentDay,
      deletedPins: new Set<string>(),
      setPinDeleted: () => undefined,
      onGone: () => undefined,
    }),
    [browser],
  )
  const focus = useMemo(
    () => ({ store: new PageFocus(), focusAfterNavigation: () => undefined }),
    [],
  )
  return (
    <PageFocusContext value={focus}>
      <PlannerContext value={{ weekRule: { firstDay: 1, minimalDays: 4 } }}>
        <OpenNotesContext value={here}>
          <div data-frame="" style={{ display: 'flex', width, height: 700 }}>
            <NotesBrowser panelId="notes" />
          </div>
        </OpenNotesContext>
      </PlannerContext>
    </PageFocusContext>
  )
}

/** The browser, `width` px wide, on note `at`. */
async function show(notes: Note[], at: string, width = 768, queryClient = new QueryClient()) {
  localStorage.setItem('agendina.notes', JSON.stringify({ test: at }))
  await document.fonts.load('600 28px "Source Serif 4 Variable"')
  await document.fonts.load('14px "Inter Variable"')
  const router = createMemoryRouter([{ path: '*', element: <Panel width={width} /> }])
  await render(
    <AppProviders
      api={apiOf(notes)}
      now={() => new Date('2026-10-26T10:00:00')}
      locale="en-US"
      screen="desktop"
      currentPath={() => router.state.location.pathname}
      currentState={() => router.state.location.state as unknown}
    >
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppProviders>,
  )
  await expect.poll(() => document.querySelector('[data-editor]')).not.toBeNull()
}

const find = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element
}
const box = (selector: string) => find(selector).getBoundingClientRect()
/** What is drawn of an element: of a status its text, which can be wider than its box. */
const edges = (selector: string) => {
  const range = document.createRange()
  range.selectNodeContents(find(selector))
  const drawn = selector === '.save-status' ? range : find(selector)
  const { left, right, top, bottom } = drawn.getBoundingClientRect()
  return { left, right, top, bottom }
}
const card = (name: RegExp) => page.getByRole('button', { name }).element() as HTMLElement
const part = (of: HTMLElement, selector: string) => {
  const element = of.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`no ${selector} in the card`)
  return element
}
const levels = () =>
  [...document.querySelectorAll<HTMLElement>('.note-path button')].map(
    (button) => button.getAttribute('aria-label') ?? button.textContent,
  )
/** Nothing sticks out of the panel at the side. */
const fitsAcross = () => {
  const panel = find('.note-page')
  return panel.scrollWidth <= panel.clientWidth
}

beforeEach(() => {
  localStorage.clear()
  forgetOpenNotes()
})

describe('the cards', () => {
  const long = '- [ ] Something to do\n'.repeat(200)
  const notes = [
    note(1, 'Long', ROOT_NOTE, long),
    note(2, 'Short', ROOT_NOTE, 'One line'),
    note(3, 'Holding', ROOT_NOTE, long),
    note(4, 'Inside', id(3)),
    note(5, 'Heading', ROOT_NOTE, 'First\n\n## Second\n\nThird'),
  ]

  it('are 176px high side by side, and as high as their text up to that in one column', async () => {
    await show(notes, ROOT_NOTE)
    await expect.poll(() => page.getByRole('button', { name: /^Long/ }).query()).not.toBeNull()

    expect(card(/^Long/).offsetHeight).toBe(176)
    expect(card(/^Short/).offsetHeight).toBe(176)

    find('[data-frame]').style.width = '320px'

    await expect.poll(() => card(/^Short/).offsetHeight).toBeLessThan(100)
    await expect.poll(() => card(/^Long/).offsetHeight).toBe(176)
    expect(card(/^Short/).offsetWidth).toBe(card(/^Long/).offsetWidth)
  })

  it('fade where there is more text, above the count of the notes inside', async () => {
    await show(notes, ROOT_NOTE)
    const mask = (name: RegExp) => getComputedStyle(part(card(name), '.note-card-text')).maskImage

    await expect.poll(() => mask(/^Long/)).toContain('linear-gradient')
    expect(mask(/^Short/)).toBe('none')
    const text = part(card(/^Holding/), '.note-card-text').getBoundingClientRect()
    const count = part(card(/^Holding/), '.note-card-inside').getBoundingClientRect()
    expect(text.bottom).toBeLessThanOrEqual(count.top)
    expect(count.bottom).toBeLessThan(card(/^Holding/).getBoundingClientRect().bottom)
  })

  it('have all their text in one size, with little space around a heading', async () => {
    await show(notes, ROOT_NOTE)
    await expect.poll(() => card(/^Heading/).querySelectorAll('.cm-line').length).toBe(5)

    const lines = [...card(/^Heading/).querySelectorAll<HTMLElement>('.cm-line')]
    expect(lines.map((line) => line.offsetHeight)).toEqual([20, 4, 20, 4, 20])
    expect(new Set(lines.map((line) => getComputedStyle(line).fontSize))).toEqual(new Set(['14px']))
  })

  it('open one note for a double click, not one inside it that comes under the pointer', async () => {
    await show([note(1, 'Outer', ROOT_NOTE), note(2, 'Inner', id(1))], ROOT_NOTE)
    // Where the card of Inner comes to be too: right under the text.
    find('.note-cards').style.marginTop = '0'

    await userEvent.dblClick(card(/^Outer/), {
      position: { x: 60, y: 120 },
      // As by hand: the notes inside are there before the second click.
      delay: 100,
    })

    await expect.poll(() => page.getByRole('region', { name: 'Outer' }).query()).not.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect.poll(() => page.getByRole('region', { name: 'Outer' }).query()).not.toBeNull()
  })

  it('are drawn only near the part in view, when there are many', async () => {
    const many = Array.from({ length: 1000 }, (_, i) =>
      note(i + 1, `Note ${String(i)}`, ROOT_NOTE, long),
    )
    await show(many, ROOT_NOTE)
    await expect.poll(() => document.querySelectorAll('.note-card').length).toBe(1000)
    await expect
      .poll(() => document.querySelectorAll('.note-card .cm-line').length)
      .toBeGreaterThan(0)

    const drawn = () => document.querySelectorAll('.note-card .cm-editor').length
    expect(drawn()).toBeLessThan(60)

    find('.page-body').scrollTop = 30_000

    await expect.poll(drawn).toBeGreaterThan(20)
    expect(drawn()).toBeLessThan(120)
  })
})

describe('the header', () => {
  const notes = [note(1, 'Apps', ROOT_NOTE), note(2, 'Plan', id(1), 'Text')]

  it('has the button beside the title, and under it in a panel below 480px', async () => {
    await show(notes, id(2), 480)
    expect(box('.note-new').top).toBeLessThan(box('.note-title').bottom)

    find('[data-frame]').style.width = '478px'

    await expect.poll(() => box('.note-new').top).toBeGreaterThanOrEqual(box('.note-title').bottom)
    expect(box('.note-new').left).toBe(box('.note-title').left)
    expect(fitsAcross()).toBe(true)
  })

  it.each([240, 260, 300, 318, 340, 420, 478])(
    'has nothing over anything else at %ipx, also with the longest status',
    async (width) => {
      await show([...notes, note(3, 'Long', id(1), 'Text')], id(2), width)
      const fits = () => {
        const parts = ['.save-status', '.page-text-size', '.note-new', '.note-more', '.note-path']
        const boxes = [...parts, '.note-title'].map((each) => ({ each, ...edges(each) }))
        const panel = edges('.note-page')
        for (const [i, a] of boxes.entries()) {
          expect(a.left >= panel.left && a.right <= panel.right, `${a.each} sticks out`).toBe(true)
          for (const b of boxes.slice(i + 1)) {
            const apart =
              a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
            expect(apart, `${a.each} over ${b.each}`).toBe(true)
          }
        }
      }
      await userEvent.click(find('[data-editor] .cm-content'))
      await expect.poll(() => find('.save-status').textContent).toBe('Saved')
      fits()

      await userEvent.keyboard('x')
      await expect
        .poll(() => find('.save-status').textContent, { timeout: 5000 })
        .toBe('Offline, will retry')
      fits()
    },
  )

  it('breaks a title of 200 characters without a space into lines', async () => {
    const title = 'm'.repeat(200)
    await show([note(1, title, ROOT_NOTE)], id(1), 320)

    expect(fitsAcross()).toBe(true)
    const field = find('.note-title textarea')
    expect(field.offsetHeight).toBeGreaterThan(36 * 5)
    // All of it shows, without scrolling inside the title.
    expect(field.scrollHeight).toBeLessThanOrEqual(field.offsetHeight)
    expect(box('.note-new').top).toBeGreaterThanOrEqual(box('.note-title').bottom)
  })

  it('grows with the title as it is typed', async () => {
    await show(notes, id(2), 320)
    const before = box('.note-title').height

    await userEvent.type(page.getByRole('textbox', { name: 'Title' }), ' for a much longer title')

    expect(box('.note-title').height).toBeGreaterThan(before)
    const field = find('.note-title textarea')
    expect(field.scrollHeight).toBeLessThanOrEqual(field.offsetHeight)
  })
})

describe('the title', () => {
  it('keeps the cursor where it was when a title from elsewhere takes its place', async () => {
    const notes = [note(1, 'Plan', ROOT_NOTE)]
    const queryClient = new QueryClient()
    await show(notes, id(1), 768, queryClient)
    const title = find('.note-title textarea') as HTMLTextAreaElement
    await expect.poll(() => title.value).toBe('Plan')
    await userEvent.click(title)
    await userEvent.keyboard('{Home}{ArrowRight}{ArrowRight}')

    notes[0] = { ...note(1, 'Newer', ROOT_NOTE), revision: 2 }
    await queryClient.invalidateQueries()

    await expect.poll(() => title.value).toBe('Newer')
    expect(document.activeElement).toBe(title)
    expect([title.selectionStart, title.selectionEnd]).toEqual([2, 2])
  })
})

describe('a path that does not fit', () => {
  const titles = ['Home', 'Kitchen', 'Renovation 2027', 'Electrical work', 'Questions']
  const deep = titles.map((title, i) => note(i + 1, title, i === 0 ? ROOT_NOTE : id(i)))

  it('keeps its first and last level, and lists the others under "…"', async () => {
    await show(deep, id(5), 320)
    await expect.poll(levels).toEqual(['Notes', 'Show the hidden levels', 'Electrical work'])

    await userEvent.click(page.getByRole('button', { name: 'Show the hidden levels' }))

    const items = () =>
      [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)
    expect(items()).toEqual(['Home', 'Kitchen', 'Renovation 2027'])
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect.poll(() => page.getByRole('region', { name: 'Kitchen' }).query()).not.toBeNull()
    expect(items()).toEqual([])
  })

  it('gives the focus back when the menu is closed with Escape', async () => {
    await show(deep, id(5), 320)
    const more = page.getByRole('button', { name: 'Show the hidden levels' })
    await userEvent.click(more)
    expect(document.activeElement?.textContent).toBe('Home')

    await userEvent.keyboard('{Escape}')

    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(more.element())
  })

  it('shows all levels again where there is room', async () => {
    await show(deep, id(5), 320)
    await expect.poll(() => levels().length).toBe(3)

    find('[data-frame]').style.width = '768px'

    await expect.poll(levels).toEqual(['Notes', ...titles.slice(0, 4)])
  })

  it('cuts a very long last level rather than sticking out', async () => {
    const long = [note(1, 'w'.repeat(200), ROOT_NOTE), note(2, 'Plan', id(1))]
    await show(long, id(2), 320)

    await expect.poll(() => levels().length).toBe(2)
    expect(box('.note-path li:last-child').right).toBeLessThanOrEqual(box('.note-path').right + 0.5)
    expect(fitsAcross()).toBe(true)
  })
})
