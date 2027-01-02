/** For tests that measure or try many cases: how long they may take when the machine is busy. */
export const SLOW = 120_000

/** Four times the work takes about 4 times as long if it grows linearly, 16 if quadratically. */
export const CLEARLY_LESS_THAN_QUADRATIC = 10

/** No new measurement starts after this many milliseconds: Vitest cannot interrupt the work. */
const ENOUGH_TIME = 3000
const MOST_RUNS = 3
/**
 * Each measurement is of at least so many microseconds, which quick work is repeated for. On Linux
 * the clock may move in steps of up to 10 ms: work that takes less than one would seem to take none.
 */
const LONG_ENOUGH = 200_000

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
  for (let run = 0; run < MOST_RUNS; run++) {
    if (run > 0 && performance.now() - start > ENOUGH_TIME) break
    bestSmall = Math.min(bestSmall, timeOf(small))
    bestLarge = Math.min(bestLarge, timeOf(large))
  }
  return bestLarge / bestSmall
}

/** How long `work` takes once, in microseconds: never 0. */
function timeOf(work: () => unknown): number {
  const start = process.threadCpuUsage()
  for (let times = 1; ; times++) {
    work()
    const { user, system } = process.threadCpuUsage(start)
    if (user + system >= LONG_ENOUGH) return (user + system) / times
  }
}
