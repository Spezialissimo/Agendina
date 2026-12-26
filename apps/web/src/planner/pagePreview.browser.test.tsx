import type { PanelView } from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { MemoryRouter } from 'react-router'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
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
  updatedAt: '2026-12-22T10:00:00.000Z',
}
const api = new Api(() => Promise.resolve(Response.json({ note })))

/** A preview between two buttons, in a frame too small for all of it. */
async function show(view: PanelView) {
  await render(
    <AppProviders api={api} now={() => new Date('2026-12-22T10:00:00')} locale="en-US">
      <MemoryRouter>
        <PageFocusContext value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}>
          <PlannerContext value={{ weekRule: { firstDay: 1, minimalDays: 4 } }}>
            <button type="button">before</button>
            <div style={{ display: 'flex', width: 340, height: 300 }}>
              <PagePreview view={view} label="Day after" />
            </div>
            <button type="button">after</button>
          </PlannerContext>
        </PageFocusContext>
      </MemoryRouter>
    </AppProviders>,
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
