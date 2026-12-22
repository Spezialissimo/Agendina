# Settings and layout editor overhaul — design

Date: 2026-12-04 · Phase 11 in `docs/plan.md`.

**Partly replaced 2026-12-22** by the redesign in `docs/design/HANDOFF.md`, which wins where the two
differ (Settings is a full page, drawers are left and right only, the week strip is a switch).

A starting point, not a contract: the user will give feedback on every PR, and the look and many
details below are expected to change in review. When they do, the plan's acceptance criteria are
updated; this document records where we started.

## Intent

Settings grew one section at a time into a single scrolling pop-up of boxed sections, and the
layout editor one feature at a time into a screen where every page shows a dozen controls. Rework
both as a whole, under the guiding principle decided when focus mode went: **no bloat**. Features
and settings must earn their place; removing beats adding.

The app is used by its author with the default layout today, but is meant for other people too,
who will build layouts the author would not. So the layout features stay; what goes is how much
of the editor shows at once, and the ways of doing the same thing twice.

## Goals

- Settings: one larger pop-up with a sidebar of categories (in the manner of Obsidian), short
  categories that never need to scroll on a desktop, and a phone version designed for the phone.
- Layout editor: the same abilities (splits, accordions, drawers, neighbour pages, named layouts,
  free editing) with far fewer controls on screen.
- Drawers become places that stay open, toggled by their button or a shortcut.
- One coherent round trip: Settings → layout editor → back to Settings.

## Non-goals

- No change to what a layout can express (beyond dropping `closeOnBlur`'s effect).
- No shortcut editor (Phase 14); the sidebar only leaves room for a Shortcuts category.
- No new presets (Phase 12).
- No change to the phone's top bar (fine as it is, decided 2026-12-04), no phone layout picker.

## Anti-goals

- A Settings that grows a section for every feature again.
- Hiding abilities behind modes or "advanced" toggles to make the editor look smaller.

## Approaches considered (Settings ↔ layouts)

1. **Keep the single pop-up, fix the trip**: the editor returns to Settings; choosing a card lifts
   the backdrop. Small, but Settings stays one long column.
2. **Layouts get their own screen**, Settings only links to it ("Layout: Open planner, Change…"),
   choosing and editing in one full-size view. Fewer places, but a new screen.
3. **Settings with a sidebar of categories** (chosen by the user): a larger pop-up, one category
   at a time; the Layout category keeps the cards as they work today, the active one marked
   _Applied_. Familiar from Obsidian, keeps every setting in one place, scales to Phase 14's
   Shortcuts category without growing a column.

## Settings

- A larger pop-up on the desktop: a sidebar of categories on the left, the chosen category on the
  right. Categories, in this order:
  - **General**: week start and week numbering.
  - **Layout** (desktop only): the layout cards.
  - **Templates**: the day and week template editors, in place.
  - **Your pages**: export.
  - **This server** (admins only): open signup.
- It opens on General, or on the category asked for (e.g. Templates from the palette's "Edit day
  template", Layout when coming back from the layout editor).
- No boxed sections: each category has a title and plain rows (label left, control right, a short
  explanation under the label where needed). Changes apply right away, as today.
- **Layout cards** keep today's behaviour (choose, Edit, Duplicate and edit for a preset, Delete
  with confirmation, New layout). The active card shows an **Applied** chip in a muted green (the
  only colour in an otherwise monochrome UI, so soft green with dark text, legible in both
  themes).
- **Templates** shows the template editor itself, with a way to switch between day and week (tabs
  or side by side: builder's call). Saving, "Save and apply from…", its calendar and the conflict
  flow work as in today's template pop-up, which goes away. Leaving the category or closing
  Settings with unsaved template changes asks before discarding them (my call).
- **Phone**: Settings fills the screen; the sidebar becomes a list of the categories, tapping one
  opens it with a back button (as Obsidian on mobile). No Layout category.
- Escape closes Settings (on the phone, back first returns to the list: builder's call whether
  Escape does that too).

## Settings → layout editor → Settings

- Edit, Duplicate and edit, and New layout close the pop-up and open the editor in place of the
  pages, as today.
- Save and Cancel return to Settings, on the Layout category, so the user sees the card they made
  or changed. The palette's "Edit layout" returns to the pages instead (back to where one came
  from; my call).

## Layout editor

Abilities unchanged; controls reduced:

- **Select a page to see its controls.** Clicking (or tabbing to) a page selects it; only the
  selected page shows its "Shows" list, "Remove from layout", the "+" on its four sides and its
  move arrows. The other pages are plain labelled sheets. One page is selected when the editor
  opens (the selected day, or the first page).
- **Moving**: by dragging, as today; the arrows (in the selected page's toolbar, or its edges) are
  the keyboard alternative, no longer on every page.
- **Arrange pages** (side by side, stacked, the two accordions) shows only for the group holding
  the selected page.
- **Placeholders look like pages**: the paper, border and title of the planner's pages, so the
  editor reads as the journal being rearranged.
- **Header on one line**: Name on the left, Cancel and Save layout on the right.
- **Drawers**: the four faint "+" on the frame's edges stay. A drawer's bar (its title, Remove)
  shows only when a page inside it is selected. No "Close when focus leaves it".
- Accessibility: the selected page's controls are reachable by keyboard; selection follows focus.

## Drawers stay open

- A drawer no longer closes when focus leaves it; it stays as the user left it until toggled by
  its edge button, ⌘\\ or a per-edge command. Picking a day inside a drawer no longer closes it
  (the Phase 10 rule goes). Navigating to a page in a closed drawer still opens it.
- **⌘\\** toggles the drawers: if any is open it closes them all; otherwise it reopens those open
  last, or all of them the first time. The palette lists it ("Toggle drawers") and four
  commands without default keys ("Toggle top/left/right/bottom drawer"), bindable through the
  stored keymap until Phase 14 gives them a UI.
- Which drawers are open is remembered per layout **on this device** (local storage), not in the
  synced settings: opening a drawer here does not open it on the phone or another desktop, and
  toggling writes no settings. Without a stored state, drawers start closed, as today.
- Contract (ADR 0012): `closeOnBlur` stays accepted in stored and sent layouts and is ignored. The
  previous release requires it, so the new code keeps writing it (`false`) for one release; a
  release later it becomes optional and is no longer written.

## Calls made after the builder check (mine)

- **Template drafts**: the day and week drafts are both kept while Settings is open, each with its
  own unsaved state; switching between them is not leaving. The palette's "Edit day template" and
  "Edit week template" open Settings on Templates, on that template.
- **Drawer state in local storage**: a map from layout id to its open edges, plus the edges that
  were open before ⌘\\ closed them all (so ⌘\\ after a reload reopens them). Preset ids are stable;
  Duplicate and edit makes a new id, whose drawers start closed. Unknown layouts and edges are
  ignored, so deleting a layout or a drawer needs no clean-up.
- **⌘\\** is free: CodeMirror binds only ⌘⌥\\ (not changed). The drawer commands are offered only
  when the active layout has drawers, so on the phone (Phone journal has none) they do nothing and
  the palette does not list them.
- **Tests**: the tests asserting that a close-on-blur drawer closes (unit, browser, editor, E2E)
  describe a behaviour the user decided to drop; they are replaced by tests that the drawer stays
  open, not deleted. ADR 0005 gets a refinement for drawers that stay open, ADR 0007 for ⌘\\, in
  the PR that changes the behaviour.

## PRs (one topic each, from main, in this order)

1. **Docs**: this design and the Phase 11 acceptance criteria in `docs/plan.md`. The ADR 0005 and
   0007 notes come with PR 2, once its behaviour is settled in review.
2. **Drawers stay open**: no close on blur, the checkbox gone, contract compatibility, ⌘\\ and the
   per-edge commands, open drawers remembered per device.
3. **Settings with a sidebar**: categories, plain rows, the phone list, the Applied chip, the editor
   returning to the Layout category.
4. **Templates in Settings**: the template editor in its category; the template pop-up goes.
5. **A quieter layout editor**: select a page to see its controls, pages that look like pages, the
   header on one line, drawer bars only when selected.

## Left to the builder

- Sidebar width, pop-up size, the exact row styling and the chip's shade.
- Day/week switch in the Templates category (tabs or side by side).
- Where the selected page's arrows sit (toolbar or edges).
- Test layering per CLAUDE.md; E2E journeys updated for the new Settings.
