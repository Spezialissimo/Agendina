import {
  layoutOf,
  resolveLayout,
  type Drawer,
  type Edge,
  type LayoutNode,
  type ResolvedLayout,
} from '@agendina/core'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { DrawerFrame } from './DrawerFrame.tsx'
import '../styles.css'

/**
 * The real stylesheet in the markup DrawerFrame produces, as the whole app needs a server that
 * browser mode does not have. What is checked is the geometry, which jsdom cannot compute.
 */
const RULE = { firstDay: 1, minimalDays: 4 } as const

const page = (id: string, offset: number): LayoutNode => ({
  type: 'panel',
  id,
  panel: { type: 'note', kind: 'day', offset },
})

const drawer = (id: string, offset: number, size: number): Drawer => ({
  node: page(id, offset),
  size,
  closeOnBlur: true,
})

function resolved(drawers: Partial<Record<Edge, Drawer>>): ResolvedLayout {
  return resolveLayout(layoutOf(page('main', 0), drawers), '2026-10-26', RULE)
}

const renderPanel = (node: ResolvedLayout['main']) => (
  <section className="page" aria-label={node.id} style={{ flex: 1, minWidth: 0 }} />
)

async function show(layout: ResolvedLayout, openDrawers: readonly Edge[]) {
  await render(
    <div className="pages" style={{ position: 'fixed', inset: 0, padding: 0 }}>
      <DrawerFrame
        layout={layout}
        openDrawers={openDrawers}
        onToggle={() => undefined}
        resizable
        onResizeDrawer={() => undefined}
        renderNode={renderPanel}
        nameOf={() => 'Day'}
      />
    </div>,
  )
}

const box = (selector: string) => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no ${selector}`)
  return element.getBoundingClientRect()
}

describe('drawers in a real browser', () => {
  it('gives the main area the rest of the room with both side drawers open', async () => {
    await show(resolved({ left: drawer('left', 1, 0.45), right: drawer('right', 2, 0.45) }), [
      'left',
      'right',
    ])

    const area = box('.drawer-frame')
    const main = box('[aria-label="main"]')
    expect(main.width).toBeGreaterThanOrEqual(0.09 * area.width)
    // Pushed aside, not covered.
    expect(main.left).toBeGreaterThanOrEqual(box('[aria-label="left"]').right)
    expect(main.right).toBeLessThanOrEqual(box('[aria-label="right"]').left)
  })

  it('leaves a closed drawer only a strip, the rest shared by the open one and the main area', async () => {
    await show(resolved({ left: drawer('left', 1, 0.3), right: drawer('right', 2, 0.3) }), ['left'])

    const area = box('.drawer-frame')
    const left = box('[data-drawer="left"]')
    // The strip that names what is inside: 40px, whatever the window.
    expect(box('[data-drawer="right"]').width).toBeCloseTo(40, 0)
    expect(left.height).toBeCloseTo(area.height, 0)
    const main = box('.drawer-main')
    expect(left.width / (left.width + main.width)).toBeCloseTo(0.3, 2)
    expect(document.querySelector('[aria-label="right"]')).toBeNull()
  })
})
