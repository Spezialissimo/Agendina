import { ROOT_NOTE, type PanelView } from '@agendina/core'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Api, type FetchFn } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { startTestServer, type TestServer } from '../test/server.ts'
import { PagePreview } from './PagePreview.tsx'
import { PageFocus, PageFocusContext } from './pageFocus.ts'
import { PlannerContext } from './PlannerContext.tsx'
import { writeTextSize } from './textSize.ts'

let server: TestServer

beforeEach(async () => {
  server = await startTestServer()
  await server.signup()
})

afterEach(async () => {
  localStorage.clear()
  await server.close()
})

const RULE = { firstDay: 1, minimalDays: 4 } as const

const day = (key: string): PanelView => ({ type: 'note', kind: 'day', key, selected: true })
const week = (key: string): PanelView => ({ type: 'note', kind: 'week', key, selected: true })

/** The methods of the requests made. */
const methods: string[] = []

function show(view: PanelView, label: string) {
  methods.length = 0
  const fetch: FetchFn = (input, init) => {
    methods.push(init?.method ?? 'GET')
    return server.fetch(input, init)
  }
  return render(
    <AppProviders api={new Api(fetch)} now={() => new Date('2026-12-22T10:00:00')} locale="en-US">
      <MemoryRouter>
        <PageFocusContext value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}>
          <PlannerContext value={{ weekRule: RULE }}>
            <PagePreview view={view} label={label} />
          </PlannerContext>
        </PageFocusContext>
      </MemoryRouter>
    </AppProviders>,
  )
}

const lines = (container: HTMLElement) =>
  [...container.querySelectorAll('.cm-line')].map((line) => line.textContent)

async function write(path: string, content: string) {
  await new Api(server.fetch).saveNote(
    path.startsWith('week') ? 'week' : 'day',
    path.slice(path.indexOf('/') + 1),
    content,
    0,
  )
}

describe('a page in the layout editor', () => {
  it('shows what is written in the page, its title and the label', async () => {
    await write('day/2026-12-23', '## Presents\nWrap them')

    const { container } = show(day('2026-12-23'), 'Day after')

    await expect.poll(() => lines(container)).toEqual(['Presents', 'Wrap them'])
    expect(container.querySelector('h2')?.textContent).toBe('Wednesday')
    expect(screen.getByText('Day after')).toBeDefined()
  })

  it('hides the page from screen readers, leaving its label', async () => {
    await write('day/2026-12-23', '## Presents')

    const { container } = show(day('2026-12-23'), 'Day after')

    await expect.poll(() => lines(container)).toEqual(['Presents'])
    for (const selector of ['h2', '.markdown-view']) {
      const hidden = container.querySelector(selector)
      expect(hidden?.closest('[aria-hidden="true"]')).not.toBeNull()
      expect(hidden?.closest('[inert]')).not.toBeNull()
    }
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByText('Day after').closest('[aria-hidden], [inert]')).toBeNull()
  })

  it('shows the template for a page nobody wrote, and writes nothing', async () => {
    await new Api(server.fetch).saveTemplate('day', '## Journal', 0)

    const { container, unmount } = show(day('2026-12-24'), 'Day after')

    await expect.poll(() => lines(container)).toEqual(['Journal'])
    unmount()
    expect(await new Api(server.fetch).getNote('day', '2026-12-24')).toBeNull()
    expect(new Set(methods)).toEqual(new Set(['GET']))
  })

  it("shows the week's page written when weeks started on another day", async () => {
    await write('week/2026-12-22', 'Old start')

    const { container } = show(week('2026-12-21'), 'Selected week')

    await expect.poll(() => lines(container)).toEqual(['Old start'])
    expect(container.querySelector('h2')?.textContent).toBe('Week 52')
  })

  it('shows only its label and title while loading', () => {
    const { container } = show(day('2026-12-23'), 'Day after')

    expect(screen.getByText('Day after')).toBeDefined()
    expect(container.querySelector('.markdown-view')).toBeNull()
    expect(container.textContent).not.toContain('could not be loaded')
  })

  it('says quietly that a page cannot be loaded', async () => {
    server.setOffline(true)

    const { container } = show(day('2026-12-23'), 'Day after')

    expect(await screen.findByText('This page could not be loaded.')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelector('.markdown-view')).toBeNull()
  })

  it('shows the title of the notes browser, with its label', () => {
    const { container } = show({ type: 'notesBrowser' }, 'Notes browser')

    expect(container.querySelector('h2')?.textContent).toBe('Notes')
    expect(screen.getByText('Notes browser')).toBeDefined()
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('shows the top note and the notes in it for the notes browser, with nothing to reach', async () => {
    const api = new Api(server.fetch)
    await api.saveNote('note', ROOT_NOTE, 'Everything without a date.', 0)
    const key = '3f2a0000-0000-4000-8000-000000000001'
    await api.createNote({ key, title: 'Apps', parentKey: ROOT_NOTE })

    const { container } = show({ type: 'notesBrowser' }, 'Notes browser')

    await expect.poll(() => lines(container)).toEqual(['Everything without a date.'])
    await expect.poll(() => container.querySelector('.note-card strong')?.textContent).toBe('Apps')
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(container.querySelector('.note-card')?.closest('[inert]')).not.toBeNull()
  })

  it('shows the notes browser in the text size chosen for notes', () => {
    writeTextSize('note', 'large')

    const { container } = show({ type: 'notesBrowser' }, 'Notes browser')

    expect(container.querySelector('.page')).toHaveAttribute('data-text-size', 'large')
  })

  it('shows the month for the calendar, with nothing in it to reach', () => {
    const { container } = show({ type: 'calendar', focus: '2026-12-22' }, 'Calendar')

    expect(container.textContent).toContain('December 2026')
    expect(screen.getByText('Calendar')).toBeDefined()
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.length).toBeGreaterThan(28)
    for (const button of buttons) expect(button.closest('[inert]')).not.toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
  })
})
