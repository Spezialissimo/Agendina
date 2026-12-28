import type { Note } from '@agendina/contract'
import { ROOT_NOTE, type DayKey, type NoteView as DatedView } from '@agendina/core'
import { cursorDocEnd, cursorDocStart } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useMemo } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { LinkedFromContext } from '../notes/LinkedFrom.tsx'
import { NoteView } from '../notes/NoteView.tsx'
import { NotePage } from './NotePage.tsx'
import { PageFocus, PageFocusContext } from './pageFocus.ts'
import { PlannerContext } from './PlannerContext.tsx'
import '../styles.css'

const MONDAY = '2026-10-26' as DayKey
const HOME = '3f2a0000-0000-4000-8000-000000000001'
const INSIDE = '3f2a0000-0000-4000-8000-000000000002'
const LINKING = '3f2a0000-0000-4000-8000-000000000003'
const LINES = 120
const LONG = Array.from({ length: LINES }, (_, i) => `line ${String(i + 1)}`).join('\n')

type Kind = 'day' | 'week' | 'note'
const keyOf = (kind: Kind) => (kind === 'note' ? HOME : MONDAY)

const noteOf = (kind: Kind, key: string, content: string, title: string | null = null): Note => ({
  ...{ kind, key, content, title },
  parentKey: kind === 'note' ? ROOT_NOTE : null,
  ...{ revision: 1, templateId: null, templateRevision: null },
  updatedAt: '2026-10-26T09:00:00.000Z',
})

/** What the server has; browser mode has none. */
let text: string
let revision: number
let isLinked: boolean
let hasNotesInside: boolean
let queryClient: QueryClient
/** What the page is in: a drawer, or the planner on a phone. */
let around: { outer?: string; inner?: string; screen: 'desktop' | 'phone' }

const linking = (kind: Kind) =>
  noteOf('note', LINKING, `see [this](/${kind}/${keyOf(kind)})`, 'Kitchen')

const apiOf = (kind: Kind) => {
  const shown = () => ({
    ...noteOf(kind, keyOf(kind), text, kind === 'note' ? 'Home' : null),
    revision,
  })
  const inside = { ...noteOf('note', INSIDE, 'Something', 'Inside'), parentKey: HOME }
  return new Api((url) => {
    const answer = (body: object, status = 200) => Promise.resolve(Response.json(body, { status }))
    if (url.endsWith('/backlinks')) return answer({ pages: isLinked ? [linking(kind)] : [] })
    if (url.endsWith('/children')) return answer({ notes: hasNotesInside ? [inside] : [] })
    if (url.endsWith('/tree')) {
      const { key, title, parentKey, updatedAt, revision } = shown()
      const tree =
        kind === 'note' ? [{ key, title, parentKey, createdAt: updatedAt, revision }] : []
      return answer({ notes: tree })
    }
    if (url.includes('/templates/')) return answer({ template: null })
    if (url.includes('?')) return answer({ notes: [shown()] })
    if (url.endsWith(`/${kind}/${keyOf(kind)}`)) return answer({ note: shown() })
    return answer({ error: 'not_found' }, 404)
  })
}

const nothing = () => undefined

function Page({ kind }: { kind: Kind }) {
  const focus = useMemo(
    () => ({ store: new PageFocus(), focusAfterNavigation: () => undefined }),
    [],
  )
  const view = { type: 'note', kind, key: MONDAY, selected: true } as DatedView
  return (
    <PageFocusContext value={focus}>
      <PlannerContext value={{ weekRule: { firstDay: 1, minimalDays: 4 } }}>
        <LinkedFromContext value={true}>
          <div className={around.outer} data-screen={around.screen}>
            <div
              className={around.inner}
              data-frame=""
              style={{ display: 'flex', width: 600, height: 600 }}
            >
              {kind === 'note' ? (
                <NoteView
                  panelId="page"
                  noteKey={HOME}
                  startsInTitle={false}
                  onOpen={nothing}
                  onNewNote={nothing}
                  onGone={nothing}
                />
              ) : (
                <NotePage panelId="page" view={view} />
              )}
            </div>
          </div>
        </LinkedFromContext>
      </PlannerContext>
    </PageFocusContext>
  )
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const find = (selector: string) => {
  const [element] = all(selector)
  if (element === undefined) throw new Error(`no ${selector}`)
  return element
}
const box = (selector: string) => find(selector).getBoundingClientRect()
const editor = () => EditorView.findFromDOM(find('[data-editor] .cm-content')) as EditorView
const cursor = () => editor().state.selection.main
const frames = async (count = 3) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
}

async function show(kind: Kind) {
  queryClient = new QueryClient()
  await document.fonts.load('17px "Source Serif 4 Variable"')
  const router = createMemoryRouter([{ path: '*', element: <Page kind={kind} /> }])
  await render(
    <AppProviders
      api={apiOf(kind)}
      now={() => new Date('2026-10-26T10:00:00')}
      locale="en-US"
      screen={around.screen}
      currentPath={() => router.state.location.pathname}
      currentState={() => router.state.location.state as unknown}
    >
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppProviders>,
  )
  await expect.poll(() => all('[data-editor] .cm-line').length).toBeGreaterThan(0)
  if (isLinked) await expect.poll(() => all('.linked-from').length).toBe(1)
  if (hasNotesInside) await expect.poll(() => all('.note-card').length).toBe(1)
  await frames()
}

/** As at the next poll: what is on the server now is read again. */
async function whatFollowsIs(there: { linked?: boolean; inside?: boolean }) {
  isLinked = there.linked ?? isLinked
  hasNotesInside = there.inside ?? hasNotesInside
  await queryClient.invalidateQueries({
    predicate: ({ queryKey: [name] }) => name === 'backlinks' || name === 'noteChildren',
  })
  await expect.poll(() => all('.linked-from').length).toBe(isLinked ? 1 : 0)
  await expect.poll(() => all('.note-card').length).toBe(hasNotesInside ? 1 : 0)
  await frames()
}

/** Whether the line of the cursor shows, under the header and within the page. */
const cursorShows = () => {
  const at = editor().coordsAtPos(cursor().head)
  const header = box('.page > header')
  const edge = box('.page')
  return at !== null && at.top >= header.bottom && at.bottom <= edge.bottom
}
const crosses = (element: Element, y: number) => {
  const { top, bottom } = element.getBoundingClientRect()
  return top <= y && bottom >= y
}
/** The line at the top of what shows of the text. */
const lineAtTop = () => {
  const { bottom } = box('.page > header')
  return all('[data-editor] .cm-line').find((line) => line.getBoundingClientRect().top >= bottom)
    ?.textContent
}
const toEnd = async () => {
  editor().focus()
  cursorDocEnd(editor())
  await expect.poll(cursorShows).toBe(true)
  await frames()
}

beforeEach(async () => {
  await page.viewport(800, 700)
  localStorage.clear()
  text = LONG
  revision = 1
  isLinked = false
  hasNotesInside = false
  around = { screen: 'desktop' }
})

const KINDS: Kind[] = ['day', 'week', 'note']

describe.each(KINDS)('a long %s', (kind) => {
  it('stays where it is when the first link to it appears, and when the last one goes', async () => {
    await show(kind)
    await toEnd()
    const [line, header] = [lineAtTop(), box('.page > header').top]

    await whatFollowsIs({ linked: true })

    expect(cursorShows()).toBe(true)
    expect(lineAtTop()).toBe(line)

    await whatFollowsIs({ linked: false })

    expect(cursorShows()).toBe(true)
    expect(lineAtTop()).toBe(line)
    expect(box('.page > header').top).toBe(header)
  })

  it('stays where it is in the middle of the text, too', async () => {
    await show(kind)
    editor().focus()
    editor().dispatch({
      selection: { anchor: LONG.indexOf('line 60') },
      effects: EditorView.scrollIntoView(LONG.indexOf('line 60'), { y: 'center' }),
    })
    await frames(5)
    const line = lineAtTop()
    expect(line).not.toBe('line 1')

    await whatFollowsIs({ linked: true })

    expect(lineAtTop()).toBe(line)
    expect(cursorShows()).toBe(true)
  })

  it('has its header in its place, whatever follows the text', async () => {
    isLinked = true
    await show(kind)
    const { top } = box('.page > header')

    find('.linked-from').scrollIntoView({ block: 'end' })
    await frames()

    expect(box('.linked-from').bottom).toBeLessThanOrEqual(box('.page').bottom)
    expect(box('.page > header').top).toBe(top)
    // Its focus ring shows whole.
    expect(box('.linked-from button').bottom + 4).toBeLessThanOrEqual(box('.page-body').bottom)
    expect(lineAtTop()).not.toBe('line 1')
  })

  it('shows the cursor at the end as one types, and page by page', async () => {
    isLinked = true
    await show(kind)
    await toEnd()

    await userEvent.keyboard('{Enter}one{Enter}two')
    await frames()
    expect(cursorShows()).toBe(true)

    const lineNumber = () => editor().state.doc.lineAt(cursor().head).number
    const room = box('.page').bottom - box('.page > header').bottom
    for (const key of ['PageUp', 'PageUp', 'PageDown']) {
      const before = lineNumber()
      await userEvent.keyboard(`{${key}}`)
      await frames(5)
      expect(cursorShows(), key).toBe(true)
      const moved = Math.abs(lineNumber() - before) * 27
      expect(moved, key).toBeGreaterThan(room / 2)
      // No line is passed over.
      expect(moved, key).toBeLessThanOrEqual(room)
    }
  })

  it.each([
    ['the start', ['PageDown', 'PageDown', 'PageDown', 'PageUp', 'PageUp', 'PageUp']],
    ['the end', ['PageUp', 'PageUp', 'PageUp', 'PageDown', 'PageDown', 'PageDown']],
  ])('shows the cursor as ⇧ selects page by page from %s', async (from, keys) => {
    text = Array.from({ length: 200 }, (_, i) => `line ${String(i + 1)}`).join('\n')
    await show(kind)
    editor().focus()
    if (from === 'the end') cursorDocEnd(editor())
    else cursorDocStart(editor())
    await expect.poll(cursorShows).toBe(true)
    await frames()
    const start = cursor().head
    const lineNumber = () => editor().state.doc.lineAt(cursor().head).number
    const room = box('.page').bottom - box('.page > header').bottom

    for (const [i, key] of keys.entries()) {
      const press = `${String(i + 1)}: ${key}`
      const before = lineNumber()
      await userEvent.keyboard(`{Shift>}{${key}}{/Shift}`)
      await frames(5)
      expect(cursorShows(), press).toBe(true)
      expect(cursor().anchor, press).toBe(start)
      const moved = (lineNumber() - before) * 27 * (key === 'PageUp' ? -1 : 1)
      expect(moved, press).toBeGreaterThan(room / 2)
      expect(moved, press).toBeLessThanOrEqual(room)
    }
  })

  it.each([
    ['in its text', false],
    ['elsewhere', true],
  ])('stays where it is for lines from another device, the cursor %s', async (_, isElsewhere) => {
    isLinked = true
    await show(kind)
    await toEnd()
    if (isElsewhere) editor().contentDOM.blur()
    find('.linked-from').scrollIntoView({ block: 'end' })
    await frames(5)
    const line = lineAtTop()

    text = `new\n`.repeat(10) + LONG
    revision = 2
    await queryClient.invalidateQueries({ predicate: ({ queryKey: [name] }) => name === 'note' })
    await expect.poll(() => editor().state.doc.lines).toBe(LINES + 10)
    await frames(5)

    expect(lineAtTop()).toBe(line)
  })

  it('runs to the lower edge, and ends with room under its last line', async () => {
    await show(kind)
    // The page's border.
    expect(box('.page').bottom - box('.page-body').bottom).toBe(1)
    const roomUnder = (selector: string) => box('.page').bottom - box(selector).bottom
    find('.page-body').scrollTop = 1000
    await frames(5)
    expect(
      all('[data-editor] .cm-line').some((line) => crosses(line, box('.page').bottom - 5)),
    ).toBe(true)

    // As one types there, and as one scrolls there.
    await toEnd()
    expect(roomUnder('.cm-line:last-child')).toBeCloseTo(27, 0)
    await userEvent.keyboard('{Enter}one{Enter}two')
    await frames(5)
    expect(roomUnder('.cm-line:last-child')).toBeCloseTo(27, 0)

    await whatFollowsIs({ linked: true })
    await userEvent.keyboard('!')
    await frames(5)
    expect(roomUnder('.cm-line:last-child')).toBeGreaterThanOrEqual(27)
    find('.page-body').scrollTop = 100_000
    await frames()
    expect(roomUnder('.linked-from')).toBeCloseTo(27, 0)
  })

  it('shows what is scrolled into view clear of the lower edge', async () => {
    isLinked = true
    await show(kind)
    const scroller = find('.page-body')
    // The first entry just below what shows.
    scroller.scrollTop = 100_000
    await frames()
    scroller.scrollTop -= box('.page').bottom - box('.linked-from button').top
    await frames()

    // As browsers do that scroll no further than they must; Chromium centres it for the focus.
    find('.linked-from button').scrollIntoView({ block: 'nearest' })
    await frames()

    expect(box('.page').bottom - box('.linked-from button').bottom).toBeGreaterThanOrEqual(26)
  })

  it('shows the list that "/" opens on its last line', async () => {
    isLinked = true
    await show(kind)
    await toEnd()
    await userEvent.keyboard('{Enter}/')
    await expect.poll(() => all('.cm-tooltip-autocomplete').length).toBe(1)
    await frames(5)

    const list = box('.cm-tooltip-autocomplete')
    expect(list.top).toBeGreaterThanOrEqual(0)
    expect(list.bottom).toBeLessThanOrEqual(window.innerHeight)
  })

  it('draws only the lines near those that show', async () => {
    text = Array.from({ length: 10_000 }, (_, i) => `line ${String(i + 1)}`).join('\n')
    isLinked = true
    await show(kind)
    await toEnd()
    expect(all('[data-editor] .cm-line').length).toBeLessThan(200)
  })
})

describe('a long note', () => {
  it('stays where it is when the first note is made inside it, and when that goes', async () => {
    await show('note')
    await toEnd()
    const line = lineAtTop()

    await whatFollowsIs({ inside: true })

    expect(cursorShows()).toBe(true)
    expect(lineAtTop()).toBe(line)

    await whatFollowsIs({ inside: false })

    expect(cursorShows()).toBe(true)
    expect(lineAtTop()).toBe(line)
  })
})

describe('the list that "[[" opens', () => {
  it('is hidden while its line is under the header, and beside the line again after', async () => {
    isLinked = true
    await show('day')
    editor().focus()
    editor().dispatch({ selection: { anchor: LONG.indexOf('\nline 61') } })
    editor().dispatch({
      effects: EditorView.scrollIntoView(cursor().head, { y: 'start', yMargin: 40 }),
    })
    await frames(5)
    await userEvent.keyboard(' [[[[to')
    await expect.poll(() => all('.link-list').length).toBe(1)
    const line = () => all('.cm-line').find((each) => each.textContent.includes('[['))
    const gap = () => box('.link-list').top - (line()?.getBoundingClientRect().bottom ?? Number.NaN)
    const before = gap()
    const scrollBy = async (y: number) => {
      let element = find('[data-editor]').parentElement
      while (element !== null && element.scrollTop === 0) element = element.parentElement
      if (element !== null) element.scrollTop += y
      await frames()
    }

    await scrollBy(30)
    expect(find('.link-list').style.visibility).toBe('')
    expect(Math.abs(gap() - before)).toBeLessThan(2)

    await scrollBy(50)
    expect(find('.link-list').style.visibility).toBe('hidden')

    await scrollBy(-50)
    expect(find('.link-list').style.visibility).toBe('')
  })
})

/** A mouse over the page, as the browser sends it. */
async function press(x: number, y: number, to?: { x: number; y: number }) {
  const at = (from: { x: number; y: number }) => {
    const frame = box('[data-frame]')
    return { x: from.x - frame.left, y: from.y - frame.top }
  }
  const frame = find('[data-frame]')
  if (to === undefined) await userEvent.click(frame, { position: at({ x, y }) })
  else {
    await userEvent.dragAndDrop(frame, frame, {
      sourcePosition: at({ x, y }),
      targetPosition: at(to),
      steps: 5,
    })
  }
  await frames()
}

describe.each(KINDS)('a press in the empty space of a short %s', (kind) => {
  const END = 'one\ntwo'.length
  beforeEach(() => {
    text = 'one\ntwo'
    isLinked = true
    hasNotesInside = kind === 'note'
  })
  const belowAll = () => (box('.linked-from').bottom + box('.page').bottom) / 2
  const writes = async () => {
    expect(editor().hasFocus).toBe(true)
    expect(cursor()).toMatchObject({ anchor: END, head: END })
    await userEvent.keyboard('!')
    expect(editor().state.doc.toString()).toBe('one\ntwo!')
  }

  it('puts the cursor at the end of the text, under what follows it', async () => {
    await show(kind)
    await press(box('.linked-from').left + 100, belowAll())
    await writes()
  })

  it('does so between the text and what follows it', async () => {
    await show(kind)
    const { bottom, left } = box('[data-editor]')
    await press(left + 100, bottom + 12)
    await writes()
  })

  it('does so where nothing follows the text', async () => {
    isLinked = false
    hasNotesInside = false
    await show(kind)
    await press(box('.page').left + 100, box('.page').bottom - 60)
    await writes()
  })

  it('leaves alone what was selected by dragging to there', async () => {
    await show(kind)
    const line = box('.cm-line')
    await press(line.left + 1, line.top + 10, {
      x: line.left + 100,
      y: belowAll(),
    })
    expect(cursor()).toMatchObject({ from: 0, to: END })
    expect(cursor().empty).toBe(false)
  })

  it('selects from the end when dragging from there', async () => {
    await show(kind)
    const line = box('.cm-line')
    await press(line.left + 100, belowAll(), {
      x: line.left + 1,
      y: line.top + 10,
    })
    expect(cursor()).toMatchObject({ anchor: END, head: 0 })
  })

  it('does nothing beside the text, on what follows it, or with another button', async () => {
    await show(kind)
    const line = box('.cm-line')
    await press(box('.page').left + 8, line.top + 10)
    expect(editor().hasFocus).toBe(false)

    await userEvent.click(find('.linked-from h3'))
    expect(editor().hasFocus).toBe(false)

    const ended = new AbortController()
    const taken: boolean[] = []
    window.addEventListener(
      'mousedown',
      ({ target, defaultPrevented }) => {
        if (target === find('.page-body')) taken.push(defaultPrevented)
      },
      { signal: ended.signal },
    )
    await userEvent.click(find('.page-body'), {
      button: 'middle',
      position: { x: 100, y: belowAll() - box('.page-body').top },
    })
    expect(editor().hasFocus).toBe(false)
    ended.abort()
    // The browser scrolls with it.
    expect(taken).toEqual([false])
  })

  it('does nothing on the scrollbar', async () => {
    await show(kind)
    // Scrollbars are hidden in these tests: a border, which is no part of the inside either.
    find('.page-body').style.borderRight = '16px solid transparent'
    const { right } = box('.page-body')
    await press(right - 6, belowAll())
    expect(editor().hasFocus).toBe(false)
    await press(right - 24, belowAll())
    expect(editor().hasFocus).toBe(true)
  })
})

describe('the lower edge of a page', () => {
  it.each<[string, typeof around, number, Kind, number]>([
    [
      'a day in a drawer',
      { outer: 'drawer-frame', inner: 'drawer-pages', screen: 'desktop' },
      800,
      'day',
      20,
    ],
    ['a note in a narrow window', { outer: 'planner', screen: 'desktop' }, 400, 'note', 20],
    ['a day on a phone', { outer: 'planner', screen: 'phone' }, 393, 'day', 20],
    ['a note on a phone', { outer: 'planner', screen: 'phone' }, 393, 'note', 22],
  ])(
    'is where the text of %s goes, with its room at the end',
    async (_, where, width, kind, room) => {
      around = where
      await page.viewport(width, 700)
      await show(kind)
      const edge =
        box('.page').bottom - Number.parseFloat(getComputedStyle(find('.page')).borderBottomWidth)
      expect(box('.page-body').bottom).toBeCloseTo(edge, 0)

      await toEnd()
      await userEvent.keyboard('{Enter}more')
      await frames(5)

      expect(edge - box('.cm-line:last-child').bottom).toBeCloseTo(room, 0)
    },
  )
})
