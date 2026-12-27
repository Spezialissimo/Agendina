# 0002 — Revisions and three-way merge, no CRDT

Date: 2026-10-24 · Status: Accepted

## Context

A phone may edit offline while a laptop edits the same note. Options considered: last write wins
(loses text), revisions + three-way merge (git-like), CRDT (Yjs). A CRDT always converges but can
silently produce semantically wrong text after long offline edits ("Run 5km" edited to 10km and
8km on two devices becomes "Run 108km"), and makes a binary document the source of truth.

## Decision

Every note has a revision number and a revision history. Writes carry `baseRevision`. If the base
is stale, the server runs a line-based three-way merge (base, mine, theirs). Non-overlapping edits
merge automatically; overlapping edits keep both versions and the user resolves them. The app
never invents text.

Refinement over plain diff3: diff3 (like git) reports edits to _adjacent_ lines as one
conflict, which would make ticking two neighbouring checkbox rows on two devices a conflict.
When both sides kept the same number of lines in such a block, it is resolved line by line: each
line is taken whole from the side that changed it, and only lines changed differently on both
sides remain a conflict. Text within a line is never combined. Implemented as
`merge3(base, mine, theirs)` in `packages/core`, on a diff of its own (`diff3.ts`) that gives the
same result as `node-diff3`. That library is a dev dependency, for the tests that compare the two: it
takes minutes for a page of 10,000 lines with many equal ones, such as empty lines, and the server
does nothing else meanwhile. The diff of our own finds the same longest common subsequence with
bit-parallel arithmetic, about 30 places at a time. It keeps only some of its rows and works out the
others again, so that its memory stays small for any page: one save must not fill the server's. The
words marked on the conflict screen use it too.

Built from day 1: stable note identity `(user, kind, periodKey)`, revisions + history, tombstones,
a sync-shaped API (`PUT` with `baseRevision`, `GET /changes?since=`), and a pure
`merge(base, mine, theirs)` in `packages/core` so clients can merge too.

Deletion (Phase 2): deleting a note clears its content and history and leaves a tombstone
revision, so the deletion syncs through the changes feed. Deleting from a stale revision is
refused (`409 stale_revision`). An edit based on a revision from before a deletion revives the
note with that edit: the edit wins over the delete, so offline text is never silently dropped.

## Refinement: what is not saved yet

A conflict waiting for the user's choice is kept in memory only, with the choices made so far: it
survives leaving the page, not closing the tab, which asks first. Nothing of a note is stored on
the device.

Signing out saves every page first. It asks before dropping a conflict, or text that could not be
saved, and after it nothing more is written for that account. The web app names the account in each
request (`x-agendina-user`), and the server refuses it under another account's session: text kept in
a tab whose session ended is delivered only if the same account signs in again while the tab is
open.

A save can arrive without its answer coming back. The page then recognises its own text on the
server, and does not ask about it. A text that equals one sent from here counts as sent from here,
although another device may have written exactly the same; only an id for every save could tell the
two apart. The search is bounded by the lines compared, not by time; past that the page merges or
asks as for a change from elsewhere.

## Consequences

- Occasional conflict prompts instead of silent corruption.
- Revision history doubles as a version-history feature.
- Real-time collaborative editing would require revisiting this (Yjs could be adopted later).
