/**
 * What `work` ends with, or a rejection when that takes longer than `ms`. Its signal is aborted
 * then: a request that is not sent yet never goes. Without heeding it, the work itself goes on.
 */
export async function withinTime<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  // Not AbortSignal.timeout, whose clock tests cannot move.
  const givenUp = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Took too long'))
      givenUp.abort()
    }, ms)
  })
  try {
    return await Promise.race([work(givenUp.signal), limit])
  } finally {
    clearTimeout(timer)
  }
}
