# Accordions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** A layout can hold accordions (a group of panels with exactly one open, the others thin
title bars), and the six-panel limit is gone. PR 1 of the drawers-and-accordions design.

**Architecture:** A third layout node type, `accordion`, beside `panel` and `split`, shaped like
a split so tree code treats both as groups. Which child is open is device state
(`localStorage`), never stored in settings; pure functions in `core` decide what opens on a
navigation or a page move. The web renders an accordion as bars plus the open child.

**Tech Stack:** TypeScript, Zod (contract), React, Vitest (+ fast-check in core), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-drawers-and-accordions-design.md`

## Global Constraints

- Read `CLAUDE.md` first: test-driven, `pnpm check` must pass, `pnpm e2e` for UI changes;
  Prettier (no semicolons, single quotes, width 100); relative imports with `.ts`/`.tsx`.
- Every page appears at most once in a layout; at least one selected page (offset 0), at most one
  per kind (`layoutProblems`, unchanged apart from the limit).
- No limit on the number of panels, on screen or in total (decided 2026-11-27).
- Which child is open is per device, in the browser, never in the settings. Unknown or missing:
  the first child opens.
- A navigation reveals its target page (`focusTarget`) even when it does not move the cursor
  (touch). ⌃⇧H/J/K/L can reach a closed child and open it.
- Deploys (ADR 0012): a previous release cannot read a layout with an accordion and falls back to
  its default layout during a rollout, as accepted for the calendar. Do not add accordions to
  `OPEN_PLANNER`.
- Never delete or weaken a test to make it pass; the tests about `MAX_PANELS` are removed in
  Task 1 because the rule they pin is removed by decision, and the commit says so.

## Review Focus

1. Switching the open child while text typed in the closed one is not saved yet: the text must
   reach the server (the editor saves on unmount). Test in Task 5.
2. The stored open child no longer exists (layout edited, child removed, another layout active) or
   the stored JSON is corrupt or `localStorage` throws: the first child opens, nothing crashes.
   Tests in Tasks 3 and 4.
3. An accordion left with one child after a page is deleted or moved out of it: it is replaced by
   that child, like a split. Test in Task 2.
4. Layouts without accordions behave exactly as before: page moves, navigation focus and resizing
   are unchanged. Existing tests stay green; a property test in Task 3 checks `pageInDirection`
   with and without the open state agree on accordion-free layouts.
5. A touch navigation to a day whose selected page is in a closed child: the child opens, the
   cursor does not move (no on-screen keyboard). Test in Task 6.

---

### Task 1: Remove the six-panel limit

**Files:**

- Modify: `packages/core/src/layoutEdit.ts` (drop `MAX_PANELS`, `'too-many-panels'`, `pageCount`
  if nothing else uses it), `packages/core/src/index.ts` if it re-exports them
- Modify: `packages/contract/src/settings.ts:43` (`Sizes`: `.min(1)` with no `.max`)
- Modify: `apps/web/src/planner/LayoutEditor.tsx:386` (`canAdd` is always true; drop the prop use)
- Test: `packages/core/src/layoutEdit.test.ts:131-166`, `apps/web/src/planner/layoutEditor.test.tsx:621-637`,
  `packages/contract/src/settings.test.ts`

**Interfaces:**

- Produces: `LayoutProblem = 'no-editable-page' | 'duplicate-page'`.

- [ ] **Step 1: Replace the limit tests with the new rule**

In `layoutEdit.test.ts`, replace `allows at most … pages` and `allows the week strip besides …`
with:

```ts
it('allows any number of pages', () => {
  // A row of 12 day pages, offsets 0–11, built like the `days` helper of the removed test.
  const days = split(
    'r',
    'row',
    ...Array.from({ length: 12 }, (_, i): [Layout, number] => [note(`d${String(i)}`, 'day', i), 1]),
  )
  expect(layoutProblems(days)).toEqual([])
})
```

In `layoutEditor.test.tsx`, replace `stops adding pages at …` with
`it('keeps adding pages past six')`: add pages with "Add page on the right" until there are 7
panels; assert 7 `group`s named `/panel$/` and that the add buttons are still enabled.

In `settings.test.ts`, add `it('accepts preset sizes for a split of more than six pages')`:
`UserSettings.parse` with `layouts.presetSizes: { 'open-planner': { pages: [0.125, …8 values] } }`
succeeds.

- [ ] **Step 2: Run them, expect failures** — `pnpm vitest run --project core --project contract --project web -t "six|any number|more than six"`: core fails with `['too-many-panels']`, the editor test finds disabled buttons, the settings test fails on `max`.

- [ ] **Step 3: Remove the limit** (files above). Run `pnpm typecheck` to find every remaining
      use of `MAX_PANELS`/`pageCount` and drop it.

- [ ] **Step 4: Run** `pnpm check` — PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat: no limit on the pages of a layout

The six-page limit and its tests go: users are trusted with crowded layouts
(drawers-and-accordions design, decided 2026-11-27)."
```

### Task 2: The accordion node in core and the contract

**Files:**

- Modify: `packages/core/src/layout.ts` (types, `resolveLayout`, `selectedNote`, `collectSplitIds`)
- Modify: `packages/core/src/layoutEdit.ts` (group-aware tree operations, `arrangeGroup`)
- Modify: `packages/core/src/layouts.ts:195-235` (`sizesOf`, `sameLayout`)
- Modify: `packages/contract/src/layout.ts` (schema, `collectIds`)
- Modify: `apps/web/src/planner/pageFocus.ts:27` (`selectedViews` walks accordions)
- Test: `packages/core/src/layout.test.ts`, `packages/core/src/layoutEdit.test.ts`,
  `packages/core/src/layouts.test.ts`, `packages/contract/src/layout.test.ts`

**Interfaces:**

- Produces (in `layout.ts`, exported from `@agendina/core`):

```ts
/** Panels of which one is open at a time; the others show as title bars. Sizes are kept only so
 * that turning it back into a split restores them. */
export interface AccordionNode {
  type: 'accordion'
  id: string
  /** 'column': bars one above the other; 'row': bars side by side (vertical). */
  direction: 'row' | 'column'
  children: { node: Layout; size: number }[]
}
export type GroupNode = SplitNode | AccordionNode
export type Layout = PanelNode | GroupNode
// ResolvedLayout gains:
//  | { type: 'accordion'; id: string; direction: 'row' | 'column';
//      children: { node: ResolvedLayout; size: number }[] }
```

- Produces (in `layoutEdit.ts`), replacing `setSplitDirection`:

```ts
export interface Arrangement {
  type: GroupNode['type']
  direction: 'row' | 'column'
}
/** Returns a copy of `layout` where group `groupId` is laid out as `arrangement`; its id,
 * children and sizes are kept. Throws when there is no such group. */
export function arrangeGroup(layout: Layout, groupId: string, arrangement: Arrangement): Layout
```

- [ ] **Step 1: Write the failing tests**

`layout.test.ts`:

- `it('resolves the pages inside an accordion')`: an accordion `acc` (column) of `note(day,0)`
  and `note(week,0)` resolves to `{ type: 'accordion', id: 'acc', direction: 'column', children }`
  with the two note views; `selectedNote(resolved, 'week')` finds the week.
- `it('has no splitter sizes to set in an accordion')`: `setSplitSizes(layout, 'acc', [0.5, 0.5])`
  throws `Layout has no split "acc"`.

`layoutEdit.test.ts`:

- `it('finds the pages inside accordions')`: `panelsOf` lists panels in an accordion in order;
  `layoutProblems` reports `duplicate-page` when the same page is in an accordion and outside it.
- `it('turns a split into an accordion and back, keeping its sizes')`: `arrangeGroup(OPEN_PLANNER,
'pages', { type: 'accordion', direction: 'column' })` gives an accordion `pages` with sizes
  `[0.45, 0.55]`; arranging it back as a `row` split equals `OPEN_PLANNER`.
- `it('replaces an accordion left with one page by that page')`: `removePanel` on one of the two
  children of an accordion leaves the other panel in its place.
- `it('adds a page to an accordion along its direction')`: `addPanel(layout, 'day', 'bottom')` on a
  column accordion of two panels gives an accordion of three; `'right'` wraps the day in a new
  row split inside the accordion.
- `it('moves a page out of an accordion')`: `shiftPanel` past the accordion's edge, and `movePanel`
  into another split, both keep the accordion valid (`layoutProblems` is `[]`).

`layouts.test.ts`:

- `it('tells a split from an accordion with the same pages')`: an edited layout that only turned a
  split into an accordion is saved as a change (whichever exported function uses `sameLayout`
  today, e.g. `saveEditedLayout` or `adoptLegacyLayout`, does not treat them as the same).

`contract/layout.test.ts`:

- `it('accepts an accordion')` and `it('rejects duplicate ids across an accordion')`.

- [ ] **Step 2: Run** `pnpm vitest run --project core --project contract` — new tests FAIL
      (type errors or unknown `type: 'accordion'`).

- [ ] **Step 3: Implement**
  - `layout.ts`: the types above; `resolveLayout`/`selectedNote` handle groups generically
    (anything with `children`); `collectSplitIds` keeps only `type === 'split'`, so sizes are set on
    splits alone.
  - `layoutEdit.ts`: the helpers that take `SplitNode` (`pathTo`, `splitsIn`, `replaceSplit`,
    `insertNextTo`, `removePanel`, `shiftPanel`) take `GroupNode` and keep the group's `type`;
    `withMinimumSizes` returns an accordion unchanged; `idsOf` handles groups. `arrangeGroup`
    replaces `setSplitDirection` (update its callers and tests).
  - `layouts.ts`: `sizesOf` records splits only; `sameLayout` compares `type` too.
  - `contract/layout.ts`: a third `discriminatedUnion` member with `type: z.literal('accordion')`,
    same fields as the split; `collectIds` walks it.
  - `pageFocus.ts`: `selectedViews` walks any group.

- [ ] **Step 4: Run** `pnpm check` — PASS.

- [ ] **Step 5: Commit** `feat: an accordion node in the layout tree`

### Task 3: What is open: device state and pure decisions

**Files:**

- Create: `packages/core/src/accordions.ts`, `packages/core/src/accordions.test.ts`
- Modify: `packages/core/src/pageMoves.ts`, `packages/core/src/pageMoves.test.ts`,
  `packages/core/src/index.ts`

**Interfaces:**

- Consumes: `AccordionNode`, `ResolvedLayout` (Task 2).
- Produces:

```ts
/** Accordion id → id of its open child. Ids that no longer exist are ignored. */
export type OpenChildren = Readonly<Record<string, string>>
/** The id of the open child: the stored one if it still is a child, else the first. */
export function openChildId(
  accordion: { id: string; children: { node: { id: string } }[] },
  open: OpenChildren,
): string
/** `open` changed so that `page` is in an open child of every accordion around it; `open` itself
 * (same object) when nothing needs to change or the layout does not show the page. */
export function revealPage(
  layout: ResolvedLayout,
  page: Pick<NoteView, 'kind' | 'key'>,
  open: OpenChildren,
): OpenChildren
/** Share of an accordion's length a closed child's bar takes, for page moves only. */
export const CLOSED_BAR_SHARE: number // 0.05, at most 1 / (2 × children) for many children
```

- `pageInDirection(layout, from, direction, open: OpenChildren = {})`: a closed accordion child
  is placed in its bar (`CLOSED_BAR_SHARE` of the accordion along its direction, its pages laid
  out inside that strip as usual); the open child takes the rest. A page in a closed child can be
  the result.

- [ ] **Step 1: Write the failing tests** (`accordions.test.ts`)
  - `it('opens the first child when none is stored')` and
    `it('opens the first child when the stored one is gone')` (stored id not among the children).
  - `it('opens the child holding the page, in every accordion around it')`: nested accordions;
    the result maps both accordion ids to the children on the path to the page.
  - `it('changes nothing when the page is already open')`: returns the same object (`toBe`).
  - `it('changes nothing for a page the layout does not show')`.
  - Property (fast-check): for random layouts built from the existing test arbitraries plus
    accordions, and any shown page, every accordion on the path to the page has
    `openChildId(acc, revealPage(...)) === ` the child containing it.

  `pageMoves.test.ts`:
  - `it('reaches a page in a closed child of an accordion')`: a row split of the selected day and a
    column accordion of `week(0)` (open) and `day(1)` (closed); from the day, `'right'` gives the
    week; from the week, `'down'` gives day +1.
  - `it('moves between children of a side-by-side accordion')`: a row accordion of day 0 (open)
    and day 1 (closed): `'right'` from day 0 gives day 1.
  - Property: on layouts without accordions, `pageInDirection` with `{}` equals the result with
    any `open` map.

- [ ] **Step 2: Run** `pnpm vitest run --project core` — FAIL (missing module / wrong page).

- [ ] **Step 3: Implement** `accordions.ts` and the `placePages` change in `pageMoves.ts`
      (accordion branch: `CLOSED_BAR_SHARE = Math.min(0.05, 1 / (2 * children.length))` for each
      closed child, the open child the rest, in children order). Export from `index.ts`.

- [ ] **Step 4: Run** `pnpm vitest run --project core` — PASS.

- [ ] **Step 5: Commit** `feat: which accordion child is open, and page moves into closed ones`

### Task 4: Accordions on screen and in Settings' miniatures

**Files:**

- Create: `apps/web/src/planner/openChildren.ts` (device store),
  `apps/web/src/planner/AccordionView.tsx`, `apps/web/src/planner/accordion.test.tsx`
- Modify: `apps/web/src/planner/LayoutView.tsx`, `apps/web/src/planner/PlannerPage.tsx`,
  `apps/web/src/settings/LayoutPreview.tsx`, the planner stylesheet (wherever `.split` lives)

**Interfaces:**

- Consumes: `openChildId`, `OpenChildren` (Task 3).
- Produces (`openChildren.ts`, same pattern as `textSize.ts`: try/catch around `localStorage`, an
  in-memory fallback, `useSyncExternalStore`):

```ts
// localStorage key 'agendina.accordions': { [layoutId]: OpenChildren }, validated with Zod;
// anything invalid reads as {}.
export function readOpenChildren(layoutId: string): OpenChildren
export function writeOpenChildren(layoutId: string, open: OpenChildren): void
export function useOpenChildren(layoutId: string): OpenChildren
export function forgetUnsavedOpenChildren(): void // for tests, like forgetUnsavedTextSizes
```

- `LayoutView` takes `open: OpenChildren` and `onOpen: (accordionId: string, childId: string) =>
void`; `PlannerPage` passes `useOpenChildren(active.id)` and a writer.
- `AccordionView`: a `div.accordion.accordion-{direction}`; each closed child is a
  `<button class="accordion-bar" aria-expanded="false">` with the child's title; the open child
  renders in its place in children order (no bar). Titles: a note page uses `pageLabel` from
  `weeks.ts`; the calendar "Calendar"; the week strip "Week strip"; a group joins its panels'
  titles with " · ". Row accordions write bar text vertically (`writing-mode: vertical-rl`).
- `LayoutPreview` draws an accordion as its bars and the first child.

- [ ] **Step 1: Write the failing tests** (`accordion.test.tsx`, app rendered against the real
      server like `pageMoves.test.tsx`, layout from `settingsWithLayout`, today Monday 26 Oct 2026)
  - `it('shows the first page of an accordion and a bar for each other page')`: column accordion
    of day 0 and week 0 → one textbox (the day), one button `Week 44…` (`pageLabel` text) with
    `aria-expanded="false"`.
  - `it('opens a page from its bar and closes the open one')`: click the week bar → the week's
    textbox shows, the day's is gone, a bar for the day appears.
  - `it('remembers the open page on this device after a reload')`: open the week, unmount,
    render again → the week is open.
  - `it('opens the first page when the stored one is gone or unreadable')`: `localStorage` set to
    `'not json'`, and separately to an unknown child id → the first child opens.
  - `it('shows an accordion as bars in the layout miniature')`: Settings' card for the layout has
    the bar labels.

- [ ] **Step 2: Run** `pnpm vitest run --project web accordion` — FAIL.

- [ ] **Step 3: Implement** the files above.

- [ ] **Step 4: Run** `pnpm vitest run --project web` — PASS.

- [ ] **Step 5: Commit** `feat: accordions show one page and a bar for each other one`

### Task 5: Arranging accordions in the layout editor

**Files:**

- Modify: `apps/web/src/planner/LayoutEditor.tsx:349-372` (`Node`)
- Test: `apps/web/src/planner/layoutEditor.test.tsx`, `apps/web/src/planner/accordion.test.tsx`

**Interfaces:**

- Consumes: `arrangeGroup`, `Arrangement` (Task 2).

The "Arrange pages" select of a group gets four options: "Side by side", "Stacked", "One at a
time, stacked" (`accordion`/`column`), "One at a time, side by side" (`accordion`/`row`). In the
editor an accordion shows all its children as placeholders, like a split, without splitters.

- [ ] **Step 1: Write the failing tests**
  - `layoutEditor.test.tsx`: `it('turns a group into an accordion')`: choose "One at a time,
    stacked" for Open planner's pages group, save → the planner shows one page and one bar; the
    saved custom layout has `type: 'accordion'`.
  - `layoutEditor.test.tsx`: `it('adds and removes pages in an accordion')`: add a page below a
    page of a stacked accordion → three placeholders, no separator inside it; delete two →
    no accordion left in the saved layout.
  - `accordion.test.tsx`: `it('saves what was typed before switching to another page')`: type in
    the open day, click the week bar right away, then poll the API (`api.getNote`) until the text is
    saved.

- [ ] **Step 2: Run** them — FAIL.

- [ ] **Step 3: Implement** the select and the separator-less rendering (a `SplitView` prop
      `resizable={false}`, or render children in a plain flex box).

- [ ] **Step 4: Run** `pnpm vitest run --project web` — PASS.

- [ ] **Step 5: Commit** `feat: accordions in the layout editor`

### Task 6: Navigation and page moves open closed pages

**Files:**

- Modify: `apps/web/src/planner/PlannerPage.tsx` (`focusAfterNavigation`, `moveToPage`)
- Test: `apps/web/src/planner/accordion.test.tsx`

**Interfaces:**

- Consumes: `revealPage`, `pageInDirection(…, open)` (Task 3), `readOpenChildren`,
  `writeOpenChildren` (Task 4).

`focusAfterNavigation(day, side)`: resolve the layout for `day`, take `focusTarget`, write
`revealPage(resolved, target, readOpenChildren(active.id))` (always), and request focus only when
`pageFocus.mayMoveFocus()`. `moveToPage(direction)`: pass `readOpenChildren(active.id)` to
`pageInDirection`, reveal the result, then request focus as today. Read the open state at call
time (not from render), like `useCurrentDay`.

- [ ] **Step 1: Write the failing tests** (`accordion.test.tsx`)
  - `it('opens the selected day a shortcut goes to')`: column accordion of week 0 (first, so
    open) and day 0 (closed); no editor focused yet, so the side is the day; press the next-day
    shortcut (`NEXT_DAY` as in `pageMoves.test.tsx`) → Tuesday's day page is open and focused.
  - `it('opens the page a touch navigation goes to, without moving the cursor')`: same layout,
    week open; a touch `pointerdown` then a click on the week strip's Tuesday (add the strip
    outside the accordion) → Tuesday's day page is open and no editor has focus.
  - `it('⌃⇧J moves into a closed page and opens it')`: row split of a day 0 and a column
    accordion of week 0 (open) and day +1 (closed); cursor in the week; `DOWN` → day +1 is open
    and focused.

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement** as described.

- [ ] **Step 4: Run** `pnpm check` — PASS.

- [ ] **Step 5: Commit** `feat: navigating opens the page in its accordion`

### Task 7: End to end, ADR and plan

**Files:**

- Modify: `e2e/layout.spec.ts`, `docs/adr/0005-layout.md`, `docs/plan.md` (Phase 9)

- [ ] **Step 1: Write the E2E journey** in `e2e/layout.spec.ts`, signed in with its own account
      (`enterAs`): edit the layout, set the pages group to "One at a time, stacked", save; type in
      the day; click the week's bar; type in the week; reload; the week is still open; both texts are
      on the server (`savedOnServer`).

- [ ] **Step 2: Run** `pnpm e2e` — PASS in Chromium, Firefox and WebKit.

- [ ] **Step 3: Docs**
  - ADR 0005: a "Refinement (accordions, 2026-11)" section: the node type and why a new type
    rather than a flag on splits (a previous release would drop an unknown flag and could save
    the layout back without it; an unknown type makes it fall back instead), open state per device,
    reveal on navigation, page moves through bars, the six-panel limit removed. Update "Still to
    come".
  - `docs/plan.md` Phase 9: replace the collapsible-panel criteria with a pointer to the design
    doc; mark accordions done, drawers next.

- [ ] **Step 4: Run** `pnpm check` — PASS.

- [ ] **Step 5: Commit** `docs: accordions in ADR 0005 and the plan`
