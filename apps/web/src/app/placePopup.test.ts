import { describe, expect, it } from 'vitest'
import { placeList, placePopup, type Box } from './placePopup.ts'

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

describe('placing the list of a button', () => {
  const window = box(8, 8, 1000, 800)
  const list = { width: 290, height: 500 }
  const place = (button: Box, bounds = window, size = list) => {
    const { left, top, height } = placeList({ size, button, bounds })
    return box(left, top, size.width, height)
  }

  it('is under the button, from its left side', () => {
    expect(place(box(300, 100, 140, 36))).toEqual(box(300, 142, 290, 500))
  })

  it('is in line with the right side of the button where that is asked for', () => {
    const at = placeList({
      size: list,
      button: box(600, 100, 36, 36),
      align: 'right',
      bounds: window,
    })

    expect(at).toEqual({ left: 346, top: 142, height: 500 })
  })

  it('stays inside the window on the right', () => {
    expect(place(box(900, 100, 100, 36))).toEqual(box(718, 142, 290, 500))
  })

  it('is above the button where only that side has room for it', () => {
    expect(place(box(300, 700, 140, 36))).toEqual(box(300, 194, 290, 500))
  })

  it.each([
    ['below', box(300, 300, 140, 36), box(300, 342, 290, 466)],
    ['above', box(300, 450, 140, 36), box(300, 8, 290, 436)],
  ])('is cut to the larger side when it fits on neither: %s', (_, button, expected) => {
    expect(place(button)).toEqual(expected)
  })

  it('is cut rather than cover its button where little room was asked to be enough', () => {
    const low = box(8, 8, 500, 280)
    const button = box(20, 130, 140, 36)

    const at = placeList({ size: list, button, bounds: low, least: 110 })

    expect(at).toEqual({ left: 20, top: 172, height: 116 })
    expect(placeList({ size: list, button, bounds: low, least: 120 }).height).toBe(280)
  })

  it('covers its button in a window too low for both', () => {
    const low = box(8, 8, 500, 280)

    expect(place(box(20, 130, 140, 36), low)).toEqual(box(20, 8, 290, 280))
    expect(place(box(20, 130, 140, 36), low, { width: 290, height: 120 })).toEqual(
      box(20, 168, 290, 120),
    )
  })
})
