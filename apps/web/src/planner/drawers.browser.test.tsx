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

async function show(layout: ResolvedLayout, openDrawers: readonly Edge[]) {
  await render(
    <div className="pages" style={{ position: 'fixed', inset: 0, padding: 0 }}>
      <DrawerFrame
        layout={layout}
        openDrawers={openDrawers}
        onToggle={() => undefined}
        onClose={() => undefined}
        resizable
        onResizeDrawer={() => undefined}
        renderNode={(node) => (
          <section className="page" aria-label={node.id} style={{ flex: 1, minWidth: 0 }} />
        )}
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

  it('spans the top and bottom drawers across the side ones', async () => {
    await show(
      resolved({
        top: drawer('top', 1, 0.2),
        left: drawer('left', 2, 0.3),
        right: drawer('right', 3, 0.3),
        bottom: drawer('bottom', 4, 0.2),
      }),
      ['top', 'left', 'bottom'],
    )

    const area = box('.drawer-frame')
    const top = box('[data-drawer="top"]')
    const bottom = box('[data-drawer="bottom"]')
    expect(top.width).toBeCloseTo(area.width, 0)
    expect(bottom.width).toBeCloseTo(area.width, 0)
    const left = box('[data-drawer="left"]')
    const right = box('[data-drawer="right"]')
    for (const side of [left, right]) {
      expect(side.top).toBeGreaterThanOrEqual(top.bottom)
      expect(side.bottom).toBeLessThanOrEqual(bottom.top)
    }
    // The closed right drawer is only a strip; the open left one and the main area share the rest.
    expect(right.width).toBeLessThan(0.05 * area.width)
    const main = box('.drawer-main')
    expect(left.width / (left.width + main.width)).toBeCloseTo(0.3, 2)
    expect(document.querySelector('[aria-label="right"]')).toBeNull()
  })
})
