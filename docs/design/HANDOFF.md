# Agendina redesign: handoff

`brief.md` explains the product, the problems and the constraints. This file records what was decided after it. **Where the two differ, this file and the screens win.**

## What is here

| Path | What it is |
|---|---|
| `light/`, `dark/` | Every screen as a plain HTML page. Open one in a browser; the main links between screens work. |
| `light/components.html`, `dark/components.html` | Colours, type, buttons, fields, rows, cards, pop-ups, focus and error states |
| `light/notes-components.html`, `dark/notes-components.html` | The pieces added for notes and links |
| `tokens.css` | The colour tokens for light and dark |
| `brief.md` | The original brief. The screenshots it mentions are not in the repository |
| `notes-brief.md` | The brief for notes and links. Its screenshots are not included |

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

## Notes and links

`notes-brief.md` explains the feature. The screens are the `notes-*` and `phone-notes-*` pages, plus `notes-components.html`. This section wins where the two differ.

### The header of a note

- First row: where the note is, then "Saved", "Aa" and the "…" menu. Second row: the title and "+ New note here".
- The path lists only the levels above. The note's own name is the title just below, so it is not repeated.
- Titles are never cut; they wrap.
- In a panel narrower than about 480px, "+ New note here", "Saved" and "Aa" move under the title. Decide this by the panel's width, not the window's.
- "Notes" has no path and no "…" menu, because it cannot be moved or deleted.
- A new note shows "Untitled" and "Write something…" as hints, with the cursor in the title.

### Telling notes apart

- **Notes browser**: starts with the path.
- **Pinned note**: a pin and "Pinned" in place of the path.
- **Opened over the pinned note, or in place of a week or day**: the note lies on top of the page it covers. That page's edge stays visible above it and is the way back: "‹ Pinned note", "‹ Week 52", "‹ Saturday". The whole strip is the button.

### A deep path

- When it does not fit, the first and last levels stay and the ones between become "…". That button lists them.
- If it is still too wide, the last level is cut with an ellipsis.

### Note cards

- 176px tall, at least 200px wide, as many across as fit. In a single column a card is only as tall as its content, up to 176px.
- The preview is formatted text, 14/20, and fades only when there is more.
- A note that holds others looks like a small stack and says how many are directly inside.
- No title: "Untitled" in soft ink. No text: "Nothing written yet".

### Links

- Page links are ink with a thin grey underline. Pointed at, the underline is thicker and in ink; focused, the usual green ring.
- Web links look the same with a small arrow after them, because they leave the app.
- A link to a deleted note is soft ink with a dotted underline. Clicking it shows "This note was deleted." beside it.

### Typing `[[`

- Notes come first, then weeks and days. The letters typed are bold. A note shows its place; a week or day shows its dates.
- Arrow keys move, Enter inserts, Esc closes.
- **Changed from the brief:** two ways to create a note are always last, also when something matches, unless a note already has exactly that title:
  - "Create “packing list”" creates it at once. The place is on the right in grey, like the places above it: "in Notes" when writing in a day or week, and the current note when writing in a note, as in "in Links between pages".
  - "Create “packing list”…", with "Choose where" on the right, opens "Where should “packing list” go?", with the tree. The button names the place: "Create in Home".
- Both insert the link and leave the cursor after it. Cancel goes back to the line as it was typed.

### Linked from

- Each entry is one button: the page's title and every line that links here, with the link's words in ink.
- The switch in Settings, General starts on, and applies to phones too.

### Moving and deleting

- "Move to…" shows the tree. The place the note is in now, and the note itself with everything inside it, cannot be chosen. The button names the place: "Move to Home".
- The tree: titles on the left, the open and close arrow on the right. The notes inside an open note hang from one thin line (`--edge`) that starts under its title and curves into the last one. Each level is indented 24px. The selected row starts after the line, so the two never cross.
- Deleting always asks first, also for a note with nothing inside. It counts every level, not only the first. "Keep" has the focus.
- Both commands are in the command palette while the cursor is in a note.

### Layout editor

- "Notes browser" and "Pinned note" are the last two choices in the list of what a page shows, each with one line of explanation.
- "Pinned note" adds a second button beside it that opens the tree. It starts on "Notes", so the panel is never empty.
- If the pinned note is deleted, the panel says "This note was deleted" and has an "Edit layout" button. That opens the editor with the panel selected and "Choose a note" focused.

### Phone

- The accordion of the day and week stays as it is, with Notes added. The order is always Notes, day, week. The open one expands in its place, so with the week open the other two bars are above it, and with Notes open they are below.
- A closed bar shows the page's name: "Notes", "Saturday, Dec 26", "Week 52, Dec 21 – 27". The arrow points to where the page will open.
- Links work as on desktop. The page opens on top of the one the link was tapped in, inside the same part of the accordion, and the covered page's edge is the way back: "‹ Saturday", "‹ Week 52". The other two bars stay where they are.
- "Move to…", choosing where a new note goes, and deleting use the desktop dialogs, resting at the bottom of the screen with 52px rows.
- Each part of the accordion remembers what was open in it. If "Home" was open on top of Saturday, going to Notes and back shows "Home" again, still with "‹ Saturday" to go back. If "Apps" was open in Notes, the Notes bar opens "Apps" again, not the top of "Notes".
- Tapping a day in the week strip while Notes is open opens that day in the accordion. Tapping the week opens the week. The strip marks the chosen day or week, as it does today.
- The ‹ and › arrows of the week strip don't open anything while Notes is open. Notes stays open; the strip and the day and week bars change to the new week.

### Also changed for this

- "Open Notes" is in the command palette, on desktop and phone. It opens in the notes panel, or in place of the page with the cursor.
- Settings, General has the "Linked from" row.
- The phone's day page has the "Notes" bar above it.

### Suggested build order

1. Notes, the tree and the notes browser, with cards and "+ New note here"
2. Links, the `[[` list and opening notes in the right place
3. Linked from and its switch
4. Pinned note and the layout editor
5. Move and delete
6. Phone

## Suggested build order of the redesign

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
