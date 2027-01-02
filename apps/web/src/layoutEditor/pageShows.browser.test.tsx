import { ROOT_NOTE, type PanelContent } from '@agendina/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import type { CSSProperties } from 'react'
import { PageShows } from './PageShows.tsx'
import '../styles.css'

const DAY: PanelContent = { kind: 'day', offset: 0 }

/** The button somewhere in the window, in a page that a finger drags, as in the layout editor. */
async function open(place: CSSProperties, current = DAY) {
  const onChoose = vi.fn<(content: PanelContent) => void>()
  await render(
    <div className="editor-page" style={{ position: 'fixed', width: 150, ...place }}>
      <PageShows
        current={current}
        toPin={ROOT_NOTE}
        unavailable={new Set(['week:0'])}
        onChoose={onChoose}
      />
    </div>,
  )
  await userEvent.click(page.getByRole('button', { name: /^Page shows/ }))
  return onChoose
}
const list = () => page.getByRole('listbox').element()
const boxOf = (element: Element) => element.getBoundingClientRect()
const active = () => document.querySelector('[data-active]') as HTMLElement

function expectInWindow() {
  const { left, top, right, bottom } = boxOf(list())
  expect(left).toBeGreaterThanOrEqual(8)
  expect(top).toBeGreaterThanOrEqual(8)
  expect(right).toBeLessThanOrEqual(window.innerWidth - 8)
  expect(bottom).toBeLessThanOrEqual(window.innerHeight - 8)
}

/** Whether the whole choice can be seen inside the list. */
function expectActiveInView() {
  const around = boxOf(list())
  expect(boxOf(active()).top).toBeGreaterThanOrEqual(around.top)
  expect(boxOf(active()).bottom).toBeLessThanOrEqual(around.bottom)
}

describe('the list of what a page shows, in a real browser', () => {
  beforeEach(async () => {
    await page.viewport(900, 800)
  })

  it('is under its button, whole, where there is room', async () => {
    await open({ left: 100, top: 40 })

    const button = boxOf(page.getByRole('button').element())
    expect(boxOf(list()).left).toBeCloseTo(button.left, 0)
    expect(boxOf(list()).top).toBeCloseTo(button.bottom + 6, 0)
    expect(list().scrollHeight).toBe(list().clientHeight)
    expectInWindow()
  })

  it.each<[string, CSSProperties]>([
    ['the right edge', { right: 0, top: 40 }],
    ['the bottom', { left: 100, bottom: 0 }],
    ['a corner', { right: 0, bottom: 0 }],
  ])('stays inside the window at %s', async (_, place) => {
    await open(place)

    expectInWindow()
  })

  it('scrolls to the choice the keys are on where it does not fit', async () => {
    await page.viewport(900, 420)
    await open({ left: 100, top: 40 })
    expectInWindow()
    expect(list().scrollHeight).toBeGreaterThan(list().clientHeight)

    await userEvent.keyboard('{End}')
    expect(active().textContent).toContain('Pinned note')
    expectActiveInView()

    await userEvent.keyboard('{Home}')
    expect(active().textContent).toBe('Selected day')
    expectActiveInView()
  })

  it('opens with the choice on show in view', async () => {
    await page.viewport(900, 420)
    await open({ left: 100, top: 40 }, { kind: 'notesBrowser' })

    expectActiveInView()
  })

  it('follows the window when it changes size', async () => {
    await open({ left: 100, top: 40 })

    await page.viewport(360, 420)

    await expect.poll(() => boxOf(list()).right).toBeLessThanOrEqual(352)
    expectInWindow()
  })

  it('goes to the choice the pointer moves to, not to one that comes under it', async () => {
    await open({ left: 100, top: 40 })
    await userEvent.hover(page.getByRole('option', { name: 'Calendar' }))
    expect(active().textContent).toBe('Calendar')

    // Not available.
    await userEvent.hover(page.getByRole('option', { name: 'Selected week' }), { force: true })
    expect(active().textContent).toBe('Calendar')

    await page.viewport(900, 300)
    await userEvent.keyboard('{End}{Home}{End}')
    expect(active().textContent).toContain('Pinned note')
  })

  it('is closed by its button, and opened by it again', async () => {
    await open({ left: 100, top: 40 })
    const button = page.getByRole('button', { name: /^Page shows/ })

    await userEvent.click(button)
    expect(page.getByRole('listbox').query()).toBeNull()
    expect(document.activeElement).toBe(button.element())

    await userEvent.click(button)
    expect(document.activeElement).toBe(list())
  })

  it('chooses with a click, but not what is not available', async () => {
    const onChoose = await open({ left: 100, top: 40 })

    await userEvent.click(page.getByRole('option', { name: 'Selected week' }), { force: true })
    expect(onChoose).not.toHaveBeenCalled()

    await userEvent.click(page.getByRole('option', { name: 'Notes browser' }))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({ kind: 'notesBrowser' })
    expect(page.getByRole('listbox').query()).toBeNull()
  })
})
