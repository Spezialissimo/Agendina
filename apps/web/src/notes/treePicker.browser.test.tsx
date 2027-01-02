import { ROOT_NOTE, buildNoteTree } from '@agendina/core'
import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import '../styles.css'
import { TreePicker } from './TreePicker.tsx'

const LEVELS = 60
/** A way down of 60 levels, and the rest of 1000 notes beside it, on every level. */
const TREE = buildNoteTree(
  Array.from({ length: 1000 }, (_, i) => ({
    key: `n${String(i)}`,
    title: `Note ${String(i)}`,
    parentKey: i === 0 ? ROOT_NOTE : `n${String(i < LEVELS ? i - 1 : i % (LEVELS - 1))}`,
    createdAt: String(i).padStart(4, '0'),
  })),
)
const DEEPEST = `n${String(LEVELS - 1)}`

async function show(startAt: string) {
  const { container } = await render(
    <div style={{ display: 'grid', gridTemplateRows: 'minmax(0, 1fr)', width: 410, height: 400 }}>
      <TreePicker
        tree={TREE}
        selected={undefined}
        startAt={startAt}
        onSelect={() => undefined}
        refused={() => undefined}
      />
    </div>,
  )
  const view = container.querySelector('.tree-picker')
  if (view === null) throw new Error('No tree')
  return view
}

/** Whether the start of the row with the focus, title and all, is inside the tree's box. */
function focusedIsInView(view: Element): boolean {
  const title = document.activeElement?.querySelector('.tree-title')?.getBoundingClientRect()
  const box = view.getBoundingClientRect()
  return (
    title !== undefined &&
    title.top >= box.top - 1 &&
    title.bottom <= box.bottom + 1 &&
    title.left >= box.left - 1 &&
    title.left + 80 <= box.right + 1
  )
}

it('keeps the note the keys are on in view, in a tree of 1000 notes and 60 levels', async () => {
  const view = await show(DEEPEST)
  expect(view.querySelectorAll('[role="treeitem"]')).toHaveLength(1001)
  const start = view.querySelector<HTMLElement>('[tabindex="0"]')
  expect(start?.dataset.key).toBe(DEEPEST)
  start?.focus({ preventScroll: true })
  // Where it starts, without a key.
  expect(focusedIsInView(view)).toBe(true)

  for (const key of ['{Home}', '{ArrowDown}', '{End}', '{ArrowUp}', '{ArrowLeft}']) {
    await userEvent.keyboard(key)
    expect(focusedIsInView(view), key).toBe(true)
  }
})

it('answers a key at once in such a tree', async () => {
  const view = await show(DEEPEST)
  view.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  const times: number[] = []
  for (let i = 0; i < 15; i++) {
    const focused = document.activeElement
    const start = performance.now()
    focused?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    // React renders right after the event. The layout counts too.
    await new Promise<void>(queueMicrotask)
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0)
    view.getBoundingClientRect()
    times.push(performance.now() - start)
    expect(document.activeElement).not.toBe(focused)
    await new Promise(requestAnimationFrame)
  }
  // The best of many: what the machine does besides is not the tree's.
  expect(Math.min(...times)).toBeLessThan(50)
})
