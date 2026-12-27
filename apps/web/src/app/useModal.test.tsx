import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { expect, it } from 'vitest'
import { useModal } from './useModal.ts'

function Modal() {
  const backdrop = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useModal(backdrop, {
    first: () => button.current,
    onEscape: () => undefined,
    giveBack: () => undefined,
  })
  return createPortal(
    <div ref={backdrop}>
      <p>Some text</p>
      <input aria-label="Title" />
      <button ref={button}>Go</button>
    </div>,
    document.body,
  )
}

it('keeps the focus with a press on text, and lets a field take it', async () => {
  const user = userEvent.setup()
  render(<Modal />)

  await user.click(screen.getByText('Some text'))
  expect(screen.getByRole('button')).toHaveFocus()

  await user.click(screen.getByRole('textbox'))
  expect(screen.getByRole('textbox')).toHaveFocus()
  await user.click(screen.getByText('Some text'))
  expect(screen.getByRole('textbox')).toHaveFocus()
})
