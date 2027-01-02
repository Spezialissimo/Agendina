import { ROOT_NOTE } from '@agendina/core'
import type { NoteTreeResponse } from '@agendina/contract'
import type { CSSProperties } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { ChoosePinned } from './ChoosePinned.tsx'
import '../styles.css'

const key = (n: number) => `3f2a0000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** 20 notes in "Notes", the first of which holds 200 more. */
const NOTES: NoteTreeResponse['notes'] = Array.from({ length: 220 }, (_, i) => ({
  key: key(i),
  title: `Note ${String(i)}`,
  parentKey: i < 20 ? ROOT_NOTE : key(0),
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
  revision: 1,
}))

/** The button somewhere in the window, with its tree open; `pinned` is the note it says. */
async function open(place: CSSProperties, pinned = ROOT_NOTE, notes = NOTES) {
  const onChoose = vi.fn<(key: string) => void>()
  const api = new Api((input) =>
    Promise.resolve(
      input.endsWith('/tree')
        ? Response.json({ notes })
        : Response.json({ error: 'not_found' }, { status: 404 }),
    ),
  )
  await render(
    <AppProviders api={api}>
      <div style={{ position: 'fixed', width: 150, ...place }}>
        <ChoosePinned noteKey={pinned} isPinnedElsewhere={() => false} onChoose={onChoose} />
      </div>
    </AppProviders>,
  )
  await userEvent.click(page.getByRole('button', { name: /^Choose a note$|another$/ }))
  await expect.poll(() => page.getByRole('tree').query()).not.toBeNull()
  return onChoose
}
const boxOf = (element: Element) => element.getBoundingClientRect()
const button = () => page.getByRole('button', { name: /^Choose a note$|another$/ }).element()
const dialog = () => page.getByRole('dialog').element()
const scroller = () => document.querySelector('.tree-picker') as HTMLElement

function expectInWindow() {
  const { left, top, right, bottom } = boxOf(dialog())
  expect(left).toBeGreaterThanOrEqual(8)
  expect(top).toBeGreaterThanOrEqual(8)
  expect(right).toBeLessThanOrEqual(window.innerWidth - 8)
  expect(bottom).toBeLessThanOrEqual(window.innerHeight - 8)
}

function expectFocusInView() {
  const row = document.activeElement
  expect(row?.getAttribute('role')).toBe('treeitem')
  const [inner, outer] = [boxOf(row as Element), boxOf(scroller())]
  expect(inner.top).toBeGreaterThanOrEqual(outer.top - 1)
  expect(inner.bottom).toBeLessThanOrEqual(outer.bottom + 1)
}

describe('the tree to choose a pinned note from, in a real browser', () => {
  beforeEach(async () => {
    await page.viewport(900, 800)
  })

  it('is under its button, as high as its notes', async () => {
    await open({ left: 100, top: 40 }, ROOT_NOTE, NOTES.slice(0, 5))

    expect(boxOf(dialog()).left).toBeCloseTo(boxOf(button()).left, 0)
    expect(boxOf(dialog()).top).toBeCloseTo(boxOf(button()).bottom + 6, 0)
    expect(boxOf(dialog()).width).toBe(330)
    expect(scroller().scrollHeight).toBe(scroller().clientHeight)
    expectInWindow()
  })

  it.each<[string, CSSProperties]>([
    ['the right edge', { right: 0, top: 40 }],
    ['the bottom', { left: 100, bottom: 0 }],
    ['a corner', { right: 0, bottom: 0 }],
  ])('stays inside the window at %s, and off its button', async (_, place) => {
    await open(place, ROOT_NOTE, NOTES.slice(0, 5))

    expectInWindow()
    const [tree, own] = [boxOf(dialog()), boxOf(button())]
    expect(tree.bottom <= own.top || tree.top >= own.bottom).toBe(true)
  })

  it('scrolls where there are more notes than fit, from the pinned one', async () => {
    await open({ left: 100, top: 40 }, key(219))
    expectInWindow()
    expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight)
    expect(document.activeElement?.textContent).toContain('Note 219')
    expectFocusInView()

    await userEvent.keyboard('{Home}')
    expectFocusInView()
    await userEvent.keyboard('{End}')
    expect(document.activeElement?.textContent).toContain('Note 19')
    expectFocusInView()
  })

  it('stays where it is as a part opens that does not fit', async () => {
    await open({ left: 100, top: 40 })
    const { top } = boxOf(dialog())

    await userEvent.click(page.getByRole('button', { name: 'Open Note 0' }))

    expect(boxOf(dialog()).top).toBe(top)
    expectInWindow()
    expectFocusInView()
  })

  it('is closed by its button, and opened by it again', async () => {
    await open({ left: 100, top: 40 })

    await userEvent.click(button())
    expect(page.getByRole('dialog').query()).toBeNull()
    expect(document.activeElement).toBe(button())

    await userEvent.click(button())
    expectFocusInView()
  })

  it('follows the window when it changes size', async () => {
    await open({ left: 400, top: 40 })

    await page.viewport(500, 400)

    await expect.poll(() => boxOf(dialog()).right).toBeLessThanOrEqual(492)
    expectInWindow()
  })
})
