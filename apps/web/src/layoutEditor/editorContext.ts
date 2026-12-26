import type { DayKey, Edge, Layout, PanelSide, WeekRule } from '@agendina/core'
import { createContext, useContext, type PointerEvent } from 'react'
import type { useDragPage } from './useDragPage.ts'
import type { useKeyboardMove } from './useKeyboardMove.ts'

/** What the parts of the layout editor show and can do (LayoutEditor.tsx). */
export interface Editor {
  /** The layout on show: while a page is dragged, as it would be if dropped now. */
  layout: Layout
  focus: DayKey
  weekRule: WeekRule
  selected: string | undefined
  /** Whether the selected page's arrangement pop-up was closed with Escape. */
  arrangeClosed: boolean
  drag: ReturnType<typeof useDragPage>['drag']
  /** The child to show of each accordion, unless the selected page is in another. */
  opened: Readonly<Record<string, string>>
  move: ReturnType<typeof useKeyboardMove>
  change: (layout: Layout) => void
  /** A change of arrangement, chosen in the pop-up of page `panelId`: the focus stays there. */
  arrange: (layout: Layout, panelId: string) => void
  /** Selects a page; undefined selects none. */
  select: (panelId: string | undefined) => void
  open: (accordionId: string, childId: string) => void
  grab: (panelId: string, event: PointerEvent) => void
  addPage: (panelId: string, side: PanelSide) => void
  removePage: (panelId: string) => void
  addDrawer: (edge: Edge) => void
  removeDrawer: (edge: Edge) => void
}

export const EditorContext = createContext<Editor | undefined>(undefined)

export function useEditor(): Editor {
  const editor = useContext(EditorContext)
  if (editor === undefined) throw new Error('Missing <LayoutEditor>')
  return editor
}
