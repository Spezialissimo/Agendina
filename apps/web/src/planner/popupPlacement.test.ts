import { describe, expect, it } from 'vitest'
import { popupShift } from './popupPlacement.ts'

const month = { width: 300 }
/** A button 32px wide with its left edge at `x`. */
const button = (x: number) => ({ right: x + 32 })

describe('popupShift', () => {
  it('lines the right edges up when the pop-up fits left of them', () => {
    expect(popupShift(button(900), month)).toBe(0)
  })

  it('moves the pop-up right as far as keeps it on the screen', () => {
    // Right aligned, its left edge would be at -168: it starts 8px from the edge instead.
    expect(popupShift(button(100), month)).toBe(176)
  })
})
