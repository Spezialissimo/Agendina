import { ISO_WEEK, buildNoteTree, type Screen, type TreeNote } from '@agendina/core'
import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import type { Linking } from './linkMenu.ts'
import { PageEditor } from './PageEditor.tsx'
import '../styles.css'

const HOME = '3f2a0000-0000-4000-8000-000000000001'
const note = (key: string, title: string): TreeNote => ({
  ...{ key, title, parentKey: 'root', createdAt: key },
})
const TREE = buildNoteTree([note(HOME, 'Home')])
const MANY = buildNoteTree(
  Array.from({ length: 5000 }, (_, i) => note(`n${String(i)}`, `A thing to do ${String(i)}`)),
)
const LINKING: Linking = {
  ...{ today: '2026-12-26', weekRule: ISO_WEEK, locale: 'en-US', parentKey: 'root' },
  make: ({ title }) => `[${title}](/note/${HOME})`,
  linked: () => undefined,
  whenNotMade: () => () => undefined,
}

function Harness({
  initial = '',
  tree = TREE,
  screen = 'desktop',
}: {
  initial?: string
  tree?: typeof TREE
  screen?: Screen
}) {
  const [value, setValue] = useState(initial)
  return (
    <AppProviders
      api={new Api(() => Promise.reject(new Error('Not asked for')))}
      now={() => new Date('2026-12-26T10:00:00')}
      locale="en-US"
      platform="mac"
      screen={screen}
      currentPath={() => '/'}
      currentState={() => null}
      onNavigation={() => () => undefined}
    >
      <section
        className="page"
        data-panel="day"
        data-text-size="medium"
        style={{ height: 500, overflow: 'auto', display: 'block' }}
      >
        <PageEditor
          label="Today"
          value={value}
          onChange={setValue}
          noteTree={tree}
          linking={LINKING}
        />
      </section>
      <output data-testid="value">{value}</output>
    </AppProviders>
  )
}

const text = () => page.getByRole('textbox', { name: 'Today' })
const written = () => page.getByTestId('value').element().textContent
const list = () => document.querySelector<HTMLElement>('.link-list')
const slashOptions = () =>
  [...document.querySelectorAll('.cm-tooltip-autocomplete .cm-completionLabel')].map(
    (option) => option.textContent,
  )
const box = (element: Element | null | undefined) => {
  if (element == null) throw new Error('not on screen')
  return element.getBoundingClientRect()
}
/** "[" is a special character for `keyboard`, written twice. */
const BRACKETS = '[[[['

describe('the list of links in a real browser', () => {
  beforeEach(async () => {
    await page.viewport(900, 700)
  })

  it('opens under the line as one types, and Enter writes the link', async () => {
    await render(<Harness initial={'one\n\ntwo'} />)
    await userEvent.click(text())
    await userEvent.keyboard(`{Control>}{End}{/Control}${BRACKETS}ho`)

    await expect.poll(() => page.getByRole('option', { name: /^Home/ }).query()).not.toBeNull()
    const line = box(document.querySelector('.cm-activeLine, .cm-line:last-child'))
    expect(box(list()).top).toBeGreaterThanOrEqual(line.bottom - 4)
    expect(box(list()).top).toBeLessThan(line.bottom + 16)
    expect(box(list()).left).toBeCloseTo(box(document.querySelector('.cm-content')).left, 0)
    expect(box(list()).width).toBe(440)

    await userEvent.keyboard('{Enter} and on')
    await expect.poll(written).toMatch(new RegExp(`\\[Home\\]\\(/note/${HOME}\\) and on`))
    expect(list()).toBeNull()
  })

  it.each(['create', 'page', 'create-page'])('opens from the "/" menu with /%s', async (typed) => {
    await render(<Harness />)
    await userEvent.click(text())
    await userEvent.keyboard(`/${typed}`)
    await expect.poll(slashOptions).toEqual(['Create page'])
    // CodeMirror ignores Enter for 75 ms after the menu changes.
    await new Promise((resolve) => setTimeout(resolve, 100))
    await userEvent.keyboard('{Enter}')

    await expect.poll(written).toBe('[[')
    await expect.poll(() => page.getByRole('option', { name: /^Home/ }).query()).not.toBeNull()
    expect(slashOptions()).toEqual([])

    await userEvent.keyboard('Groceries')
    await expect
      .poll(() =>
        [...(list()?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.textContent),
      )
      .toEqual(['Create “Groceries”in Notes', 'Create “Groceries”…Choose where'])
    await userEvent.keyboard('{Enter}')
    await expect.poll(written).toBe(`[Groceries](/note/${HOME})`)
  })

  it('is not in the "/" menu where a link would not be one', async () => {
    await render(<Harness initial={'```\n\n```'} />)
    await userEvent.click(document.querySelectorAll('.cm-line')[1] as HTMLElement)
    await userEvent.keyboard('/')
    await expect.poll(slashOptions).toContain('To-do')
    expect(slashOptions()).not.toContain('Create page')
  })

  it('goes over the line where there is no room under it, and with it as the page scrolls', async () => {
    await page.viewport(900, 520)
    const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n')
    await render(<Harness initial={lines} />)
    await userEvent.click(page.getByText('line 14', { exact: true }))
    await userEvent.keyboard(`{End} ${BRACKETS}we`)
    await expect.poll(list).not.toBeNull()
    const cursorLine = () =>
      [...document.querySelectorAll('.cm-line')].find((line) => line.textContent.includes('[['))
    expect(box(list()).bottom).toBeLessThanOrEqual(box(cursorLine()).top + 4)

    const scroller = document.querySelector('section') as HTMLElement
    const before = box(list()).bottom - box(cursorLine()).top
    scroller.scrollTop += 60
    await expect
      .poll(() => Math.abs(box(list()).bottom - box(cursorLine()).top - before))
      .toBeLessThan(2)
    scroller.scrollTop = scroller.scrollHeight
    await expect.poll(() => list()?.style.visibility).toBe('hidden')
  })

  it('stays above the on-screen keyboard, which covers the window but leaves its height', async () => {
    await page.viewport(393, 852)
    const real = window.visualViewport
    const keyboard = Object.assign(new EventTarget(), {
      ...{ offsetLeft: 0, offsetTop: 0, scale: 1, width: 393, height: 852 },
    })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: keyboard })
    try {
      const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n')
      await render(<Harness initial={lines} screen="phone" />)
      await userEvent.click(page.getByText('line 14', { exact: true }))
      await userEvent.keyboard(`{End} ${BRACKETS}we`)
      await expect.poll(list).not.toBeNull()
      const whole = box(list()).height

      // Its top edge comes right under the line.
      const line = [...document.querySelectorAll('.cm-line')].find((each) =>
        each.textContent.includes('[['),
      )
      keyboard.height = Math.round(box(line).bottom) + 20
      keyboard.dispatchEvent(new Event('resize'))

      expect(box(list()).bottom).toBeLessThanOrEqual(box(line).top + 4)
      expect(box(list()).top).toBeGreaterThanOrEqual(0)
      expect(box(list()).height).toBe(whole)
    } finally {
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: real })
    }
  })

  it('takes no keys while an input method is composing', async () => {
    await render(<Harness />)
    await userEvent.click(text())
    await userEvent.keyboard(`${BRACKETS}we`)
    await expect.poll(list).not.toBeNull()
    const selected = () => list()?.querySelector('[aria-selected="true"]')?.textContent
    const first = selected()
    const content = text().element()
    content.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const down = () =>
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })

    content.dispatchEvent(down())
    expect(selected()).toBe(first)

    content.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    content.dispatchEvent(down())
    await expect.poll(selected).not.toBe(first)
  })

  it('stays quick with 5000 notes', async () => {
    await render(<Harness tree={MANY} />)
    await userEvent.click(text())
    await userEvent.keyboard(BRACKETS)
    await expect.poll(list).not.toBeNull()
    const typing = async (letters: string) => {
      const start = performance.now()
      // The browser's own typing, without the time that a test takes to ask for it.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      for (const letter of letters) document.execCommand('insertText', false, letter)
      await new Promise(requestAnimationFrame)
      return performance.now() - start
    }
    // Far more than it takes, for a busy machine: a request or a list of all rows takes longer.
    expect(await typing('thing to do')).toBeLessThan(11 * 50)
    await expect.poll(() => list()?.querySelectorAll('[role="option"]').length).toBe(10)
  })

  it('cuts long names in the list, and keeps it within a narrow window', async () => {
    await page.viewport(393, 700)
    const long = 'A very long name that does not fit in the list at all, not even on a wide screen'
    await render(<Harness tree={buildNoteTree([note(HOME, long)])} screen="phone" />)
    await userEvent.click(text())
    await userEvent.keyboard(`${BRACKETS}very long`)
    await expect.poll(list).not.toBeNull()
    expect(box(list()).left).toBeGreaterThanOrEqual(6)
    expect(box(list()).right).toBeLessThanOrEqual(387)
    expect(list()?.scrollWidth).toBe(list()?.clientWidth)
    const place = list()?.querySelector('.link-list-place')
    expect(place?.textContent).toBe('Notes')
    expect(box(place).right).toBeLessThanOrEqual(box(list()).right)
  })
})
