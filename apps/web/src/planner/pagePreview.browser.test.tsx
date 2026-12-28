import type { PanelView } from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { NotePage } from './NotePage.tsx'
import { PagePreview } from './PagePreview.tsx'
import { PageFocus, PageFocusContext } from './pageFocus.ts'
import { PlannerContext } from './PlannerContext.tsx'
import '../styles.css'

const note = {
  kind: 'day',
  key: '2026-12-23',
  content: '- [ ] Wrap the presents\n'.repeat(60),
  revision: 1,
  templateId: null,
  templateRevision: null,
  title: null,
  parentKey: null,
  updatedAt: '2026-12-22T10:00:00.000Z',
}
const api = new Api((input) => {
  const url = input
  if (url.includes('/templates/')) return Promise.resolve(Response.json({ template: null }))
  if (url.includes('?')) return Promise.resolve(Response.json({ notes: [] }))
  const kind = url.includes('/week/') ? 'week' : 'day'
  return Promise.resolve(Response.json({ note: { ...note, kind } }))
})

async function inPlanner(children: ReactNode) {
  // Loaded before anything is measured.
  await document.fonts.load('600 28px "Source Serif 4 Variable"')
  await document.fonts.load('14px "Inter Variable"')
  await render(
    <AppProviders
      api={api}
      now={() => new Date('2026-12-22T10:00:00')}
      locale="en-US"
      screen="desktop"
    >
      <MemoryRouter>
        <PageFocusContext value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}>
          <PlannerContext value={{ weekRule: { firstDay: 1, minimalDays: 4 } }}>
            {children}
          </PlannerContext>
        </PageFocusContext>
      </MemoryRouter>
    </AppProviders>,
  )
}

const frame = (width: number) => ({ display: 'flex', width, height: 300 })

/** A preview between two buttons, in a frame too small for all of it. */
async function show(view: PanelView) {
  await inPlanner(
    <>
      <button type="button">before</button>
      <div style={frame(340)}>
        <PagePreview view={view} label="Day after" />
      </div>
      <button type="button">after</button>
    </>,
  )
}

const find = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element
}

/** The box of an element's text, which may be narrower than the element, or stick out of it. */
function textBox(selector: string) {
  const range = document.createRange()
  range.selectNodeContents(find(selector))
  return range.getBoundingClientRect()
}

const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5

/** Whether the label's words are all inside the frame. */
function labelInFrame() {
  const label = textBox('.page-preview-label')
  const around = find('[data-frame]').getBoundingClientRect()
  return (
    label.left >= around.left &&
    label.right <= around.right &&
    label.top >= around.top &&
    label.bottom <= around.bottom
  )
}

describe('a page in the layout editor, in a real browser', () => {
  it.each<[string, PanelView, string]>([
    ['a page', { type: 'note', kind: 'day', key: '2026-12-23', selected: false }, '.cm-checkbox'],
    ['the calendar', { type: 'calendar', focus: '2026-12-22' }, 'td button'],
  ])('lets the keyboard and the pointer pass over %s', async (_, view, inside) => {
    await show(view)
    await expect.poll(() => document.querySelector(inside)).not.toBeNull()
    const [before, after] = [...document.querySelectorAll<HTMLElement>('body button')].filter(
      (button) => button.closest('.page-preview') === null,
    )

    before?.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(after)

    const box = document.querySelector(inside)?.getBoundingClientRect()
    const hit = document.elementFromPoint((box?.x ?? 0) + 2, (box?.y ?? 0) + 2)
    expect(hit?.closest(inside)).toBeNull()
  })
})

describe('a preview of a long page', () => {
  it('shows its text down to the lower edge', async () => {
    await show({ type: 'note', kind: 'day', key: '2026-12-23', selected: false })
    await expect.poll(() => document.querySelectorAll('.cm-line').length).toBeGreaterThan(10)

    const { bottom } = find('.page').getBoundingClientRect()
    const shows = [...document.querySelectorAll('.cm-line')].filter((line) => {
      const { top, bottom: end } = line.getBoundingClientRect()
      return top < bottom - 2 && end >= bottom - 2
    })
    expect(shows).toHaveLength(1)
    // Nothing between the page and the line cuts it off.
    for (let at = shows[0]?.parentElement; at && !at.matches('.page'); at = at.parentElement) {
      const { overflowY } = getComputedStyle(at)
      if (overflowY !== 'visible') {
        expect(at.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(bottom - 2)
      }
    }
  })
})

describe('a preview in a narrow frame', () => {
  const day: PanelView = { type: 'note', kind: 'day', key: '2026-12-23', selected: true }
  const week: PanelView = { type: 'note', kind: 'week', key: '2026-12-21', selected: true }
  const pages: [string, PanelView, string][] = [
    ['Wednesday', day, 'Selected day'],
    ['Week 52', week, 'Selected week'],
  ]
  const cases = [160, 190, 260, 340].flatMap((width) =>
    pages.map(([title, view, label]) => ({ width, title, view, label })),
  )

  it.each(cases)(
    'keeps "$title" on one line, clear of the label, at $width px',
    async ({ width, view, label }) => {
      await inPlanner(
        <div data-frame="" style={frame(width)}>
          <PagePreview view={view} label={label} />
        </div>,
      )

      const title = find('.page-preview h2')
      const lineHeight = parseFloat(getComputedStyle(title).lineHeight)
      expect(Math.round(title.getBoundingClientRect().height / lineHeight)).toBe(1)
      expect(overlap(textBox('.page-preview h2'), textBox('.page-preview-label'))).toBe(false)
      expect(labelInFrame()).toBe(true)
    },
  )

  it.each(cases)(
    'starts the text of "$title" where the planner does, at $width px',
    async ({ width, view, label }) => {
      if (view.type !== 'note') throw new Error('a note')
      await inPlanner(
        <>
          {/* A preview has no date, as on the editor's screens: the rows a narrow planner page
              gives it are not counted. */}
          <style>{'.page-subtitle { display: none }'}</style>
          <div data-planner="" style={frame(width)}>
            <NotePage panelId="page" view={view} />
          </div>
          <div data-frame="" style={frame(width)}>
            <PagePreview view={view} label={label} />
          </div>
        </>,
      )
      await expect.poll(() => document.querySelectorAll('.cm-line').length).toBeGreaterThan(1)
      await expect.poll(() => document.querySelector('[data-planner] .cm-line')).not.toBeNull()
      await expect.poll(() => document.querySelector('[data-frame] .cm-line')).not.toBeNull()

      const start = (within: string) =>
        find(`${within} .cm-line`).getBoundingClientRect().top -
        find(`${within} .page`).getBoundingClientRect().top
      expect(Math.abs(start('[data-frame]') - start('[data-planner]'))).toBeLessThan(1)
    },
  )

  it.each([100, 160, 190, 260, 340])(
    "keeps the calendar's label off the month's name at %i px",
    async (width) => {
      await inPlanner(
        <div data-frame="" style={frame(width)}>
          <PagePreview view={{ type: 'calendar', focus: '2026-12-22' }} label="Calendar" />
        </div>,
      )

      expect(overlap(textBox('.month-header span'), textBox('.page-preview-label'))).toBe(false)
      expect(labelInFrame()).toBe(true)
    },
  )

  it('wraps a label rather than cutting it off at 100 px', async () => {
    await inPlanner(
      <div data-frame="" style={frame(100)}>
        <PagePreview view={week} label="Selected week" />
      </div>,
    )

    expect(labelInFrame()).toBe(true)
    expect(overlap(textBox('.page-preview h2'), textBox('.page-preview-label'))).toBe(false)
  })
})
