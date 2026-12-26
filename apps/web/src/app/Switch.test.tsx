import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Switch } from './Switch.tsx'

it('is a switch that can be turned on with the keyboard', async () => {
  const onChange = vi.fn()
  render(<Switch checked={false} onChange={onChange} label="Week strip" />)
  const control = screen.getByRole('switch', { name: 'Week strip' })
  expect(control).toHaveAttribute('aria-checked', 'false')
  control.focus()
  await userEvent.keyboard(' ')
  expect(onChange).toHaveBeenCalledWith(true)
})

it('turns off when on, and does nothing while disabled', async () => {
  const onChange = vi.fn()
  const { rerender } = render(<Switch checked onChange={onChange} label="Week strip" />)
  await userEvent.click(screen.getByRole('switch', { checked: true }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
  rerender(<Switch checked onChange={onChange} label="Week strip" disabled />)
  await userEvent.click(screen.getByRole('switch', { checked: true }))
  expect(onChange).toHaveBeenCalledTimes(1)
})
