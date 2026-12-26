import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Api } from '../api/client.ts'
import { AppProviders } from '../app/AppProviders.tsx'
import { PageFocus, PageFocusContext } from './pageFocus.ts'
import { MonthPopupContext, PlannerContext } from './PlannerContext.tsx'
import { TopBar } from './TopBar.tsx'
import '../styles.css'

/**
 * The real top bar and stylesheet, as the whole app needs a server that browser mode does not
 * have. What is checked is the layout, which jsdom cannot compute.
 */
const RULE = { firstDay: 1, minimalDays: 4 } as const

/** A week without notes. */
const api = new Api(() => Promise.resolve(Response.json({ notes: [] })))

async function show({
  screen = 'desktop',
  weekStrip = true,
  monthOpen = false,
}: {
  screen?: 'desktop' | 'phone'
  weekStrip?: boolean
  monthOpen?: boolean
} = {}) {
  // Loaded before anything is measured.
  await document.fonts.load('500 14px "Inter Variable"')
  await render(
    <AppProviders
      api={api}
      // Wednesday, the widest name, selected and today, in a week of two-digit days: the widest bar.
      now={() => new Date('2026-09-23T12:00:00')}
      locale="en-US"
      screen={screen}
    >
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <PageFocusContext
            value={{ store: new PageFocus(), focusAfterNavigation: () => undefined }}
          >
            <PlannerContext value={{ weekRule: RULE }}>
              <MonthPopupContext value={{ open: monthOpen, setOpen: () => undefined }}>
                <div className="planner" data-screen={screen}>
                  <TopBar focus="2026-09-23" weekStrip={weekStrip} onRun={() => undefined} />
                </div>
              </MonthPopupContext>
            </PlannerContext>
          </PageFocusContext>
        </MemoryRouter>
      </QueryClientProvider>
    </AppProviders>,
  )
}

const rectOf = (selector: string) => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element.getBoundingClientRect()
}

/** Every pair of `selector`'s elements whose boxes intersect, and those past the screen's edge. */
function clashes(selector: string): string[] {
  const shown = [...document.querySelectorAll(selector)]
    .map((element) => ({
      name: element.getAttribute('aria-label') ?? element.textContent,
      box: element.getBoundingClientRect(),
    }))
    .filter(({ box }) => box.width > 0)
  return shown.flatMap(({ name, box }, i) => [
    ...(box.left < -0.5 || box.right > window.innerWidth + 0.5 ? [`${name} is off screen`] : []),
    ...shown
      .slice(i + 1)
      .filter(
        ({ box: other }) =>
          box.left < other.right - 0.5 &&
          other.left < box.right - 0.5 &&
          box.top < other.bottom - 0.5 &&
          other.top < box.bottom - 0.5,
      )
      .map((other) => `${name} over ${other.name}`),
  ])
}

const CONTROLS = '.topbar :is(.brand, button, a, .week-label)'

describe('the top bar in a real browser', () => {
  afterEach(async () => {
    await page.viewport(414, 896)
  })

  /** Makes the browser say its pointer is a finger (`pointer: coarse`), or a mouse again. */
  const touch = async (enabled: boolean) => {
    // Chromium's own protocol, which Vitest's types leave empty.
    const session = cdp() as unknown as {
      send: (method: string, params: object) => Promise<unknown>
    }
    await session.send('Emulation.setTouchEmulationEnabled', { enabled })
    expect(window.matchMedia('(pointer: coarse)').matches).toBe(enabled)
  }

  it('does not overlap at 700px wide', async () => {
    await page.viewport(700, 800)

    await show()

    expect(clashes('.topbar > *')).toEqual([])
    expect(clashes(CONTROLS)).toEqual([])
    expect(rectOf('.topbar').height).toBe(56)
  })

  it.each([600, 679, 680, 760, 761, 860, 861, 1040, 1041, 1440])(
    'does not overlap at %ipx wide either',
    async (width) => {
      await page.viewport(width, 800)

      await show()

      expect(clashes('.topbar > *')).toEqual([])
      expect(clashes(CONTROLS)).toEqual([])
    },
  )

  it('centres the days, with Today and the calendar after them, when there is room', async () => {
    await page.viewport(1440, 900)

    await show()

    const nav = rectOf('.week-strip')
    const day = rectOf('.topbar-day')
    expect((nav.left + day.right) / 2).toBeCloseTo(720, 0)
    expect(day.left - nav.right).toBeCloseTo(8, 0)
    expect(rectOf('.week-label').width).toBeGreaterThan(0)
  })

  it.each([1440, 700, 360])(
    'drops the month below the bar without its button, at %ipx',
    async (w) => {
      await page.viewport(w, 800)

      await show({ weekStrip: false, monthOpen: true })

      const month = rectOf('.month-calendar')
      expect(month.left).toBeGreaterThanOrEqual(0)
      expect(month.right).toBeLessThanOrEqual(w)
      expect(month.top).toBeGreaterThanOrEqual(rectOf('[aria-label="Settings"]').bottom)
    },
  )

  it('has the days on a second row on the phone, with 44px for a finger on the arrows', async () => {
    await page.viewport(393, 852)

    await show({ screen: 'phone' })

    const settings = rectOf('[aria-label="Settings"]')
    const previous = rectOf('[aria-label="Previous week"]')
    expect(previous.top).toBeGreaterThanOrEqual(settings.bottom)
    expect(previous.width).toBe(32)
    expect(clashes(CONTROLS)).toEqual([])
    const middle = previous.top + previous.height / 2
    const hit = (x: number) =>
      document.elementFromPoint(x, middle)?.closest('button')?.getAttribute('aria-label')
    expect([hit(0.5), hit(43.5)]).toEqual(['Previous week', 'Previous week'])
    const width = window.innerWidth
    expect([hit(width - 43.5), hit(width - 1)]).toEqual(['Next week', 'Next week'])
  })

  it.each([320, 344, 360, 393])('does not overlap on the phone at %ipx wide', async (width) => {
    await page.viewport(width, 740)
    await touch(true)

    await show({ screen: 'phone' })

    const found = [...clashes('.topbar > *'), ...clashes(CONTROLS)]
    await touch(false)
    expect(found).toEqual([])
  })

  it.each(['phone', 'desktop'] as const)('shows the name at 320px, on the %s', async (screen) => {
    await page.viewport(320, 740)
    await touch(true)

    await show({ screen })

    const width = rectOf('.brand').width
    await touch(false)
    expect(width).toBeGreaterThan(0)
  })

  describe.each([
    ['a mouse', false],
    ['a finger', true],
  ])('in the desktop view, with %s', (_, finger) => {
    afterEach(async () => {
      await touch(false)
    })

    it.each([320, 344, 360, 376, 420, 440, 460, 679, 680, 744, 760])(
      'does not overlap at %ipx wide',
      async (width) => {
        await page.viewport(width, 800)
        await touch(finger)

        await show()

        expect(clashes('.topbar > *')).toEqual([])
        expect(clashes(CONTROLS)).toEqual([])
      },
    )

    it.each([320, 360, 420])('does not overlap at %ipx wide without the strip', async (width) => {
      await page.viewport(width, 800)
      await touch(finger)

      await show({ weekStrip: false })

      expect(clashes('.topbar > *')).toEqual([])
      expect(clashes(CONTROLS)).toEqual([])
    })
  })

  it('puts the name of a day above its date in a very narrow desktop view', async () => {
    await page.viewport(360, 800)

    await show()

    const name = rectOf('.week-day-name')
    expect(rectOf('.week-day-date').top).toBeGreaterThanOrEqual(name.bottom - 1)
    expect(name.width).toBeGreaterThan(0)
  })

  it('keeps the arrows wide enough for a finger once the days have their own row', async () => {
    await page.viewport(744, 1133)
    await touch(true)

    await show()

    const arrow = rectOf('[aria-label="Previous week"]')
    await touch(false)
    expect(arrow.width).toBeGreaterThanOrEqual(44)
  })

  it.each([
    ['desktop', 1440, 900],
    ['desktop', 700, 800],
    ['phone', 393, 852],
    ['phone', 360, 640],
    ['phone', 740, 360],
  ] as const)('opens the month below its button, on the %s at %ix%i', async (screen, w, h) => {
    await page.viewport(w, h)

    await show({ screen, monthOpen: true })

    const month = rectOf('.month-calendar')
    expect(month.top).toBeGreaterThanOrEqual(rectOf('[aria-label="Choose a day"]').bottom)
    expect(month.left).toBeGreaterThanOrEqual(0)
    expect(month.right).toBeLessThanOrEqual(w)
    expect(month.bottom).toBeLessThanOrEqual(h)
  })
})
