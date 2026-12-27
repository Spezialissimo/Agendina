import type { MouseEvent } from 'react'

/**
 * For a press in what is around a page's editor: in the empty space below the text, it is as one in
 * the empty end of the editor itself. The cursor goes to the end, and dragging selects from there.
 */
export function writeAtEnd(event: MouseEvent<HTMLElement>): void {
  const { target, currentTarget: around, button, clientX, clientY } = event
  const editor = around.querySelector<HTMLElement>(':scope > [data-editor] .cm-content')
  // Only what is empty is the element itself; its scrollbar is too.
  if (target !== around || button !== 0 || editor === null) return
  const isOnScrollbar = clientX >= around.getBoundingClientRect().left + around.clientWidth
  if (isOnScrollbar || clientY < editor.getBoundingClientRect().bottom) return
  // Or the browser gives the focus to the page.
  event.preventDefault()
  editor.dispatchEvent(new window.MouseEvent('mousedown', event.nativeEvent))
}
