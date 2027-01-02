import { EditorView } from '@codemirror/view'
import { act, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { PageEditor } from './PageEditor.tsx'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A parent whose state catches up slowly, like React on a busy machine. */
function LaggingParent({ lag }: { lag: number }) {
  const [value, setValue] = useState('')
  return (
    <PageEditor
      label="Today"
      value={value}
      onChange={(next) => {
        setTimeout(() => {
          setValue(next)
        }, lag)
      }}
    />
  )
}

describe('PageEditor', () => {
  it.each([
    ['takes the focus asked for', true],
    ['leaves the focus alone when the request was cancelled before it was ready', false],
  ])('%s', (_, pending) => {
    render(
      <PageEditor
        label="Today"
        value=""
        onChange={() => undefined}
        focusRequest={{ id: 1, pending: () => pending, done: () => undefined }}
      />,
    )

    expect(screen.getByRole('textbox', { name: 'Today' }) === document.activeElement).toBe(pending)
  })

  it('never loses or reorders keystrokes while the parent lags behind', async () => {
    render(<LaggingParent lag={25} />)
    const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Today' }))
    if (view === null) throw new Error('no editor')

    for (const char of 'the dentist') {
      act(() => {
        view.dispatch(view.state.replaceSelection(char), { userEvent: 'input.type' })
      })
      await act(() => sleep(10))
    }
    await act(() => sleep(100))

    expect(view.state.doc.toString()).toBe('the dentist')
  })

  it('takes in a merged text also when it is one that was typed a moment ago', () => {
    const editor = (value: string, mergedValue?: string) => (
      <PageEditor
        label="Today"
        value={value}
        mergedValue={mergedValue}
        onChange={() => undefined}
      />
    )
    const { rerender } = render(editor('a'))
    const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Today' }))
    if (view === null) throw new Error('no editor')
    // Typed and taken out before the parent has caught up with either.
    act(() => {
      view.dispatch({ changes: { from: 1, insert: 'b' } })
      view.dispatch({ changes: { from: 1, to: 2 } })
    })

    rerender(editor('ab', 'ab'))

    expect(view.state.doc.toString()).toBe('ab')
  })
})
