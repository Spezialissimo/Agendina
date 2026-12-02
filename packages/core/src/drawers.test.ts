import { describe, expect, it } from 'vitest'
import { addDrawer, areaOf, removeDrawer, setDrawerCloseOnBlur, setDrawerSize } from './drawers.ts'
import { OPEN_PLANNER, type Layout } from './layout.ts'
import { layoutProblems, panelsOf } from './layoutEdit.ts'

describe('drawers', () => {
  it('adds a drawer holding a page the layout does not show yet', () => {
    const layout = addDrawer(OPEN_PLANNER, 'left')

    expect(layout.drawers.left).toMatchObject({ size: 0.3, closeOnBlur: true })
    expect(panelsOf(layout).map((p) => p.id)).toHaveLength(
      new Set(panelsOf(layout).map((p) => p.id)).size,
    )
    expect(layoutProblems(layout)).toEqual([])
    expect(areaOf(layout, (layout.drawers.left?.node as { id: string }).id)).toBe('left')
  })

  it('refuses a second drawer on the same edge', () => {
    expect(() => addDrawer(addDrawer(OPEN_PLANNER, 'top'), 'top')).toThrow()
  })

  it('removes a drawer with its pages, and refuses when there is none', () => {
    const removed = removeDrawer(addDrawer(OPEN_PLANNER, 'top'), 'top')

    expect(removed.drawers).toEqual({})
    expect(() => removeDrawer(OPEN_PLANNER, 'top')).toThrow()
  })

  it('keeps a drawer between 0.1 and 0.45 of the screen', () => {
    const layout = addDrawer(OPEN_PLANNER, 'right')

    expect(setDrawerSize(layout, 'right', 0.9).drawers.right?.size).toBe(0.45)
    expect(setDrawerSize(layout, 'right', 0).drawers.right?.size).toBe(0.1)
    expect(setDrawerSize(layout, 'right', 0.2).drawers.right?.size).toBe(0.2)
  })

  it('changes whether a drawer closes on blur', () => {
    const layout = addDrawer(OPEN_PLANNER, 'bottom')

    expect(setDrawerCloseOnBlur(layout, 'bottom', false).drawers.bottom?.closeOnBlur).toBe(false)
  })

  it('knows the area of a panel, and throws for an unknown one', () => {
    const layout: Layout = addDrawer(OPEN_PLANNER, 'left')

    const [first] = panelsOf(OPEN_PLANNER)
    expect(areaOf(layout, first?.id ?? '')).toBe('main')
    expect(() => areaOf(layout, 'nope')).toThrow()
  })
})
