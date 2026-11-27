# Drawers and accordions — design

Date: 2026-11-27 · Replaces Phase 9 PR 2 ("collapsible panels") in `docs/plan.md`.

## Intent

Two ways to keep pages at hand without showing them all the time, both part of a layout
(ADR 0005), so they work on the desktop and are what the phone view (Phase 10) is built from:

1. **Accordion**: a group of panels of which exactly one is open. The others show as thin title
   bars; clicking a bar opens that panel and closes the one that was open. Mainly for the phone,
   where one page fills the screen, but usable anywhere in a desktop layout.
2. **Drawer**: an area on an edge of the screen (top, bottom, left, right), hidden behind a »
   button until clicked. It then slides in and **pushes** the other pages to make room (not an
   overlay), until it is closed again.

The per-panel "collapsible" property in the Phase 9 acceptance criteria is dropped: these two
replace it.

## Goals

- Any panel type (day page, week page, calendar, week strip) can be in an accordion or a drawer.
- Both are set up in the layout editor, like the rest of a layout.
- The phone layout is an ordinary layout with nothing fixed: the user decides where the week strip
  goes, or leaves it out, as on the desktop.

## Non-goals and anti-goals

- No overlays or floating panels: a drawer always takes its room from the other pages.
- No special-cased phone chrome (no always-visible footer the user cannot remove).
- Not a general window manager: no free placement, no tabs, no nested drawers.

## Accordion

- A third kind of arrangement in the layout tree, beside side-by-side (`row`) and stacked
  (`column`) splits. In the editor, a group of panels can be turned into an accordion ("Add
  accordion" or as a direction choice; exact control left to the builder).
- An accordion can be stacked (horizontal title bars, one above the other) or side by side
  (vertical title bars). Its children can be panels or splits.
- Exactly one child is open; the open child fills the accordion's room, minus the bars. The bars
  keep the children's order; the open child shows in its own place among them.
- A closed child shows a thin bar with its title (the same title the page shows today, e.g.
  "Week 48", "Today · Fri 27 Nov", "Calendar"). Clicking the bar opens it.
- Accordions can be placed anywhere in a layout, including inside another split or a drawer.

## Drawer

- A layout has up to four drawers, one per edge. Each drawer holds its own tree, arranged exactly
  like the main area (panels, splits, accordions), and has its own size (its share of the screen
  along its axis, resizable like a splitter and saved like split sizes).
- Closed, a drawer is only a thin strip on its edge with a » button (pointing inwards). Clicking it
  slides the whole drawer in, with the same glide as other layout changes (none if the system asks
  for reduced motion), and the main area shrinks to make room. Its button then closes it.
- Per drawer, a setting chosen in the layout editor: **close when focus leaves it** or **stay open**
  until its button is clicked.
- The main area must still hold at least one panel (any type); a layout cannot be all drawers.
- The selected pages (offset 0) may be in a closed accordion child or a drawer, on any screen:
  no page is required to stay visible (decided 2026-11-27). A navigation reveals them anyway.

## State and navigation

- On load, drawers start closed.
- On load, each accordion opens the child that was open last time **on this device** (stored in
  the browser, not in the settings: a phone and a laptop want different things open). If none is
  stored, or the stored one no longer exists, the first child opens. _(Builder's call where the
  phone and the desktop share a layout id.)_
- A navigation (choosing a day, jumping to today, the week arrows) reveals its target page even
  when it does not move the cursor (touch navigations keep the keyboard down,
  `PageFocus.mayMoveFocus()`): its accordion switches to it and its drawer slides in. The target is
  the page the cursor would go to (`focusTarget`: the selected page of the kind the user was writing
  in). _(My call: otherwise tapping a day on the phone would not show it.)_
- ⌃⇧H/J/K/L (ADR 0007) can reach a closed page and open it: for `pageInDirection`, a closed
  accordion child sits where its title bar is, and a closed drawer at its edge strip (its pages
  laid out as if open, on the far side of the strip). _(My call: on a phone that is one accordion,
  the shortcuts would otherwise reach nothing.)_

## Rules that stay

- Every page appears at most once in the layout, drawers included, so a note never has two
  editors. There is at least one selected page (offset 0), at most one per kind, as today
  (`layoutProblems`).
- `LayoutSchema` validates the whole layout, drawers and accordions included; the editor offers no
  change that breaks it.

## Rule that goes

- The six-panel limit (`MAX_PANELS`, the `too-many-panels` problem, the editor's add button
  disabled at the limit) is removed, on screen and in total: users are trusted not to build
  layouts too crowded to write in (decided 2026-11-27). Stored settings stay bounded by the
  server's 4 MB body limit. Arrays sized by `MAX_PANELS` (the `Sizes` schema in
  `packages/contract/src/settings.ts`) need another bound or none. A previous release rejects a
  layout with more than six panels and falls back to its default layout during a rollout, as above.

## Constraints

- Layouts are data in `packages/core` (ADR 0005); accordion and drawer operations are pure functions
  there (`layoutEdit.ts`), with tests. The stored shape is the builder's call, but it must be one
  `LayoutSchema` validates.
- Deploys (ADR 0012): a previous release that cannot read a layout with accordions or drawers falls
  back to its default layout for the minutes of a rollout, as was accepted for the calendar and the
  week strip. The single legacy `layout` setting is still filled with the active desktop layout.
- Product guardrails (CLAUDE.md): no rewrite of note text, no server feature reading note content.
- ADR 0005 gets a refinement section for each PR.

## PRs, in order

1. **Accordions**: the tree node, resolver, schema, editor controls, rendering, the per-device
   open child, and navigation opening a closed child.
2. **Drawers**: the four edge areas, their size and close setting, editor controls, the slide-in,
   and navigation opening a drawer.

Phase 10 (mobile view and PWA) then builds on both.

## Left to the builder

- How the tree represents an accordion and the drawers, and how the editor shows them.
- Bar thickness, the » button's look, the slide animation's timing.
- Test layering per CLAUDE.md (core functions, browser tests for clicks and focus, app tests, E2E).
