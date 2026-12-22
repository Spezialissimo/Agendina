# Agendina redesign: handoff

`brief.md` explains the product, the problems and the constraints. This file records what was decided after it. **Where the two differ, this file and the screens win.**

## What is here

| Path | What it is |
|---|---|
| `light/`, `dark/` | Every screen as a plain HTML page. Open one in a browser; the main links between screens work. |
| `light/components.html`, `dark/components.html` | Colours, type, buttons, fields, rows, cards, pop-ups, focus and error states |
| `tokens.css` | The colour tokens for light and dark |
| `brief.md` | The original brief. The screenshots it mentions are not in the repository |

The screens are a reference for look, sizes and wording. Rebuild them as React components with plain CSS; do not paste the markup in. Desktop screens are drawn at 1440 × 900 and phone screens at 393 × 852. The real app must adapt to other sizes.

The pages load Inter and Source Serif 4 from Google Fonts only so they can be previewed. The app must bundle both fonts.

## Changes from the brief

- **Settings is a full page**, not a pop-up. "Back to planner" is at the top, categories are on the left. Leave room for a Shortcuts category.
- **There are no top or bottom drawers.** Drawers go on the left and right only, at most one on each side.
- **The week strip has its own spot at the top**, switched on or off for each layout. It is no longer something a page can show.
- Existing layouts that break these rules need a migration. How to do it is left to the implementer.

## Decisions by area

### Planner

- The app name, week strip, Today, the calendar button and Settings share one 56px top bar.
- With the week strip off, the rest of the top bar stays.
- "Saved" and "Aa" show only on the page being written in.
- A closed drawer is a visible strip that names the pages inside it.
- Sign out is in Settings, not the top bar.

### Settings

- The layout in use is marked "Applied". Every action on a layout card is always visible.
- "Open planner" is built in. It can only be duplicated and edited.
- Deleting a layout is confirmed on its own card. "Keep" has the focus.
- Templates are edited in place, with a Day/Week switch. "Save and apply from week 52" has a calendar to choose another week.
- Leaving a changed template without saving asks first.
- "Your pages" and "This server" have no screens of their own. Build them from the rows on the component sheet.

### Layout editor

- Only the selected page shows controls: move, what it shows, remove, and add a page on each side.
- The arrangement choices appear only for the group that holds the selected page.
- "Remove drawer" appears only when a page inside that drawer is selected.
- Removing a page never deletes anything written, so it is not shown in red.
- Dragging has a keyboard alternative: press Move, then use the arrow keys. Esc cancels.
- Save and Cancel both return to Settings, on Layout.

### Conflict

- The page stays formatted; no raw markdown.
- The choice appears where the lines differ, with the differing words highlighted.
- "Keep both" is preselected, so nothing is lost by default.
- The bar at the bottom counts the choices left on the page.

### Sign-in, first run and offline

- A failed sign-in shows one message for both fields, so it does not reveal which was wrong.
- An error is shown with an icon, text and a border, never by colour alone.
- Sign-in is drawn with account creation closed. When an admin opens it, add a "Create an account" link that leads to the first-run form.

### Command palette and calendar

- The palette lists the commands visible in the brief's screenshots. Any others use the same row style, and the list scrolls.
- On the phone, the palette opens from the "…" button. It leaves out shortcuts and the commands for moving between pages.
- The selected day is filled. Today has a green dot when another day is selected.

## Suggested build order

1. Tokens, fonts and basic components
2. Planner and top bar, with drawers and accordions
3. Settings, then Templates inside it
4. Layout editor, with the migration of existing layouts
5. Conflict, sign-in, first run, offline, command palette and calendar

Build the phone and dark versions within each step.

## Check before calling a step done

- It matches the screen in light and dark.
- Everything works by keyboard, with visible focus.
- Text contrast is at least 4.5:1.
- Phone targets are at least 44px. The arrows beside the phone's week strip are drawn 32px wide, so extend their touch area.
- Longer words from other languages do not break the layout.
