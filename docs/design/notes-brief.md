# Agendina: notes and links, design brief

## What I'm asking for

Design a new feature inside the existing Agendina design: **notes that belong to no day or week**, kept in a tree, and **links between pages**.

This is an addition, not a redesign. Colours, type, controls and the top bar are settled: follow the attached tokens, component sheet and planner screen. Please deliver the screens listed at the end, and a handoff like the last one (what was decided, area by area).

The screenshots come from a rough clickable mockup with invented content. They settle **how it works**; how it looks is yours to improve.

## Why

Agendina is a planner and journal that should feel **as close as possible to a paper journal, with infinitely many digital pages**. Today every page is a day or a week. Things with no date, such as feature ideas for an app, have no home, so I copy them from one week to the next so as not to lose them.

Success is never copying them again: they have one place, and can stay in view beside the week.

**Principle: no bloat.** Every control must earn its place, and removing beats adding.

## What a note is

- A title and markdown text, formatted as you type and saved by itself, like every page.
- **Any note can hold other notes.** There are no folders: a note becomes a "directory" when a first note is put inside it.
- The tree starts at a note called **"Notes"**. Its title and text can be edited too.
- From top to bottom, a note shows: its title, its text, the notes inside it, and what links to it.

## Decided

### The page of a note (01, 02, 03)

- **Notes inside** are a grid of cards **under the text**. The page scrolls as one.
- A card shows the title, a preview of the formatted text that fades out, and how many notes it holds, if any. Clicking it opens the note.
- A note with nothing inside shows no grid.
- **One button creates notes: "+ New note here"**, with the same words everywhere. The new note goes inside the one on show and opens with the cursor in its title. No second button, no card in the grid and no pop-up.

### Two new panels for layouts

A layout is a set of panels the user arranges (a day, a week, a calendar). There are two new kinds:

- **Notes browser** (01, 02): shows any note, with its path on top (Notes › Apps › Agendina) to move around the tree. Browsing never changes the layout.
- **Pinned note** (04): always shows one note, chosen in the layout editor.

### Where a note opens

1. Already on screen: the cursor goes there. Nothing else moves and nothing is highlighted.
2. Otherwise, in the notes panel: the browser if there is one, or else the pinned panel, with "‹ Pinned note" to go back (05).
3. In a layout with neither panel, in the page it was opened from, with "‹ Week 52" or "‹ Saturday" to go back (06, 07).

A note never opens as a full page or in a pop-up.

### Links

- Typing `[[` opens a list that narrows as you type: notes (with where they sit in the tree), days and weeks. Enter inserts the link. If nothing matches, the last option creates that note.
- A link shows the words the user wrote, even after the note is renamed.
- Web links become clickable too, and open in a new tab.
- A click on a link opens it. On the line being edited the raw markdown shows, so there a click places the cursor and ⌘-click opens the link.
- The words of a link to a deleted note stay. Clicking it says that the note was deleted.

### Linked from (01, 04, 05)

- At the end of notes, days and weeks: the pages that link here, each with the line that holds the link. Shown only when there are any.
- One switch in Settings, General shows or hides it everywhere. It starts on.

## Proposed, not settled

Design these as described, or suggest something better:

- **A small menu on each note** with "Move to…" and "Delete". Both are also in the command palette.
- **"Move to…"** shows the tree to pick the new place from. A note cannot go inside itself.
- **Deleting a note that holds others** says how many would go with it, and asks first.
- **"Notes" itself** cannot be moved or deleted.

## Where I'd like your help

- **The header of a note.** It has to fit the path, the way back, the title, "+ New note here", the menu, and the existing "Saved" and "Aa" (shown only on the page being written in), also in a narrow panel and with long titles.
- **Telling apart** a pinned note, a note opened over it, and a note opened in place of a week or a day.
- **A deep path** in a narrow panel.
- **The cards**: size, how much text to preview, and notes that are empty or have no title.
- **Links in the text.** Green marks only what is applied, selected or focused, so the mockup underlines links in grey. Should web links look different from links to pages?
- **The phone.** It has no layouts and shows one page at a time, so notes open in place of the day or week. How to reach "Notes" without following a link is open.

## Constraints

- **Light and dark** versions of everything.
- **Accessible**: everything works by keyboard, visible focus, text contrast of at least 4.5:1, phone targets of at least 44px.
- **Green** (`--green`) marks what is applied, selected or focused, and nothing else.
- **Fonts**: Inter for the interface; Source Serif 4 for titles and everything the user writes. Nothing else is loaded.
- **Buildable with React and plain CSS**, using the existing tokens.
- Panels can be resized, so a note must work from about 300px wide to the full window.
- **The interface is in English**, but leave room for longer words in other languages.

## Not part of this

Tags, search across notes, sharing, a graph of links, colours or icons for notes, and sorting cards by hand.

## Screens to deliver

Desktop at 1440 × 900 and phone at 393 × 852, in light and dark:

1. Notes browser: a note with text and notes inside; "Notes" at the top of the tree; a new, empty note.
2. Pinned note beside a week, and another note opened over it.
3. A week and day layout, with a note opened in place of the week.
4. A narrow panel with a long title and a deep path.
5. The `[[` list: with matches, and with only "create".
6. The note's menu, "Move to…" and confirming a deletion.
7. "Linked from" on a week or day page.
8. Layout editor: choosing the notes browser or a pinned note for a panel, and picking which note.
9. Settings, General with the "Linked from" switch.
10. Phone: a note with notes inside, the way back, the `[[` list, and how to reach "Notes".
11. New pieces for the component sheet: note card, path, links, "Linked from" and the tree picker.

## Screenshots

In `screenshots/`. Screens 5, 6, 8, 9 and 10 above are not in the mockup: they are described only in words.

| File | Shows |
|---|---|
| `01-browser-note` | Notes browser beside the week, on a note that holds others |
| `02-browser-top-level` | Notes browser on "Notes", the top of the tree |
| `03-browser-new-note` | Right after "+ New note here" |
| `04-pinned-note` | A pinned note beside the week |
| `05-pinned-other-note-open` | Another note opened over the pinned one, with the way back |
| `06-no-notes-panel` | A week and a day, with links in their text |
| `07-no-notes-panel-note-open` | The same layout, with a note opened in place of the week |
| `08-browser-note-dark` | The first screen, dark |

## Attached from the current design

- `tokens.css`: the colours, light and dark
- `light/components.html`, `dark/components.html`: the component sheet
- `light/planner.html`: the planner as designed
- `HANDOFF.md`: what was decided last time
