import { afterEach, describe, expect, it, vi } from 'vitest'
import { slide } from './slide.ts'

/** A view transition that finishes when `finish` is called, as a browser that has them. */
function fakeViewTransitions() {
  let finish = () => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  const sliding: (string | undefined)[] = []
  document.startViewTransition = vi.fn((update?: ViewTransitionUpdateCallback | object) => {
    if (typeof update === 'function') void update()
    sliding.push(document.documentElement.dataset.sliding)
    return { finished } as unknown as ViewTransition
  })
  return { finish, finished, sliding }
}

describe('slide', () => {
  afterEach(() => {
    // Back to jsdom's own, which has none.
    Reflect.deleteProperty(document, 'startViewTransition')
    delete document.documentElement.dataset.sliding
  })

  it('marks the page with the edge of the sliding drawer until the slide is over', async () => {
    const transition = fakeViewTransitions()
    const update = vi.fn()

    slide(update, { edge: 'left' })

    expect(update).toHaveBeenCalledOnce()
    expect(transition.sliding).toEqual(['left'])
    expect(document.documentElement.dataset.sliding).toBe('left')

    transition.finish()
    await transition.finished
    await Promise.resolve()

    expect(document.documentElement.dataset.sliding).toBeUndefined()
  })

  it('leaves the mark of a later slide in place', async () => {
    const first = fakeViewTransitions()
    slide(() => {}, { edge: 'left' })
    fakeViewTransitions()
    slide(() => {}, { edge: 'right' })

    first.finish()
    await first.finished
    await Promise.resolve()

    expect(document.documentElement.dataset.sliding).toBe('right')
  })

  it('marks nothing when an accordion child slides', () => {
    const transition = fakeViewTransitions()

    slide(() => {})

    expect(transition.sliding).toEqual([undefined])
  })

  it('applies the change at once, marking nothing, when the system asks for less motion', () => {
    const transition = fakeViewTransitions()
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({ matches: query === '(prefers-reduced-motion: reduce)' }) as MediaQueryList,
    )
    const update = vi.fn()

    try {
      slide(update, { edge: 'left' })
    } finally {
      vi.unstubAllGlobals()
    }

    expect(update).toHaveBeenCalledOnce()
    expect(transition.sliding).toEqual([])
    expect(document.documentElement.dataset.sliding).toBeUndefined()
  })

  it('applies the change at once, marking nothing, where the browser cannot animate it', () => {
    // jsdom, like some browsers, has no view transitions.
    expect('startViewTransition' in document).toBe(false)
    const update = vi.fn()
    const after = vi.fn()

    slide(update, { edge: 'left', after })

    expect(update).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledOnce()
    expect(document.documentElement.dataset.sliding).toBeUndefined()
  })
})
