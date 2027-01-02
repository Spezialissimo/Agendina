/** For tests that measure or try many cases: how long they may take when the machine is busy. */
export const SLOW = 120_000

/** Four times the work takes about 4 times as long if it grows linearly, 16 if quadratically. */
export const CLEARLY_LESS_THAN_QUADRATIC = 10

/** No new measurement starts after this many milliseconds: Vitest cannot interrupt the work. */
const ENOUGH_TIME = 3000

/**
 * How many times longer the work takes for `4 * size` than for `size`. This compares two times taken
 * side by side, best of up to five each, so it depends much less on how fast or how busy the machine
 * is than a time does. Slow work is measured fewer times, but at least once.
 * `prepare` makes the input, which is not measured, and returns the work.
 */
export function growthOf(size: number, prepare: (size: number) => () => unknown): number {
  const small = prepare(size)
  const large = prepare(4 * size)
  let [bestSmall, bestLarge] = [Infinity, Infinity]
  const start = performance.now()
  for (let run = 0; run < 5; run++) {
    if (run > 0 && performance.now() - start > ENOUGH_TIME) break
    bestSmall = Math.min(bestSmall, timeOf(small))
    bestLarge = Math.min(bestLarge, timeOf(large))
  }
  return bestLarge / bestSmall
}

function timeOf(work: () => unknown): number {
  const start = performance.now()
  work()
  return performance.now() - start
}
