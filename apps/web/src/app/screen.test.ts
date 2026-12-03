import { describe, expect, it } from 'vitest'
import { screenOf } from './screen.ts'

describe('screenOf', () => {
  it.each([
    [390, 844, 'phone'], // iPhone, portrait
    [844, 390, 'phone'], // the same phone turned sideways
    [599, 900, 'phone'],
    [600, 900, 'desktop'],
    [1024, 1366, 'desktop'], // iPad
    [1920, 1080, 'desktop'],
  ])('a %ix%i screen is a %s', (width, height, screen) => {
    expect(screenOf({ width, height })).toBe(screen)
  })
})
