# 0016 — Notes in a tree, stored with the pages

Date: 2026-12-26 · Status: Accepted

## Context

Things without a date (ideas, measurements, lists) had no home and were copied from week to week.
They need one place, in an order the user shapes, and must keep what pages already have: autosave,
three-way merge, conflicts, live updates and export (ADR 0002, 0014). The design is in
`docs/superpowers/specs/2026-12-26-notes-and-links-design.md`.

## Decision

- **A note is a third kind of row in `notes`** (`kind = 'note'`), keyed by a UUID the client makes, so
  that a link can be written before the server answers. Two nullable columns are added: `title` and
  `parent_key`. The top of the tree has the fixed key `root`; it is stored when first written in.
- **`NoteKind` stays day or week**, because templates and layout pages are only for those.
  `PageKind` is day, week or note, for anything that is a page with text.
- **Titles and places are last-change-wins**, changed apart from the text (`PATCH`). Each change is a new
  revision with the same text: other tabs see it, and a text saved meanwhile still merges cleanly.
- **The server keeps the tree a tree.** A parent must exist and not be inside the note; the check runs
  under the user's change counter, so that two moves at once cannot make a loop. Reading never trusts
  this: a note whose parent is gone, or that is in a loop, shows directly inside "Notes". One
  function in `packages/core` decides it, for the web app, the server and the export.
- **Deleting takes everything inside**, in one transaction, with a tombstone and a change number each.
  The request says how many notes the user agreed to; with another number nothing is deleted. An edit
  still wins over a deletion, so a save carries the title and place to come back with.
- **The feed leaves notes out unless asked** (`notes=true`), and still moves its cursor: a tab of the
  previous release stops following when it reads a kind it does not know (ADR 0012).
- **A note has one editor.** A pure function of the layout, of what is on screen and of what is open
  where says which note each panel shows and which one is edited: pinned, then the browser, then a note
  covering a page. Checking only when a note is opened was not enough: layouts, drawers and other
  devices change what is on screen afterwards.
- **What is open where** is one store per layout. The browser's place is kept on this device like the
  open accordion parts; the notes covering pages live in the app's history. Opening or closing a note
  adds a history entry with what was open, and Back and Forward apply it. Settings never hold it.

## Consequences

- Days and weeks carry two unused columns.
- Offline sync and encryption (later phases) are built once, for pages and notes together. The tree's
  shape stays visible to the server; titles count as content, used by it only to name export files.
- Going back to the previous release once notes exist would break its feed for tabs that ask for
  notes, and its export. Accepted for the minutes a deploy takes, as for new panel types.
- Browsing in one tab does not move another tab of the same device.
