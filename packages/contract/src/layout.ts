import {
  MAX_DRAWER_SIZE,
  MIN_DRAWER_SIZE,
  layoutProblems,
  treesOf,
  upgradeLayout,
  type Layout,
  type LayoutNode,
  type LegacyLayout,
  type LegacyNode,
} from '@agendina/core'
import { z } from 'zod'
import { NoteId } from './notes.ts'

const NotePanelSchema = z.object({
  type: z.literal('note'),
  kind: z.enum(['day', 'week']),
  offset: z.number().int(),
})

const CalendarPanelSchema = z.strictObject({ type: z.literal('calendar') })

const NotesBrowserPanelSchema = z.strictObject({ type: z.literal('notesBrowser') })

const PinnedNotePanelSchema = z.strictObject({ type: z.literal('pinnedNote'), noteKey: NoteId })

const PanelSchema = z.discriminatedUnion('type', [
  NotePanelSchema,
  CalendarPanelSchema,
  NotesBrowserPanelSchema,
  PinnedNotePanelSchema,
])

const LegacyPanelSchema = z.discriminatedUnion('type', [
  NotePanelSchema,
  CalendarPanelSchema,
  z.strictObject({ type: z.literal('weekStrip') }),
])

/** A tree of groups whose leaves show what `panel` accepts. */
function treeSchema<Node>(panel: z.ZodType): z.ZodType<Node> {
  const node: z.ZodType<Node> = z.lazy(() =>
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('panel'), id: z.string().min(1), panel }),
      z.object({ type: z.literal('split'), ...groupFields() }),
      z.object({
        type: z.literal('accordion'),
        ...groupFields(),
        // One that is not a child is ignored (`openChildId`), rather than reset all settings.
        initial: z.string().optional(),
      }),
    ]),
  ) as unknown as z.ZodType<Node>
  const groupFields = () => ({
    id: z.string().min(1),
    direction: z.enum(['row', 'column']),
    children: z.array(z.object({ node, size: z.number().positive() })).min(1),
  })
  return node
}

export const LayoutNodeSchema = treeSchema<LayoutNode>(PanelSchema)

const LegacyNodeSchema = treeSchema<LegacyNode>(LegacyPanelSchema)

function drawerSchema<Node>(node: z.ZodType<Node>) {
  return z.object({
    node,
    size: z.number().min(MIN_DRAWER_SIZE).max(MAX_DRAWER_SIZE),
    closeOnBlur: z.boolean(),
  })
}

const DrawerSchema = drawerSchema(LayoutNodeSchema)

const LayoutShape = z.object({
  weekStrip: z.boolean(),
  main: LayoutNodeSchema,
  drawers: z.strictObject({ left: DrawerSchema.optional(), right: DrawerSchema.optional() }),
})

const LegacyDrawerSchema = drawerSchema(LegacyNodeSchema)

/** What the previous release accepts (`LegacyLayout`). */
const LegacyShape = z.object({
  main: LegacyNodeSchema,
  drawers: z.strictObject({
    top: LegacyDrawerSchema.optional(),
    left: LegacyDrawerSchema.optional(),
    right: LegacyDrawerSchema.optional(),
    bottom: LegacyDrawerSchema.optional(),
  }),
})

/**
 * A layout without the `weekStrip` switch, or a bare tree as saved before drawers, upgraded.
 * Anything else is left as it is, for `LayoutShape` to judge.
 */
function upgraded(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if ('weekStrip' in value && typeof value.weekStrip === 'boolean') return value
  const legacy = LegacyShape.safeParse('type' in value ? { main: value, drawers: {} } : value)
  return legacy.success ? upgradeLayout(legacy.data as LegacyLayout) : value
}

/**
 * A layout from untrusted JSON (e.g. user settings): the week strip switch, a main area and up to
 * one drawer on each side. Layouts stored before the switch are upgraded (`upgradeLayout`), also
 * those a tab still running the previous release saves. Ids must be unique across every area,
 * and the layout must be usable (a page to write in, no page twice, see `layoutProblems`).
 */
export const LayoutSchema: z.ZodType<Layout> = z.preprocess(
  upgraded,
  LayoutShape.superRefine((layout, ctx) => {
    checkLayout(layout as Layout, ctx)
  }),
) as z.ZodType<Layout>

/**
 * The single tree stored before named layouts (the main area alone), as a layout, checked as
 * `LayoutSchema` checks it.
 */
export const MainAreaSchema: z.ZodType<Layout> = LegacyNodeSchema.pipe(
  LayoutSchema as z.ZodType<Layout, LegacyNode>,
)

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
