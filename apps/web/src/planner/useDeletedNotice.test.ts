import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useDeletedNotice } from './useDeletedNotice.ts'

const ADDRESS = '/note/plan'

/** The page in a panel, with two links to the same note. */
function drawPage(): HTMLElement[] {
  document.body.innerHTML = `<div data-panel="week">
    <a class="cm-link" href="${ADDRESS}">one</a><a class="cm-link" href="${ADDRESS}">two</a>
  </div>`
  return [...document.querySelectorAll('a')]
}
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

describe('the notice about a note that a link led to', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** The second link is followed, and its page makes room for the note, which is gone. */
  const followToNothing = () => {
    const [, second] = drawPage()
    if (second === undefined) throw new Error('no link')
    const { result } = renderHook(() => useDeletedNotice())
    result.current.follow('plan', ADDRESS, {
      element: second,
      box: second.getBoundingClientRect(),
    })
    document.body.innerHTML = ''
    act(() => {
      result.current.onGone('plan')
    })
    return result
  }

  it('waits until the page is back, and is about the same link of it', async () => {
    const result = followToNothing()
    await wait(100)
    expect(result.current.deleted).toBeUndefined()

    const [, second] = drawPage()

    await waitFor(() => {
      expect(result.current.deleted?.link?.element).toBe(second)
    })
  })

  it('comes without a link when that does not come back', async () => {
    const result = followToNothing()

    await waitFor(
      () => {
        expect(result.current.deleted).toEqual({})
      },
      { timeout: 2000 },
    )
  })
})
