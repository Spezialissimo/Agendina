import type { Screen } from '@agendina/core'

/** Phones are under this on their short side; tablets are not. */
export const PHONE_MAX_SHORT_SIDE = 600

/** Uses the short side so a phone turned sideways is still a phone. */
export function screenOf({ width, height }: { width: number; height: number }): Screen {
  return Math.min(width, height) < PHONE_MAX_SHORT_SIDE ? 'phone' : 'desktop'
}
