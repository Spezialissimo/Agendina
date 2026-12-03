import { fireEvent } from '@testing-library/react'

/**
 * A tap: the press is a touch, which leaves the cursor where it is (it would raise the on-screen
 * keyboard). A click from a pointer counts presses in `detail`; 0 means Enter or Space.
 */
export function tap(element: Element): void {
  fireEvent.pointerDown(element, { pointerType: 'touch', pointerId: 1 })
  fireEvent.pointerUp(element, { pointerType: 'touch', pointerId: 1 })
  fireEvent.click(element, { detail: 1 })
}

/** Gives a focus change that should not happen the time to happen anyway. */
export const rest = () => new Promise((resolve) => setTimeout(resolve, 50))
