/** For tests that measure or try many cases: how long they may take when the machine is busy. */
export const SLOW = 120_000

/** Four times the work takes about 4 times as long if it grows linearly, 16 if quadratically. */
export const CLEARLY_LESS_THAN_QUADRATIC = 10

/** No new measurement starts after this many milliseconds: Vitest cannot interrupt the work. */
const ENOUGH_TIME = 3000
/** Quick work is measured for at least so long: a machine is busy for longer than a few such runs. */
const SHORT_TIME = 300
const FEWEST_RUNS = 5

/**
 * How many times longer the work takes for `4 * size` than for `size`. This compares two times taken
 * side by side, the best of several each, so it depends much less on how fast or how busy the machine
 * is than a time does. It is the time that this thread was at work, without waiting for its turn.
 * Slow work is measured fewer times, but at least once. Where the work can be counted, do that.
 * `prepare` makes the input, which is not measured, and returns the work.
 */
export function growthOf(size: number, prepare: (size: number) => () => unknown): number {
  const small = prepare(size)
  const large = prepare(4 * size)
  let [bestSmall, bestLarge] = [Infinity, Infinity]
  const start = performance.now()
  for (let run = 0; ; run++) {
    const passed = performance.now() - start
    if (run > 0 && passed > ENOUGH_TIME) break
    if (run >= FEWEST_RUNS && passed > SHORT_TIME) break
    bestSmall = Math.min(bestSmall, timeOf(small))
    bestLarge = Math.min(bestLarge, timeOf(large))
  }
  return bestLarge / bestSmall
}

function timeOf(work: () => unknown): number {
  const start = process.threadCpuUsage()
  work()
  const { user, system } = process.threadCpuUsage(start)
  return user + system
}
