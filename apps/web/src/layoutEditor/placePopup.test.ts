import { describe, expect, it } from 'vitest'
import { placePopup, type Box } from './placePopup.ts'

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** The controls of a page at `page` whose toolbar is `toolbar` high. */
function controls(page: Box, toolbar: number) {
  const x = (page.left + page.right) / 2
  const y = (page.top + page.bottom) / 2
  const add = (cx: number, cy: number) => box(cx - 16, cy - 16, 32, 32)
  return {
    page,
    toolbar: box(page.left, page.top, page.right - page.left, toolbar),
    adds: [add(x, page.top), add(x, page.bottom), add(page.left, y), add(page.right, y)],
  }
}

const bounds = box(8, 100, 1008, 660)
const size = { width: 260, height: 170 }
const placed = (given: ReturnType<typeof controls>) => {
  const { left, top } = placePopup({ ...given, size, bounds })
  return box(left, top, size.width, size.height)
}

describe('placing the arrangement pop-up', () => {
  it('is at the foot of a page with room for it, as drawn', () => {
    const popup = placed(controls(box(300, 120, 400, 600), 56))

    expect(popup).toEqual(box(370, 526, 260, 170))
  })

  it.each([
    ['low', box(300, 120, 280, 200), 100],
    ['narrow and low, at the left edge', box(16, 120, 150, 120), 100],
    ['at the right edge', box(850, 120, 160, 200), 100],
    ['at the foot of the window', box(400, 560, 280, 196), 100],
  ])('keeps off every control of a page that is %s, and in bounds', (_which, page, toolbar) => {
    const given = controls(page, toolbar)

    const popup = placed(given)

    for (const control of [given.toolbar, ...given.adds]) {
      expect(overlaps(popup, control)).toBe(false)
    }
    expect(popup.left).toBeGreaterThanOrEqual(bounds.left)
    expect(popup.right).toBeLessThanOrEqual(bounds.right)
    expect(popup.top).toBeGreaterThanOrEqual(bounds.top)
    expect(popup.bottom).toBeLessThanOrEqual(bounds.bottom)
  })

  it('never covers the toolbar, nor the middle of an "add" button, where space is short', () => {
    const given = controls(box(8, 100, 1008, 400), 56)
    const tight = { ...given, size: { width: 900, height: 320 }, bounds: box(8, 100, 1008, 430) }

    const { left, top } = placePopup(tight)
    const popup = box(left, top, 900, 320)

    expect(overlaps(popup, given.toolbar)).toBe(false)
    for (const add of given.adds) {
      const middle = box((add.left + add.right) / 2, (add.top + add.bottom) / 2, 0.1, 0.1)
      expect(overlaps(popup, middle)).toBe(false)
    }
  })
})
