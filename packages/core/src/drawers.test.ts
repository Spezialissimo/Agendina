import { describe, expect, it } from 'vitest'
import { addDrawer, areaOf, removeDrawer, setDrawerSize } from './drawers.ts'
import { OPEN_PLANNER, type Layout } from './layout.ts'
import { layoutProblems, movePanel, panelsOf, setPanelContent } from './layoutEdit.ts'

describe('drawers', () => {
  it('adds a drawer holding a page the layout does not show yet', () => {
    const layout = addDrawer(OPEN_PLANNER, 'left')

    // `closeOnBlur` is ignored; written for the previous release, which requires it (ADR 0012).
    expect(layout.drawers.left).toMatchObject({ size: 0.3, closeOnBlur: false })
    expect(panelsOf(layout).map((p) => p.id)).toHaveLength(
      new Set(panelsOf(layout).map((p) => p.id)).size,
    )
    expect(layoutProblems(layout)).toEqual([])
    expect(areaOf(layout, (layout.drawers.left?.node as { id: string }).id)).toBe('left')
  })

  it('refuses a second drawer on the same edge', () => {
    expect(() => addDrawer(addDrawer(OPEN_PLANNER, 'left'), 'left')).toThrow()
  })

  it('removes a drawer with its pages, and refuses when there is none', () => {
    const removed = removeDrawer(addDrawer(OPEN_PLANNER, 'right'), 'right')

    expect(removed.drawers).toEqual({})
    expect(() => removeDrawer(OPEN_PLANNER, 'right')).toThrow()
  })

  it('keeps a drawer between 0.1 and 0.45 of the screen', () => {
    const layout = addDrawer(OPEN_PLANNER, 'right')

    expect(setDrawerSize(layout, 'right', 0.9).drawers.right?.size).toBe(0.45)
    expect(setDrawerSize(layout, 'right', 0).drawers.right?.size).toBe(0.1)
    expect(setDrawerSize(layout, 'right', 0.2).drawers.right?.size).toBe(0.2)
  })

  it('keeps a notes browser that is moved out of a drawer', () => {
    const drawer = addDrawer(OPEN_PLANNER, 'left')
    const added = panelsOf(drawer).at(-1)?.id ?? ''
    const layout = setPanelContent(drawer, added, { kind: 'notesBrowser' })
    expect(layout.drawers.left?.node).toMatchObject({ panel: { type: 'notesBrowser' } })

    const moved = movePanel(layout, added, 'day', 'right')

    // It was the drawer's only page.
    expect(moved.drawers).toEqual({})
    expect(panelsOf(moved).map((p) => p.panel.type)).toEqual(['note', 'note', 'notesBrowser'])
    expect(layoutProblems(moved)).toEqual([])
  })

  it('knows the area of a panel, and throws for an unknown one', () => {
    const layout: Layout = addDrawer(OPEN_PLANNER, 'left')

    const [first] = panelsOf(OPEN_PLANNER)
    expect(areaOf(layout, first?.id ?? '')).toBe('main')
    expect(() => areaOf(layout, 'nope')).toThrow()
  })
})
