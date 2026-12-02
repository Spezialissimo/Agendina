import {
  MAX_DRAWER_SIZE,
  MIN_DRAWER_SIZE,
  layoutOf,
  layoutProblems,
  treesOf,
  type Layout,
  type LayoutNode,
} from '@agendina/core'
import { z } from 'zod'

const NotePanelSchema = z.object({
  type: z.literal('note'),
  kind: z.enum(['day', 'week']),
  offset: z.number().int(),
})

const PanelSchema = z.discriminatedUnion('type', [
  NotePanelSchema,
  z.strictObject({ type: z.literal('calendar') }),
  z.strictObject({ type: z.literal('weekStrip') }),
])

const groupFields = () => ({
  id: z.string().min(1),
  direction: z.enum(['row', 'column']),
  children: z.array(z.object({ node: LayoutNodeSchema, size: z.number().positive() })).min(1),
})

export const LayoutNodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('panel'), id: z.string().min(1), panel: PanelSchema }),
    z.object({ type: z.literal('split'), ...groupFields() }),
    z.object({ type: z.literal('accordion'), ...groupFields() }),
  ]),
)

const DrawerSchema = z.object({
  node: LayoutNodeSchema,
  size: z.number().min(MIN_DRAWER_SIZE).max(MAX_DRAWER_SIZE),
  closeOnBlur: z.boolean(),
})

const LayoutShape = z.object({
  main: LayoutNodeSchema,
  drawers: z.strictObject({
    top: DrawerSchema.optional(),
    left: DrawerSchema.optional(),
    right: DrawerSchema.optional(),
    bottom: DrawerSchema.optional(),
  }),
})

/**
 * A layout from untrusted JSON (e.g. user settings): a main area and up to one drawer per edge.
 * A bare tree, as saved before drawers, is read as a main area without drawers. Ids must be
 * unique across every area, and the layout must be usable (a page to write in, no page twice,
 * see `layoutProblems`).
 */
export const LayoutSchema: z.ZodType<Layout> = z.preprocess(
  (value) =>
    typeof value === 'object' && value !== null && 'type' in value
      ? { main: value, drawers: {} }
      : value,
  LayoutShape.superRefine((layout, ctx) => {
    checkLayout(layout as Layout, ctx)
  }),
) as z.ZodType<Layout>

/** A tree for the main area alone, checked as `LayoutSchema` checks a layout without drawers. */
export const MainAreaSchema: z.ZodType<LayoutNode> = LayoutNodeSchema.superRefine((main, ctx) => {
  checkLayout(layoutOf(main), ctx)
})

function checkLayout(layout: Layout, ctx: z.RefinementCtx): void {
  const ids = treesOf(layout).flatMap(collectIds)
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i)
  if (duplicate !== undefined) {
    ctx.addIssue({ code: 'custom', message: `Invalid layout: duplicate id "${duplicate}"` })
  }
  for (const problem of layoutProblems(layout)) {
    ctx.addIssue({ code: 'custom', message: `Invalid layout: ${problem}` })
  }
}

function collectIds(layout: LayoutNode): string[] {
  if (layout.type === 'panel') return [layout.id]
  return [layout.id, ...layout.children.flatMap((child) => collectIds(child.node))]
}
