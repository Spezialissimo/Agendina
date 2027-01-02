import { merge3 } from '@agendina/core'
import { describe, expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import '../styles.css'
import { ConflictResolver } from './ConflictResolver.tsx'

const lines = (...all: string[]) => all.join('\n')

/** The screen for a real clash, in a page as high and wide as given. */
async function screen(
  base: string,
  mine: string,
  theirs: string,
  { width = 600, height = 700, onResolve = vi.fn(), device = 'desktop', inBody = false } = {},
) {
  const result = merge3(base, mine, theirs)
  if (result.status !== 'conflict') throw new Error('no clash')
  const resolver = (
    <ConflictResolver chunks={result.chunks} onResolve={onResolve} onDiscard={vi.fn()} />
  )
  await render(
    <div
      id="root"
      className="planner"
      data-screen={device}
      style={{ display: 'flex', width, height }}
    >
      <section className="page">
        <button type="button">before</button>
        {inBody ? <div className="page-body">{resolver}</div> : resolver}
      </section>
    </div>,
  )
  await expect.poll(() => document.querySelectorAll('.cm-content').length).toBeGreaterThan(0)
  return { onResolve }
}

const all = (selector: string, within: ParentNode = document) => [
  ...within.querySelectorAll<HTMLElement>(selector),
]

/** The options of the clash, by their names. */
const option = (name: 'mine' | 'theirs' | 'both') => {
  const found = all('.clash-option')[['mine', 'theirs', 'both'].indexOf(name)]
  if (found === undefined) throw new Error(`no option ${name}`)
  return found
}

/** What an element shows, a line each: rows of tables with their cells, and lines of text. */
const shown = (element: Element) =>
  all('tr, .cm-line', element)
    .filter((line) => line.getBoundingClientRect().height > 0)
    .map((line) =>
      line.tagName === 'TR'
        ? all('th, td', line)
            .map(
              (cell) => cell.querySelector('input')?.getAttribute('aria-label') ?? cell.textContent,
            )
            .join(' | ')
        : line.textContent,
    )

const context = () => all('.conflict-page > .markdown-view').map(shown)

const HEAD = '| Exercise | Mo |'
const RULE = '|---|---|'
const table = (...rows: string[]) => lines('Training', '', HEAD, RULE, ...rows, '', 'End')

describe('the conflict screen, drawn', () => {
  it('shows a clash inside a table as its rows under the header', async () => {
    const rows = (squat: string) => table('| Press | a |', squat, '| Row | b |')
    await screen(rows('| Squat | c |'), rows('| Front squat | c |'), rows('| Back squat | c |'))

    await expect.poll(() => shown(option('mine'))).toEqual(['Exercise | Mo', 'Front squat | c'])
    expect(shown(option('theirs'))).toEqual(['Exercise | Mo', 'Back squat | c'])
    expect(context()).toEqual([
      ['Training', '', 'Exercise | Mo', 'Press | a'],
      ['Exercise | Mo', 'Row | b', '', 'End'],
    ])
    expect(document.querySelector('.conflict')?.textContent).not.toMatch(/\||---/)
  })

  it('keeps both rows of a table in one table, as they are saved', async () => {
    const rows = (squat: string) => table('| Press | a |', squat, '| Row | b |')
    await screen(rows('| Squat | c |'), rows('| Front squat | c |'), rows('| Back squat | c |'))

    await expect
      .poll(() => shown(option('both')))
      .toEqual(['Exercise | Mo', 'Front squat | c', 'Back squat | c'])
    expect(all('table', option('both'))).toHaveLength(1)
  })

  it('leaves checkboxes in an option looking like checkboxes', async () => {
    await screen('- [ ] Call Anna', '- [x] Call Anna', '- [ ] Call Ben')

    await expect.poll(() => all('.cm-checkbox').length).toBeGreaterThan(0)
    for (const box of all('.cm-checkbox')) {
      expect(getComputedStyle(box).borderRadius).not.toBe('50%')
      expect(box.getBoundingClientRect().width).toBeLessThan(17)
    }
  })

  it('leaves out a header alone above a clash, as each option has it', async () => {
    const rows = (squat: string) => table(squat, '| Row | b |')
    await screen(rows('| Squat | c |'), rows('| Front squat | c |'), rows('| Back squat | c |'))

    await expect.poll(() => shown(option('mine'))).toEqual(['Exercise | Mo', 'Front squat | c'])
    expect(context()[0]).toEqual(['Training', ''])
  })

  it('draws keeping both of a header row as it will be saved, and says it breaks', async () => {
    const head = (name: string) => lines(`| ${name} | Mo |`, RULE, '| Squat | a |', '', 'End')
    await screen(head('Exercise'), head('Lift'), head('Move'))

    await expect.poll(() => shown(option('mine'))).toEqual(['Lift | Mo'])
    expect(shown(option('theirs'))).toEqual(['Move | Mo'])
    // Two header rows and then the delimiter row are no table.
    expect(shown(option('both'))).toEqual(['| Lift | Mo |', '| Move | Mo |'])
    expect(page.getByText('Keeping both breaks this table.').element()).toBeVisible()
    expect(context()).toEqual([['Squat | a', '', 'End']])
  })

  it('shows a clash that changes the delimiter row as the header, and says what differs', async () => {
    const rule = (delimiter: string) => lines(HEAD, delimiter, '| Squat | a |')
    await screen(rule(RULE), rule('|:--|---|'), rule('|---|--:|'))

    await expect.poll(() => shown(option('mine'))).toEqual(['Exercise | Mo'])
    expect(shown(option('theirs'))).toEqual(['Exercise | Mo'])
    expect(context()).toEqual([[], ['Exercise | Mo', 'Squat | a']])
    await expect
      .poll(() =>
        page.getByText('The only difference is in how table columns are aligned.').query(),
      )
      .not.toBeNull()
    expect(
      page.getByText('The only difference is in how table columns are aligned.').element(),
    ).toBeVisible()
  })

  it('draws the second delimiter row that keeping both would leave as a row', async () => {
    const rule = (delimiter: string) => lines(HEAD, delimiter, '| Squat | a |')
    await screen(rule(RULE), rule('|:--|---|'), rule('|---|--:|'))

    await expect.poll(() => shown(option('both'))).toEqual(['Exercise | Mo', '--- | --:'])
  })

  it('shows a differing address after its link, inside the option', async () => {
    const line = (host: string) => `Read [the plan](https://${host}.example/a/very/long/way/down)`
    await screen(line('one'), line('two'), line('three'), { width: 330 })

    await expect
      .poll(() => shown(option('mine')))
      .toEqual(['Read the plan (https://two.example/a/very/long/way/down)'])
    const address = all('.cm-link-address', option('mine'))[0] as HTMLElement
    expect(address).toBeVisible()
    expect(address.getBoundingClientRect().right).toBeLessThanOrEqual(
      option('mine').getBoundingClientRect().right,
    )
  })

  it('shows a clash with a blank line in it', async () => {
    await screen('start\nold\nend', 'start\none\n\ntwo\nend', 'start\nthree\nend')

    await expect.poll(() => shown(option('mine'))).toEqual(['one', '', 'two'])
    expect(shown(option('theirs'))).toEqual(['three'])
    expect(context()).toEqual([['start'], ['end']])
  })

  it('reads lines cut out of a code block as code', async () => {
    const code = (...body: string[]) => lines('```', ...body, '```')
    await screen(code('# one'), code('# two', '- [ ] not a to-do'), code('# three'))

    await expect.poll(() => shown(option('mine'))).toEqual(['# two', '- [ ] not a to-do'])
    expect(all('input[type="checkbox"]')).toEqual([])
    expect(all('.cm-h1')).toEqual([])
    expect(context()).toEqual([['```'], ['```']])
  })

  it('indents a nested to-do as on the page, without the to-dos above it', async () => {
    const list = (oil: string) => lines('- [ ] Shop', '  - [ ] Food', `    - [ ] ${oil}`)
    await screen(list('Oil'), list('Olive oil'), list('Good oil'))

    await expect.poll(() => shown(option('mine'))).toEqual([expect.stringMatching(/^ +Olive oil$/)])
    expect(all('input[type="checkbox"]', option('mine'))).toHaveLength(1)
    const left = (element: Element | undefined) => element?.getBoundingClientRect().left ?? NaN
    const boxes = (element: Element | undefined) =>
      element === undefined ? [] : all('input[type="checkbox"]', element)
    const above = all('.conflict-page > .markdown-view')[0]
    const [shop, food] = boxes(above)
    const oil = boxes(option('mine'))[0]
    // Two steps in, though neither of the to-dos above it is in the option.
    const indent = left(oil) - left(all('.markdown-view', option('mine'))[0])
    expect(indent).toBeCloseTo(2 * (left(food) - left(shop)), 0)
    expect(indent).toBeGreaterThan(0)
  })

  it('has one tab stop for each clash, then the buttons', async () => {
    const wide = (cell: string) => table(`| ${cell} | [ ] |`, '| [a](https://example.com) | b |')
    await screen(wide('Squat'), wide('Front squat'), wide('Back squat'))
    await expect.poll(() => shown(option('both')).length).toBe(3)

    all('button')[0]?.focus()
    const stops = []
    for (let i = 0; i < 4; i++) {
      await userEvent.tab()
      const focused = document.activeElement as HTMLInputElement
      stops.push(focused.type === 'radio' ? `radio ${focused.value}` : focused.textContent)
    }

    expect(stops).toEqual([
      'radio both',
      '1 choice to make on this page',
      'Discard my version',
      'Save page',
    ])
  })

  const columns = (first: string) =>
    lines(
      '| Exercise | Monday morning | Tuesday evening | Wednesday noon | Thursday night | Friday | Weekend |',
      '|---|---|---|---|---|---|---|',
      `| ${first} | a long remark here | another long remark | unbreakableunbreakable | stretching | swimming | resting |`,
    )
  /** The words of the tables' cells that stand on more than one line. */
  const brokenWords = () =>
    all('th, td').flatMap((cell) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
      const broken: string[] = []
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          const tops = new Set([...range.getClientRects()].map((box) => Math.round(box.top)))
          if (tops.size > 1) broken.push(match[0])
        }
      }
      return broken
    })

  it.each([393, 700])(
    'scrolls a table of seven columns sideways in its own area, at %ipx',
    async (width) => {
      await screen(columns('Squat'), columns('Front squat'), columns('Back squat'), { width })
      await expect.poll(() => all('.cm-table-widget[tabindex="0"]').length).toBeGreaterThan(2)

      expect(brokenWords()).toEqual([])
      for (const element of all('.cm-scroller, .page')) {
        expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth)
      }
      const area = all('.cm-table-widget[tabindex="0"]', option('mine'))[0] as HTMLElement
      expect(area.scrollWidth).toBeGreaterThan(area.clientWidth)
      expect(area).toHaveAttribute('role', 'region')
      expect(area).toHaveAccessibleName('Table, scrolls sideways')
      // Named by reference: a name of its own would be read in place of the table where the
      // option is described (in Chromium; the matcher for descriptions works it out otherwise).
      expect(area).not.toHaveAttribute('aria-label')
      area.focus()
      expect(getComputedStyle(area).outlineStyle).toBe('solid')
      await userEvent.keyboard('{ArrowRight}')
      await expect.poll(() => area.scrollLeft).toBeGreaterThan(0)
    },
  )

  it.each([393, 700])(
    'keeps a very long word or address from making the page scroll sideways, at %ipx',
    async (width) => {
      const long = `https://example.com/${'averylongpieceofanaddress'.repeat(6)}`
      const page1 = (first: string) =>
        lines(
          '| Exercise | Where |',
          '|---|---|',
          `| ${first} | ${long} |`,
          '',
          `${first} at ${long} and [the plan](${long}/${first})`,
        )
      await screen(page1('Squat'), page1('Front'), page1('Back'), { width })
      await expect.poll(() => all('.cm-link-address').length).toBeGreaterThan(0)
      await expect.poll(() => all('.cm-table-widget[tabindex="0"]').length).toBeGreaterThan(0)

      expect(brokenWords()).toEqual([])
      for (const element of all('.cm-scroller, .page')) {
        expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth)
      }
    },
  )

  it('gives the count, as a button, a finger’s height', async () => {
    await touch(true)
    try {
      for (const device of ['phone', 'desktop']) {
        await screen('a', 'b', 'c', { width: 390, device })
        const count = () => all('.conflict-next').at(-1) as HTMLElement
        await expect.poll(() => count().getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
      }
    } finally {
      await touch(false)
    }
  })

  it('gives a table that fits no tab stop, and takes it back when it comes to fit', async () => {
    const rows = (squat: string) =>
      lines('| Exercise | Monday morning |', '|---|---|', `| ${squat} | a |`)
    await screen(rows('Squat'), rows('Front squat'), rows('Back squat'), { width: 500 })
    await expect.poll(() => all('table').length).toBeGreaterThan(2)
    const areas = () => all('.cm-table-widget')
    const stops = () =>
      areas().filter((area) => area.matches('[tabindex], [role], [aria-labelledby]'))

    expect(stops()).toEqual([])
    const root = document.getElementById('root') as HTMLElement
    root.style.width = '150px'
    await expect.poll(() => stops().length).toBeGreaterThan(0)
    root.style.width = '500px'
    await expect.poll(() => stops().length).toBe(0)
  })

  it('keeps short words of a narrow table whole', async () => {
    const rows = (squat: string) =>
      lines('| Exercise | Mo | We | Fr |', '|---|---|---|---|', `| ${squat} | [x] | [ ] | [ ] |`)
    await screen(rows('Squat'), rows('Front squat'), rows('Back squat'), { width: 237 })
    await expect.poll(() => all('th', option('mine')).length).toBe(4)

    for (const cell of all('th', option('mine')).slice(1)) {
      // One line high, its padding included.
      expect(cell.getBoundingClientRect().height).toBeLessThan(40)
    }
    for (const scroller of all('.cm-scroller')) {
      expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth)
    }
  })

  it.each(['desktop', 'phone'])(
    'keeps the bar in view and off the last option: %s',
    async (device) => {
      const long = (last: string) =>
        lines(...Array.from({ length: 40 }, (_, i) => `line ${String(i)}`), last)
      await screen(long('end'), long('mine'), long('theirs'), { height: 500, device })
      await expect.poll(() => shown(option('both')).length).toBe(2)
      const scroller = all('.page')[0] as HTMLElement
      const bar = () => (all('.conflict-actions')[0] as HTMLElement).getBoundingClientRect()
      const bottom = () => scroller.getBoundingClientRect().bottom

      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
      expect(Math.abs(bar().bottom - bottom())).toBeLessThanOrEqual(2)
      scroller.scrollTop = scroller.scrollHeight
      await expect
        .poll(() => option('both').getBoundingClientRect().bottom)
        .toBeLessThanOrEqual(bar().top)
      expect(Math.abs(bar().bottom - bottom())).toBeLessThanOrEqual(2)

      // By keyboard, a choice that the bar is over is brought out from under it.
      const radio = all('input', option('both'))[0] as HTMLElement
      const section = all('.conflict')[0] as HTMLElement
      await expect.poll(() => section.style.getPropertyValue('--bar-height')).not.toBe('')
      scroller.scrollTop += radio.getBoundingClientRect().top - bar().top - 10
      expect(radio.getBoundingClientRect().top).toBeGreaterThan(bar().top)
      all('button')[0]?.focus({ preventScroll: true })
      await userEvent.tab()
      expect(document.activeElement).toBe(radio)
      expect(radio.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar().top)
    },
  )

  it('has the count on its own line on a phone, and goes from there to what is open', async () => {
    const long = (last: string) =>
      lines(...Array.from({ length: 30 }, (_, i) => `line ${String(i)}`), last, 'more', 'end')
    await screen(long('old'), long('mine'), long('theirs'), {
      width: 390,
      height: 500,
      device: 'phone',
    })
    await expect.poll(() => shown(option('both')).length).toBe(2)
    const count = page.getByRole('button', { name: '1 choice to make on this page' })
    const box = (selector: string) => (all(selector)[0] as HTMLElement).getBoundingClientRect()

    expect(count.element()).toBeVisible()
    expect(box('.conflict-count').bottom).toBeLessThanOrEqual(box('.conflict-save').top)
    expect(box('.conflict-count').width).toBeGreaterThan(200)
    expect(option('both').getBoundingClientRect().top).toBeGreaterThan(box('.page').bottom)
    await userEvent.click(count)

    const radio = all('input', option('both'))[0] as HTMLElement
    expect(document.activeElement).toBe(radio)
    expect(radio.getBoundingClientRect().bottom).toBeLessThanOrEqual(box('.conflict-actions').top)
    expect(radio.getBoundingClientRect().top).toBeGreaterThanOrEqual(box('.page').top)
  })

  /** Makes the browser say its pointer is a finger (`pointer: coarse`), or a mouse again. */
  const touch = async (enabled: boolean) => {
    const session = cdp() as unknown as {
      send: (method: string, params: object) => Promise<unknown>
    }
    await session.send('Emulation.setTouchEmulationEnabled', { enabled })
    expect(window.matchMedia('(pointer: coarse)').matches).toBe(enabled)
  }

  /** A phone on its side; `room` is what its planner leaves the page, under the bars above it. */
  const sideways = async (width: number, height: number) => {
    await page.viewport(width, height)
    const room = height - 191
    const long = (last: string) =>
      lines(...Array.from({ length: 30 }, (_, i) => `line ${String(i)}`), last, 'more', 'end')
    await screen(long('old'), long('mine'), long('theirs'), {
      width,
      height: room,
      device: 'phone',
    })
    await expect.poll(() => shown(option('both')).length).toBe(2)
    const scroller = all('.page')[0] as HTMLElement
    const box = (selector: string) => (all(selector)[0] as HTMLElement).getBoundingClientRect()
    return { room, scroller, box }
  }

  it.each([
    [844, 390],
    [568, 320],
  ])('keeps the count and the buttons on one line on a phone at %ix%i', async (width, height) => {
    try {
      await touch(true)
      const { scroller, box } = await sideways(width, height)
      await userEvent.click(page.getByRole('button', { name: '1 choice to make on this page' }))
      const radio = all('input', option('both'))[0] as HTMLElement
      expect(document.activeElement).toBe(radio)
      scroller.scrollTop = scroller.scrollHeight

      const parts = ['.conflict-next', '.conflict-discard', '.conflict-save'].map(box)
      const middle = (part: DOMRect) => (part.top + part.bottom) / 2
      parts.forEach((part, i) => {
        expect(Math.abs(middle(part) - middle(parts[0] as DOMRect))).toBeLessThanOrEqual(2)
        expect(part.height).toBeGreaterThanOrEqual(44)
        expect(part.left).toBeGreaterThanOrEqual(0)
        expect(part.right).toBeLessThanOrEqual(width)
        expect(part.left).toBeGreaterThanOrEqual(parts[i - 1]?.right ?? 0)
      })

      // From the start of the page, the keyboard brings the focused choice clear of the bar.
      scroller.scrollTop = 0
      all('button')[0]?.focus({ preventScroll: true })
      await userEvent.tab()
      for (const key of ['{ArrowUp}', '{ArrowUp}', '{ArrowDown}', '{ArrowDown}']) {
        await userEvent.keyboard(key)
        const focused = (document.activeElement as HTMLElement).getBoundingClientRect()
        const bar = box('.conflict-actions')
        expect(focused.top).toBeGreaterThanOrEqual(box('.page').top)
        expect(focused.bottom).toBeLessThanOrEqual(Math.min(box('.page').bottom, bar.top))
      }
    } finally {
      await touch(false)
      await page.viewport(414, 896)
    }
  })

  it.each(['desktop', 'phone'])('has the bar on the lower edge of a %s page', async (device) => {
    const long = (last: string) =>
      lines(...Array.from({ length: 60 }, (_, i) => `line ${String(i)}`), last, 'end')
    await screen(long('old'), long('mine'), long('theirs'), { device, inBody: true })
    const scroller = all('.page')[0] as HTMLElement
    const underBar = () =>
      scroller.getBoundingClientRect().bottom -
      (all('.conflict-actions')[0] as HTMLElement).getBoundingClientRect().bottom
    const border = Number.parseFloat(getComputedStyle(scroller).borderBottomWidth)

    expect(underBar()).toBeCloseTo(border, 0)
    scroller.scrollTop = scroller.scrollHeight
    expect(scroller.scrollTop).toBeGreaterThan(0)
    expect(underBar()).toBeCloseTo(border, 0)
    // The last thing in the page: no room is left to scroll under it.
    expect((all('.page-body')[0] as HTMLElement).getBoundingClientRect().bottom).toBeCloseTo(
      (all('.conflict-actions')[0] as HTMLElement).getBoundingClientRect().bottom,
      0,
    )
  })

  it('does not scroll a page that has room for all of it', async () => {
    await screen('old', 'mine', 'theirs', { inBody: true })
    const scroller = all('.page')[0] as HTMLElement

    expect(scroller.scrollHeight).toBe(scroller.clientHeight)
  })

  it('lets the bar go after the last choice on a screen too short to share', async () => {
    try {
      const { scroller, box } = await sideways(568, 320)
      const bar = () => box('.conflict-actions')

      // The whole page is room for the choices; the bar waits at its end.
      expect(bar().top).toBeGreaterThanOrEqual(box('.page').bottom)
      scroller.scrollTop = scroller.scrollHeight
      expect(Math.abs(bar().bottom - box('.page').bottom)).toBeLessThanOrEqual(2)
      expect(option('both').getBoundingClientRect().bottom).toBeLessThanOrEqual(bar().top)
    } finally {
      await page.viewport(414, 896)
    }
  })

  it('brings the radio an arrow key went to into view, which WebKit does only in part', async () => {
    const long = (last: string) =>
      lines(...Array.from({ length: 30 }, (_, i) => `line ${String(i)}`), last)
    await screen(long('old'), long('mine'), long('theirs'), { height: 300 })
    await expect.poll(() => shown(option('both')).length).toBe(2)
    const scroller = all('.page')[0] as HTMLElement
    const radio = all('input', option('mine'))[0] as HTMLElement
    radio.focus()
    // As a browser that did not scroll far enough leaves it: partly above the page.
    scroller.scrollTop +=
      radio.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 8

    radio.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', bubbles: true }))

    expect(radio.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      scroller.getBoundingClientRect().top - 1,
    )
  })

  it('rings the focused radio however the focus came there', async () => {
    await screen('a', 'b', 'c')
    await expect.poll(() => shown(option('both'))).toEqual(['b', 'c'])
    const radio = all('input', option('mine'))[0] as HTMLElement

    // A browser may not count the focus as visible: WebKit after an arrow key, any after a click.
    await userEvent.click(radio)

    expect(document.activeElement).toBe(radio)
    expect(getComputedStyle(radio).outlineStyle).toBe('solid')
  })

  it('is read out with whether a to-do is done', async () => {
    await screen('- [ ] Call Anna', '- [x] Call Anna', '- [ ] Call Ben')
    await expect.poll(() => all('.cm-checkbox').length).toBe(4)

    expect(page.getByRole('radio', { name: 'Keep mine' }).element()).toHaveAccessibleDescription(
      /^Done ?Call ?Anna$/,
    )
    expect(
      page.getByRole('radio', { name: 'Keep the other version' }).element(),
    ).toHaveAccessibleDescription(/^Not done ?Call ?Ben$/)
  })

  it('selects and saves by keyboard', async () => {
    const { onResolve } = await screen('a', 'b', 'c')
    await expect.poll(() => shown(option('both'))).toEqual(['b', 'c'])

    all('button')[0]?.focus()
    await userEvent.tab()
    await userEvent.keyboard('[Space]')
    await expect.poll(() => page.getByText('All choices made').query()).not.toBeNull()
    expect(page.getByText('All choices made').element()).toBeVisible()
    await userEvent.keyboard('{ArrowUp}')
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')

    expect(onResolve).toHaveBeenCalledWith('c')
  })
})
