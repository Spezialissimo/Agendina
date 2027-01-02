# Notes and links: design (Phase 11b)

Date: 2026-12-26 · Status: approved

What it looks like and how it behaves on screen is in `docs/design/HANDOFF.md`, section "Notes and
links", and in the screens `notes-*` and `phone-notes-*` of `docs/design/light/` and `dark/`. This
document says why, what the screens do not show, and how it is built. `docs/design/notes-brief.md` is
background. Where they differ: this document, then the handoff, then the brief.

Points marked **(call)** were proposals of this document, approved with it.

## Why

Things without a date (ideas for an app, measurements, lists) have no home today, so the user copies
them from one week to the next so as not to lose them. Success: they are never copied again. They
have one place, and can stay in view beside the week.

## Goals

- Notes that belong to no day or week, in a tree the user shapes: any note can hold other notes.
- Two new panels: a **notes browser** and a **pinned note**.
- Links from any page to any note, day or week, and clickable web links.
- "Linked from" on every page, with one switch to hide it.

## Not in this phase

Tags, search in the text of notes, sharing, a graph, colours or icons, sorting cards by hand,
templates for notes, turning selected text into a note.

## What would make it a failure

- Typed text is lost, or a note is on screen with two editors.
- The server has to read the text of notes.
- Changes the user did not make to what they wrote.

## Approaches considered

1. **Notes as a third kind in the `notes` table (chosen by the user).** Autosave, merging, conflicts,
   history, live updates and export are reused, and offline sync and encryption are built once. Cost:
   days and weeks carry two unused columns, and code that assumes a page has a date changes.
2. Tables and an API of their own. The planner's code stays untouched, but saving and syncing exist
   twice and links span two systems.
3. The path as the key (`Apps/Agendina`). Ruled out: renaming or moving a note breaks its links.

## Data

Migration `0003`, which only adds (ADR 0012):

- `notes.kind` gains `note`. Its `key` is a UUID made by the client, so a link can be written before
  the server answers. The top of the tree has the fixed key `root`, so two devices cannot both make
  one. It is stored when first edited; until then it shows as "Notes" with no text.
- `notes.title` (text, null for other kinds) and `notes.parent_key` (text, null for other kinds and
  for `root`).
- `note_links(note_id, target_kind, target_key)`: primary key on the three, an index on the target,
  `note_id` references `notes.id` and cascades.

### Titles and places

- A title or a place changes apart from the text, and the last change wins **(call)**: they are one
  short value, not worth a conflict screen.
- Each such change is a new revision with the same text. The changes feed skips a revision a tab
  already has, so without it other devices would not see the change; and a text saved meanwhile on an
  older revision then merges cleanly.
- The server refuses a parent that does not exist, is the note itself or lies inside it. The check
  runs in the transaction that holds the user's change counter, so two moves at once cannot make a
  loop.
- A note whose parent is gone shows directly inside "Notes" **(call)**. A loop, should one ever be
  read, must not hang the app.
- Notes inside a note are in the order they were made **(call)**, as on the screens.
- A title is at most 200 characters **(call)**, on one line.

### Deleting

- Deletes the note and everything inside it, in one transaction, each leaving a tombstone as today.
  A tombstone keeps no title.
- The request says how many notes the user agreed to delete. If the number is different by then
  (another device added one), nothing is deleted and the question shows the new number. It also says
  which notes, as a short id of the set (`noteSetId`): with one moved out and another moved in the
  number is the same, and a note that nobody agreed to would go, with its history. The question then
  comes again, too. Without the id, as the previous release's client asks, the number alone counts.
- As today, an edit wins over a deletion: text typed on another device meanwhile brings that note
  back. It must come back with its title, and be reachable.

## API

All in `packages/contract`, validated on both sides. Names may change in the plan; what they do not.

- `GET /api/notes/tree`: key, title, parent, creation time and revision of every note, no text. It
  feeds the paths, the tree pickers and the `[[` list.
- `GET /api/notes/note/:key/children`: the notes directly inside, with text, for the cards.
- `POST /api/notes/note`: creates a note from a key, a title and a parent. Sending it again after a
  lost answer does not make a second one.
- `PATCH /api/notes/note/:key`: title, parent, or both.
- `GET`, `PUT` and `DELETE /api/notes/:kind/:key`: as today, now also for `note`.
- `GET /api/notes/:kind/:key/backlinks`: the pages that link here, with their text. The client finds
  the lines to show. For a week, links to any of its seven days as a week count, because the first
  day of the week is a setting (ADR 0005).
- `PUT` also takes `links`, the pages the text links to. The server stores the list with the text and
  never reads the text to check it. When the list is missing (a tab of the previous release), the
  stored one stays.
- When the server merged the text, the list sent may be incomplete. The client, which gets the
  merged text back, then sends the right list for that revision; the server ignores a list for an
  older one. Every way a page is saved sends the list, including bringing pages up to a template.

### The previous release while a deploy rolls out (ADR 0012)

- An open tab of the previous release stops following changes when the feed holds a kind it does not
  know. The feed therefore leaves notes out unless the client asks for them, and still moves its
  cursor.
- A layout with one of the new panels cannot be read by the previous release. Accepted, as it was for
  the calendar panel: one user, for minutes.
- The new setting has a default when missing, so stored settings stay valid. Settings that do not
  parse are replaced by the defaults today, so this needs a test.

## Links in the text

Ordinary markdown links, so the text stays portable:

| To     | Written as                                                       |
| ------ | ---------------------------------------------------------------- |
| a note | `[Agendina](/note/<key>)`                                        |
| a day  | `[Saturday](/day/2026-12-26)`                                    |
| a week | `[Week 52](/week/2026-12-21)`, any day of the week is understood |

- The words are the title at that moment, with markdown characters escaped. They never change by
  themselves, also after a rename.
- Reading a link's target and collecting a text's links are pure functions in `packages/core` or next
  to the editor's markdown parser, used by the preview, the save and "Linked from". A link in a code
  block is not a link.
- **Only `http:`, `https:` and `mailto:` addresses open**, in a new tab with `noopener noreferrer`.
  Anything else, such as `javascript:`, is drawn as text and does nothing.
- A page that shows its template and is not saved yet has no links. A template's own links do not
  count in "Linked from".
- `/note/<key>` and `/week/<day>` are also addresses of the app, so that a link opened in a new tab or
  pasted in the address bar works. They show today's planner with that page open.
- Clicking follows the handoff. On the line being edited the markdown shows, and ⌘-click (Ctrl off a
  Mac) opens the link; so does a keyboard command, "Open link" **(call)**. A tap on a link on the
  phone opens it and does not raise the keyboard.

## Layout

- Two panel types: `{ type: 'notesBrowser' }`, at most once in a layout, and
  `{ type: 'pinnedNote', noteKey }`, each note at most once.
- A layout still needs a selected day or week.
- `PHONE_JOURNAL` gains a notes browser as the first part of its accordion. The day stays the part
  that is open at first: today that is the first child, so the default must be said explicitly.
- What a browser shows is remembered per layout on this device, like the open accordion parts, never
  in the synced settings.

### Where a note opens

1. On screen already, or in a closed drawer or accordion part of the layout: that part opens and the
   cursor goes there.
2. In the notes browser, if the layout has one.
3. In the pinned note's panel, over it. With several, the one it was opened from, or else the first in
   reading order **(call)**.
4. Over the page it was opened from; from the palette, over the page being written in.

- A link to a day or week selects that day, as the week strip does. If the page it would show is
  covered by a note, it is uncovered.
- A note opened over a page belongs to that page: when the panel moves on to another week or day, the
  covering note goes **(call)**. On the phone each part remembers what was open over it, as in the
  handoff.
- The browser's Back button undoes opening a note, in every panel **(call)**. A link followed inside
  the notes browser has no other way back.
- Unsaved text of a page that gets covered is saved as when leaving it today. An unresolved conflict
  is kept.
- **One editor per note.** It can happen that the browser stands on a note that is pinned beside it
  (both start on "Notes"). Then the browser shows it read-only, and a click in it puts the cursor in
  the pinned one **(call)**.

## The rest of the app

- Code that identifies a page by kind and day (focus, cursor positions, unresolved conflicts, page
  moves, text size) also takes notes. Notes have a text size of their own, per device **(call)**.
- ⌃⇧H/J/K/L reach the new panels.
- Settings: `linkedFrom: boolean`, on by default, on every screen.
- Commands: "Open Notes" everywhere; "New note here", "Move to…" and "Delete note…" while the cursor
  is in a note.
- Export: notes go in `notes/`, in folders like the tree, named after their titles. Characters a file
  name cannot have are replaced, equal names are numbered, and no title can lead out of the folder.
  The texts are untouched, so `notes/index.json` maps each key to its file **(call)**.
- The offline screen and the service worker do not change. Creating or moving a note without a
  connection says that it did not work **(call)**; offline work is Phase 13.
- `--edge` stays the darker one the app uses (ADR 0013), not the value in `tokens.css`.

## Accepted for encryption later

The server sees which pages link to each other and the shape of the tree. Titles are stored apart from
the text and are treated as content: the server never uses one except to name the files of an export,
which has to move to the client with encryption anyway.

## Settled while planning

A review of this document against the code and the screens (2026-12-26) found these points. Each
follows from what is above or from the code. Where a line above says less, this section wins.

**Saving and deleting**

- Before a deletion the client saves the open text of every note that goes. If one cannot be saved,
  nothing is deleted and it says so. After it, those pages never save again (not on leaving, not by a
  retry), and their kept conflicts and cached copies go.
- `PUT` for a `note` also takes `title` and `parentKey`. They are used only when there is no such note
  or it was deleted, so that text that brings a note back brings its title too. Without them, `PUT`
  to an unknown note is refused, except for `root`.
- Each note deleted together gets its own change number: the feed pages by that number.
- The feed takes its cursor from every row, and leaves notes out afterwards.
- A note that is gone is not an empty page. A page showing it with nothing unsaved leaves: a covering
  note goes, the browser goes to the nearest place above that still exists, a pinned note says it was
  deleted. A page with unsaved text stays, and saving it brings the note back.
- A title is typed text: it is saved shortly after typing, retried, saved on leaving, and counted
  before closing or signing out, like the text. One arriving from elsewhere does not replace one being
  typed.
- The title of the top note is always "Notes". Only its text can be edited.
- After signing out has begun, nothing is created or changed either (`POST` and `PATCH`, except under
  `/api/auth/`).

**Links**

- The client sends `links` from PR 5 on, so that pages written before PR 6 already count.
- The list never stops a text from being saved: the client drops what is not a valid target and
  duplicates, and sends at most 1000.
- When a save is merged, the server keeps the stored and the sent links together until the client
  sends the list for that revision. That later save changes no text, so it makes no new revision.
- Links in table cells are drawn and open too. The backslashes of escaped characters are hidden off
  the edited line. Web addresses written bare open as well, if they start with `http://` or
  `https://`.
- While the tree is not loaded, a link is drawn as working, never as deleted.
- `/week/<day>` and a link to a week go to a day of that week, with the week page chosen. The selected
  day stays when it is already in that week. Only `/note/<key>` uses today's planner.
- A page does not list itself in "Linked from". A week asks for its seven days, from the first day of
  the week as shown.

**Where notes are open**

- One pure function says, from the layout, what is on screen and what is open where, which note each
  panel shows and which one of them can be edited: the pinned note first, then the browser, then a
  covering note. Everything draws from it.
- The browser's own path, "…" list and cards always move the browser. Links, "Linked from", "Open
  Notes" and addresses follow the four rules of "Where a note opens".
- The browser's Back button works through the app's history: opening or closing a note adds an entry
  that holds what was open, and only going back or forward applies it. A second tab does not follow.
- The title is part of its page: global shortcuts work in it, and a command acts on the page last
  written in, title or text.
- "Pinned note" starts on "Notes", or on the first note that no other panel has pinned.

**Layout editor and settings**

- "Page shows" becomes a list of our own: the browser's cannot show a line of explanation. The tests
  that drive it change to the new control and keep what they check.
- "Open Notes" is offered from PR 3 in a layout with a browser, and everywhere from PR 5, when a note
  can cover a page.

## PRs

Each is stacked on the one before, passes every check alone, and has its phone and dark versions
unless said otherwise.

| PR  | Branch                   | Result                                                                                                        |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| 1   | `docs/notes-and-links`   | The design, this spec, the implementation plan, ADR 0016 (notes and the tree) and ADR 0017 (links)            |
| 2   | `feat/notes-storage`     | Tables, API, changes feed and export. Nothing to see yet                                                      |
| 3   | `feat/notes-browser`     | The notes browser on the desktop: header, path, cards, "+ New note here", and its choice in the layout editor |
| 4   | `feat/notes-move-delete` | The "…" menu, the tree picker, "Move to…" and deleting                                                        |
| 5   | `feat/page-links`        | Clickable links, opening a note over a page, the `[[` list and both ways to create a note from it             |
| 6   | `feat/linked-from`       | "Linked from" and its switch                                                                                  |
| 7   | `feat/pinned-note`       | The pinned note, choosing it in the layout editor, and a deleted one                                          |
| 8   | `feat/phone-notes`       | Notes in the phone's accordion, and the dialogs at the bottom of the screen                                   |

This differs from the handoff's order in one way: moving and deleting come early, because the tree
picker they need is also used by the `[[` list and the pinned note.

## Review focus

What is most likely to go wrong, for every reviewer:

- **Two editors for one note**, in any mix of browser, pinned note, covered pages, drawers and
  layouts, also after a change on another device.
- **Lost text**: covering a page with unsaved text or a conflict, deleting a note being written in
  elsewhere, renaming while the text is being saved.
- **Stored layouts and settings**: a value that does not parse resets all settings today.
- **Unsafe addresses** in links, and titles in file names, link text and HTML.
- **One user's notes and links never reach another**, in every new query, on SQLite and Postgres.
- **"Linked from" after a server merge**, after a template change, and after a deletion.
- **A tree with a loop or a missing parent** never hangs or hides a note.
