# Notes and Links Implementation Plan (Phase 11b)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notes without a date, in a tree, with two panels to see them, links between all pages, and
"Linked from".

**Architecture:** A note is a third kind of row in `notes` (ADR 0016), so saving, merging and live
updates are shared. The tree, the choice of where a note opens and which panel may edit it are pure
functions in `packages/core`. Links are ordinary markdown; the client lists them for the server with
each save (ADR 0017).

**Tech Stack:** as today: React 19, react-router, TanStack Query, CodeMirror 6, Hono, Kysely, Zod,
Vitest, fast-check, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-notes-and-links-design.md`. Its section "Settled while
planning" wins over the lines above it. Then `docs/design/HANDOFF.md`, "Notes and links", and the
screens `notes-*` and `phone-notes-*` in `docs/design/light/` and `dark/`.

## Global Constraints

- The spec's order wins: spec, then handoff, then screens. Words on screen are copied from the screens.
- The server never reads the text of notes. Notes are stored verbatim.
- Every new query filters by the user, and has a test with a second user, on SQLite and Postgres
  (`describe.each(testDatabases())`, `TEST_POSTGRES_URL`).
- Migrations only add (ADR 0012).
- A note never has two editors on screen, and typed text is never lost.
- Only `http:`, `https:` and `mailto:` addresses open, in a new tab with `noopener noreferrer`.
- A title is one line of at most 200 characters. A link list has at most 1000 entries.
- Colours are the tokens the app has in `apps/web/src/styles.css`; `--edge` stays the app's (ADR 0013).
- Text contrast at least 4.5:1, phone targets at least 44px, visible focus, everything by keyboard.
- Test-driven (CLAUDE.md): failing test first; never delete, skip or weaken a test. A test whose
  behaviour the spec replaces is changed openly and named in the PR. When adding a guard, remove it
  for a moment to see its test fail.
- The repository is public: no personal data in code, tests, docs or commits.
- Prettier: no semicolons, single quotes, width 100. Relative imports with `.ts`/`.tsx`. Comments only
  for a "why" that is not obvious.

## Review Focus

Beyond the spec's own "Review focus", inputs the spec implies but does not name:

- **Pasting several lines into a title:** becomes one line with spaces, cut at 200 characters, never an
  error or a lost title. Task 6.
- **Clicking "+ New note here" twice, or on a slow connection:** one note for each click that was
  answered, and typing in the new title is not lost when the answer comes. Task 7.
- **A very deep or very wide tree** (1000 notes, 60 levels): the picker, the path and the browser stay
  usable and nothing recurses without end. Tasks 1 and 9.
- **Two notes with the same title, or none:** the tree picker, `[[` and the export tell them apart by
  place; an untitled one is "Untitled" everywhere. Tasks 4, 9 and 13.
- **Pressing Back after deleting the note one came from:** shows a page that exists, never an empty
  editor that would bring the note back. Tasks 7 and 10.

## Order

| PR  | Branch                   | Tasks    |
| --- | ------------------------ | -------- |
| 1   | `docs/notes-and-links`   | the docs |
| 2   | `feat/notes-storage`     | 1 to 4   |
| 3   | `feat/notes-browser`     | 5 to 8   |
| 4   | `feat/notes-move-delete` | 9 and 10 |
| 5   | `feat/page-links`        | 11 to 13 |
| 6   | `feat/linked-from`       | 14       |
| 7   | `feat/pinned-note`       | 15, 16   |
| 8   | `feat/phone-notes`       | 17, 18   |

Before each PR: `pnpm check` with Postgres, `pnpm test:browser`, `pnpm e2e`; for anything visible,
screenshots beside the design's in light and dark.

---

# PR 2: `feat/notes-storage`

### Task 1: The tree, the contract and the migration

**Files:**

- Create: `packages/core/src/noteTree.ts`, `packages/core/src/noteTree.test.ts`,
  `packages/db/src/migrations/0003-notes-and-links.ts`
- Modify: `packages/core/src/index.ts`, `packages/contract/src/notes.ts`,
  `packages/db/src/schema.ts`, `packages/db/src/migrate.ts`, `packages/db/src/db.test.ts`
- Test: `packages/contract/src/notes.test.ts` (new)

**Interfaces, produced:**

```ts
// core/noteTree.ts
export const ROOT_NOTE = 'root'
export const ROOT_TITLE = 'Notes'
export interface TreeNote {
  key: string
  title: string
  parentKey: string | null
  createdAt: string
}
export interface NoteTree {
  has(key: string): boolean // `root` always
  get(key: string): TreeNote | undefined // `root` always, titled "Notes", also when not stored
  parentOf(key: string): string | undefined // where it shows: `root` for an orphan or a loop
  childrenOf(key: string): readonly TreeNote[] // by createdAt, then key
  pathTo(key: string): readonly TreeNote[] // the levels above, `root` first; [] for root
  within(key: string): readonly string[] // the note and everything inside it, itself first
}
export function buildNoteTree(notes: readonly TreeNote[]): NoteTree

// contract/notes.ts
NoteKind // unchanged: day | week
PageKind // day | week | note
NoteId // 'root' or a lower-case UUID
NoteTitle // string, max 200, no line breaks (\n, \r, \u2028, \u2029); may be empty
PageTarget // discriminated on kind: { kind: 'day' | 'week', key: day } | { kind: 'note', key: NoteId }
Note // kind: PageKind; adds title: string | null, parentKey: string | null
SaveNoteRequest // adds links?: PageTarget[] (max 1000), title?: NoteTitle, parentKey?: NoteId
CreateNoteRequest // { key: uuid (not root), title, parentKey: NoteId }
UpdateNoteRequest // { title?, parentKey? }, at least one
NoteTreeResponse // { notes: { key, title, parentKey, createdAt, revision }[] }
BacklinksResponse // { pages: Note[] }
DeleteNotesQuery // { count: positive int }, for notes
ChangesQuery // adds notes?: 'true'
NoteChange // kind also `note`
```

`NotesQuery`, templates and settings paths keep `NoteKind`. An old client drops the added fields.

- [ ] **Step 1: Failing tests for the tree** (`noteTree.test.ts`), by example and with fast-check over
      any list of notes, including missing parents, loops, a note that is its own parent and a stored
      `root` with any parent:
  - `every note shows in exactly one place, reachable from the top`
  - `a note whose parent is gone, or which is in a loop, shows directly inside Notes`; what hangs from
    a loop member stays inside it
  - `within lists the note and every level below, each once`
  - `pathTo starts at Notes and leaves the note itself out`
  - `notes inside a note are in the order they were made`
  - `a chain of 10,000 notes does not overflow the stack`
- [ ] **Step 2: Run them, see them fail, implement, see them pass**:
      `pnpm vitest run --project core`
- [ ] **Step 3: Failing contract tests**: a title of 201 characters or with a line break is refused; an
      upper-case UUID and `Root` are refused as `NoteId`; `PageTarget` refuses `{kind:'day', key:'root'}`
      and `{kind:'note', key:'2026-12-26'}`; a `PUT` body without the new fields still parses
      unchanged; `CreateNoteRequest` refuses `root` as key and `UpdateNoteRequest` refuses `{}`
- [ ] **Step 4: Implement the schemas**, then follow the type errors: only types change elsewhere
- [ ] **Step 5: Failing migration tests** in `db.test.ts`, on both engines: pages written before the
      migration keep every column; `notes` has nullable `title` and `parent_key`; `note_links(note_id,
target_kind, target_key)` has the three as primary key, an index on `(target_kind, target_key)`,
      and loses its rows when the note's row is deleted; the migration can be undone (`down`)
- [ ] **Step 6: Write migration `0003`** and the table types; run `pnpm vitest run --project db`
- [ ] **Step 7: `pnpm check`, then commit** `feat: note tree, contract and tables for notes`

### Task 2: Creating, changing, reading and deleting notes on the server

**Files:**

- Create: `apps/server/src/notes/tree.ts` (create, update, delete, tree and children queries),
  `apps/server/src/notes/tree.test.ts`
- Modify: `apps/server/src/notes/repository.ts`, `routes.ts`, `sync.test.ts`

**Interfaces:**

- Consumes: Task 1.
- Produces the endpoints; every error is `{ error: code }`:

| Request                                   | Answer                                                                                                                                                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/notes/tree`                     | `NoteTreeResponse`: every living note, `root` only when stored                                                                                                                                              |
| `GET /api/notes/note/:key/children`       | `NotesResponse`, in tree order, with text; for `root` also orphans and loops                                                                                                                                |
| `POST /api/notes/note`                    | 201 `NoteResponse`; sent again: 200 with the note as it is; key of a deleted note: 409 `note_deleted`; no such parent: 400 `invalid_parent`                                                                 |
| `PATCH /api/notes/note/:key`              | 200 `NoteResponse`; 404 `not_found`; parent missing, itself or inside it: 400 `invalid_parent`; `root`: 400 `invalid_request`                                                                               |
| `DELETE /api/notes/note/:key?count=N`     | 204; the living notes in it are not N: 409 `count_changed`, nothing deleted; `root`: 400                                                                                                                    |
| `GET`, `PUT /api/notes/note/:key`         | as for pages. `PUT` with no row or a tombstone needs `title` and `parentKey`, else 404 `not_found`, except for `root`; otherwise the two are ignored. A dead parent is accepted there. No template revision |
| `DELETE /api/notes/:kind/:key` (day,week) | unchanged, `baseRevision`                                                                                                                                                                                   |
| `GET /api/changes`                        | without `notes=true`, `note` rows are left out after the cursor and `hasMore` are taken                                                                                                                     |

- [ ] **Step 1: Failing tests**, on both databases, for every row of the table, and:
  - `renaming while a text is being saved keeps both`: read revision r, `PATCH` a title, `PUT` a text on
    base r: 200, merged text equal to the sent one, title kept
  - `a title or a place change is a new revision with the same text, and is in the feed`
  - `the same title again makes no new revision`
  - `two moves at once cannot make a loop`: A into B and B into A in parallel (on Postgres, warm the
    pool first): exactly one succeeds
  - `deleting a tree read one change at a time shows every deletion`: `limit=1` until `hasMore` is
    false gives each key with `deleted: true` and `title: null`
  - `a feed page of notes only moves the cursor for a client that did not ask for notes`
  - `text saved on a deleted note brings it back with its title and place, reachable in the tree`
  - `a note created in another account cannot be read, changed, moved into, listed or deleted`: 404 or
    `invalid_parent`, and the other account's tree and children stay empty
- [ ] **Step 2: Implement.** All writes take `nextChangeSeq` first, as `saveNote` does. The tree checks
      use `buildNoteTree` on key, title, parent and creation time, never on the text. Deleting hands
      out one change number for each row, clears title and text, keeps `parent_key`
- [ ] **Step 3: Remove, one at a time, the loop check, the count check and the user filters; see a test
      fail for each; put them back**
- [ ] **Step 4: `pnpm check` with Postgres, then commit** `feat: notes API`

### Task 3: The links of a page

**Files:**

- Create: `apps/server/src/notes/links.ts`, `apps/server/src/notes/links.test.ts`
- Modify: `apps/server/src/notes/repository.ts` (`saveNote`, `deleteNote`), `routes.ts`, `tree.ts`

**Interfaces:**

- Consumes: `PageTarget`, `BacklinksResponse`.
- Produces: `PUT` stores `links`; `GET /api/notes/:kind/:key/backlinks` → `BacklinksResponse`, pages in the
  order notes by title, then weeks and days newest first; for `week`, links to any of the seven days
  from `:key` as a week. `saveNote` takes its optional values as one object
  (`{ templateRevision, appliesFrom, links, title, parentKey }`).

- [ ] **Step 1: Failing tests**, on both databases:
  - `a save stores its links, and the next save replaces them`; duplicates count once
  - `a save without a list leaves the stored one`
  - `after a merge the stored and the sent links are both kept, until the list for that revision comes`:
    the second `PUT` has the merged text, base = the merged revision, and answers with the same
    revision; the feed has no new change
  - `a list on an older revision with unchanged text is ignored`
  - `a conflict stores no links`
  - `a deleted page links to nothing, and links to it stay`; brought back, its new list counts
  - `a week is linked to by any of its seven days, and not by the eighth`
  - `a page does not list itself`, for a week also when it is keyed on another of its days
  - `templates never show in backlinks`
  - `the text is never compared with the list`: a list that the text does not contain is stored
  - `links and backlinks of one account never show in another`, with the same keys in both
- [ ] **Step 2: Implement; Step 3: remove the revision check and the user filter in turn, see tests fail**
- [ ] **Step 4: `pnpm check` with Postgres, then commit** `feat: store page links and answer backlinks`

### Task 4: Notes in the export

**Files:**

- Create: `packages/core/src/exportNames.ts`, `packages/core/src/exportNames.test.ts`
- Modify: `apps/server/src/export/routes.ts`, `export.test.ts`, `docs/self-hosting.md` if it describes
  the export

**Interfaces, produced:** `noteFiles(tree: NoteTree): ReadonlyMap<string, string>`: note key → path below
`notes/`, such as `Notes.md`, `Apps.md`, `Apps/Agendina.md`.

- [ ] **Step 1: Failing tests**, by example and with fast-check over any titles:
  - `no title leads out of the folder`: every path, resolved, is inside `notes/`; no segment is empty,
    `.` or `..`, or contains `/ \ : * ? " < > |` or a control character
  - `no two notes get the same file, also ignoring case`: `Ideas`, `ideas`, `Ideas` → `Ideas.md`,
    `ideas (2).md`, `Ideas (3).md`; a folder and `index.json` never clash with a file
  - `a name is at most 200 bytes, not cut inside a character`; no trailing dot or space; Windows'
    reserved names (`CON`, `nul`, `COM1`) get a `_`; no title is `Untitled`
  - `a deep tree has no path the zip cannot hold` (60 levels of 200 characters: below some depth, names
    are shortened; paths stay under 1000 bytes and unique)
- [ ] **Step 2: Failing server test**: the zip holds the notes with their exact texts, and
      `notes/index.json` as `{ "<key>": "Apps/Agendina.md", … }`; pages and templates stay where they
      were; deleted notes are not there
- [ ] **Step 3: Implement, `pnpm check`, commit** `feat: export notes in folders like the tree`

---

# PR 3: `feat/notes-browser`

### Task 5: The notes browser in layouts and in the layout editor

**Files:**

- Create: `apps/web/src/layoutEditor/PageShows.tsx` (the list), its tests in `layoutEditor.test.tsx`
- Modify: `packages/core/src/layout.ts`, `layoutEdit.ts`, `layouts.ts`, `accordions.ts`,
  `pageMoves.ts`, `layoutArbitrary.testing.ts` and their tests; `packages/contract/src/layout.ts`;
  `apps/web/src/layoutEditor/pageChoices.ts`, `PageControls.tsx`, `EditorPanel.tsx`, `placeName.ts`;
  `apps/web/src/planner/PagePreview.tsx`, `weeks.ts`, `AccordionView.tsx`, `LayoutView.tsx`;
  `apps/web/src/settings/LayoutPreview.tsx`

**Interfaces, produced:**

```ts
export interface NotesBrowserPanel {
  type: 'notesBrowser'
} // Panel
export interface NotesBrowserView {
  type: 'notesBrowser'
} // PanelView
```

The Settings card and the bars name it "Notes". In `LayoutView` it is an empty page titled "Notes" until
Task 7.

- [ ] **Step 1: Failing core and contract tests**: a layout holds at most one browser (`layoutProblems`,
      `LayoutSchema`); a browser is not a page to write in, so a layout of only a browser is refused;
      `sameLayout` tells a browser from a calendar; resolving, moving, duplicating and drawers keep it;
      settings with a browser parse, and a layout without one still parses as before
- [ ] **Step 2: Implement in core and contract**
- [ ] **Step 3: Failing layout editor tests**: "Page shows" is a button with a list
      (`role="listbox"`, options with a line of explanation: "Notes browser", "Any note, with its path
      to move around"), arrows, Home, End and letters move, Enter and Space choose, Esc closes and gives
      the focus back, a choice already in the layout is disabled as today; choosing the browser shows it
      in the preview. Existing tests that drove the `<select>` go through one helper that opens the list,
      and check the same things
- [ ] **Step 4: Implement** after `notes-editor-choose.html`, light and dark. "Pinned note" is not listed
      yet
- [ ] **Step 5: `pnpm check`, `pnpm test:browser`, `pnpm e2e` for the layout specs, screenshots, commit**
      `feat: choose the notes browser in the layout editor`

### Task 6: Notes in the web app's data

**Files:**

- Create: `apps/web/src/notes/useNoteTree.ts`, `useNoteTitle.ts`, `notes.test.tsx`
- Modify: `apps/web/src/api/client.ts` and its test, `editor/useNoteDocument.ts`,
  `editor/unresolved.ts`, `editor/pagePositions.ts`, `planner/textSize.ts`, `planner/pageFocus.ts`,
  `planner/useLiveUpdates.ts`, `auth/session.ts`, `packages/core/src/layout.ts` (types only)

**Interfaces:**

- Consumes: Task 2.
- Produces:

```ts
// client.ts
noteTree(): Promise<TreeNote[]>; noteChildren(key): Promise<Note[]>
createNote(note: { key; title; parentKey }): Promise<Note>
updateNote(key, change: { title?; parentKey? }): Promise<Note>
deleteNotes(key, count): Promise<void>      // ApiError 'count_changed'
// notes/useNoteTree.ts: query keys ['noteTree'], ['noteChildren', key]
useNoteTree(): { tree: NoteTree | undefined; isError: boolean }
// notes/useNoteTitle.ts
useNoteTitle(key): { title: string; status: SaveStatus; edit(value: string): void }
// useNoteDocument(kind: PageKind, key) also returns `gone: boolean`
// PageRef = { kind: PageKind; key: string } wherever a page is identified
```

- [ ] **Step 1: Failing tests**, against the real server in process:
  - the client refuses `POST` and `PATCH` after signing out has begun, and logging out still works
  - a note's text is saved, merged and conflicted like a page's; it asks for no template; a save
    carries title and place
  - `a note deleted on another device is gone, not empty`: with nothing unsaved `gone` is true and no
    request brings it back; with unsaved text the save brings it back with its title
  - `root` not stored yet is an empty page that can be written in
  - a title is saved shortly after typing, retried after a lost connection, saved on leaving, warned
    about on closing, waited for by signing out; one from elsewhere shows unless one is being typed;
    line breaks become spaces, and it is cut at 200 characters
  - `renaming while the text is being saved keeps both`, with the save held
  - a change on another device refreshes the tree, the children and the open note; so does an own
    save; an `NoteChange` of an unknown kind does not stop the feed
  - stored cursor positions without notes are still read; notes have their own text size
- [ ] **Step 2: Implement; Step 3: `pnpm check`, commit** `feat: load and save notes in the web app`

### Task 7: The notes browser on screen

**Files:**

- Create: in `apps/web/src/notes/`: `NotesBrowser.tsx`, `NoteView.tsx` (header, text, cards; used by
  every panel that shows a note), `NotePath.tsx`, `NoteCards.tsx`, `openNotes.ts` (the store),
  `browser.test.tsx`, `noteView.browser.test.tsx`
- Modify: `planner/NotePage.tsx` (what it shares with `NoteView` moves to one component),
  `planner/LayoutView.tsx`, `planner/PagePreview.tsx`, `editor/PageEditor.tsx` (placeholder and a label
  that follows the title), `planner/PlannerPage.tsx`, `styles.css`

**Interfaces, produced:**

```ts
// core/openNotes.ts (new, pure)
export interface OpenNotes {
  browser: string                                    // the note the browser stands on
  covers: Readonly<Record<string, { note: string; over: string }>> // panel id → note, page covered
}
// web notes/openNotes.ts: one store per layout id
useOpenNotes(layoutId): OpenNotes
useOpenNotesActions(): { browse(noteKey: string): void }  // adds a history entry
```

The browser's place is kept in `localStorage` (`agendina.notes`, by layout id) with the same fallback as
`openChildren.ts`. `browse` first writes the present `OpenNotes` into the current history entry's state
(keeping what is there), then pushes the same address with the new one; a pop applies the state it finds.
`covers` stays empty until Task 12.

- [ ] **Step 1: Failing tests**:
  - the header: path without the note itself, "Saved" and "Aa" only on the page being written in, title
    that wraps, "New note here"; "Notes" has a heading and neither path nor "…" (the "…" menu itself
    comes with Task 9)
  - a path that does not fit: first and last level stay, "…" lists the ones between
  - cards: formatted preview, "2 notes inside", "Untitled", "Nothing written yet"; a click, Enter or
    Space opens the note in the browser; a card's own links are not separate controls
  - "New note here" makes a note inside the one on show, opens it with the cursor in the title; Enter
    in the title goes to the text; a failed creation says "The note could not be created." and leaves
    everything as it was; typing before the answer is kept
  - Back and Forward go through what the browser showed; also over a change of day and a visit to
    Settings; after a reload the browser stands where it was; a second tab does not follow
  - standing on a note that is deleted elsewhere: goes to the nearest place above; Back never shows it
  - unsaved text of the note left is saved; a conflict left is kept and shown again
  - shown without hints of the wrong page: focus, `aria-label` and the cursor follow the note
- [ ] **Step 2: Implement** after `notes-browser-top`, `notes-browser`, `notes-new`,
      `notes-narrow-panel` and `notes-components`, light and dark. The change at 480px is a container
      query
- [ ] **Step 3: Browser tests** for card height and fade, the narrow panel, the long path and a title of
      200 characters without spaces
- [ ] **Step 4: Screenshots beside the design, all checks, commit** `feat: the notes browser`

### Task 8: Keyboard and commands for the browser

**Files:**

- Modify: `commands/registry.ts`, `commands/useShortcuts.ts`, `planner/PlannerPage.tsx`,
  `planner/pageFocus.ts`, `packages/core/src/pageMoves.ts`, `docs/plan.md`, their tests
- Create: `e2e/notes.spec.ts`

**Interfaces, produced:** commands `notes.open` ("Open Notes") and `note.new` ("New note here"), without a
default shortcut. `PageFocus` identifies pages by `PageRef` and knows the panel: `request` also takes
notes, and `writingPage` counts a title as its page.

- [ ] **Step 1: Failing tests**: ⌃⇧H/J/K/L go to and from the browser; global shortcuts work in a title
      and editor ones do not; "Open Notes" is listed only when the layout has a browser, opens its
      drawer or accordion part, shows "Notes" and puts the cursor there; "New note here" is listed only
      while the page last written in is a note, title or text, and acts on that one; "Text size" acts on
      it too; a change of day leaves the browser alone
- [ ] **Step 2: Implement; Step 3: e2e**: add a browser in the layout editor, make a note in a note,
      write in it, reload, find it again by its cards, and use Back
- [ ] **Step 4: All checks, commit** `feat: reach the notes browser by keyboard`

---

# PR 4: `feat/notes-move-delete`

### Task 9: The tree picker and "Move to…"

**Files:**

- Create: `apps/web/src/notes/TreePicker.tsx`, `NoteDialog.tsx` (the frame of the dialogs with a tree),
  `MoveNoteDialog.tsx`, `NoteMenu.tsx`, `treePicker.test.tsx`, `move.test.tsx`
- Modify: `notes/NoteView.tsx`, `commands/registry.ts`, `planner/PlannerPage.tsx`, `styles.css`

**Interfaces, produced:**

```tsx
<TreePicker tree={NoteTree} selected={string | undefined} onSelect={(key: string) => void}
  refused={(key: string) => string | undefined} /* the words beside a row that cannot be chosen */ />
```

- [ ] **Step 1: Failing tests**: the ARIA tree pattern (arrows open, close and move, Home, End, letters;
      one tab stop); the way to the selected note starts open; "Here now" and "Being moved" rows, and
      everything inside the note, cannot be chosen; the button says "Move to Home" and is disabled until
      a place is chosen; moving updates path, cards and other open pages at once; a move refused by the
      server (the place was deleted meanwhile) or without a connection says "The note could not be
      moved." and stays open; two notes with the same title are told apart by their place in the tree;
      a tree of 1000 notes and 60 levels scrolls and stays quick; the "…" menu by keyboard (arrows, Esc,
      focus back); the palette lists "Move to…" only in a note that is not "Notes"
- [ ] **Step 2: Implement** after `notes-menu` and `notes-move`, light and dark; line, indent (24px) and
      selection as the handoff says
- [ ] **Step 3: Screenshots, all checks, commit** `feat: move a note in the tree`

### Task 10: Deleting

**Files:**

- Create: `apps/web/src/notes/DeleteNoteDialog.tsx`, `deleteNote.ts`, `delete.test.tsx`
- Modify: `auth/session.ts` (`PageSaver` gains `discard()`), `editor/useNoteDocument.ts`,
  `notes/useNoteTitle.ts`, `notes/openNotes.ts`, `planner/PlannerPage.tsx`, `e2e/notes.spec.ts`

**Interfaces, produced:** `PageSaver.discard()`: never saves again. `deleteNote(key, count)` as the spec's
"Saving and deleting" says.

- [ ] **Step 1: Failing tests**, the first four with a held or failing `PUT`:
  - `a note deleted right after typing stays deleted`, also one inside it that is open elsewhere, also
    when a retry was waiting, also for a title just typed
  - `when the text cannot be saved, nothing is deleted`, and it says "The note could not be deleted."
  - `a kept conflict of a deleted note is gone`, and signing out does not ask about it
  - `the count changed`: the question stays with the new number, and nothing is deleted until agreed
  - words for one note, for some directly inside, and for deeper ones, as on `notes-delete` ("Delete 5
    notes?", "“Agendina”, the 3 notes inside it and 1 deeper down. …"); "Keep" has the focus; also asks
    for a note with nothing inside
  - afterwards the browser stands on the note above, with the focus there; Back does not bring it up
  - text typed on another device meanwhile brings that note back, with title and reachable
- [ ] **Step 2: Implement; take each guard out once and see its test fail**
- [ ] **Step 3: e2e** for moving and deleting; screenshots; all checks; commit `feat: delete notes`

---

# PR 5: `feat/page-links`

### Task 11: Links in the text

**Files:**

- Create: `packages/core/src/links.ts`, `links.test.ts`; `apps/web/src/editor/pageLinks.ts`,
  `pageLinks.test.ts`, `links.browser.test.tsx`
- Modify: `editor/livePreview.ts`, `editor/pageText.ts`, `editor/PageEditor.tsx`,
  `editor/MarkdownView.tsx`, `editor/tables.ts`, `editor/readPage.ts`, `editor/useNoteDocument.ts`,
  `templates/applyTemplate.ts`, `api/client.ts`, `styles.css`

**Interfaces, produced:**

```ts
// core/links.ts
type LinkTarget = { type: 'page'; page: PageRef } | { type: 'web'; url: string }
linkTarget(address: string): LinkTarget | undefined   // undefined: unsafe or unknown, drawn as text
pageLink(words: string, page: PageRef): string        // markdown, words escaped
// editor/pageLinks.ts, with the editor's parser
linksIn(text: string): { from: number; to: number; words: string; target: LinkTarget }[]
pageTargets(text: string): PageTarget[]               // for the save: valid, once each, at most 1000
// PageEditor and MarkdownView: onOpenLink(target, how: { newTab: boolean }), noteTree
```

- [ ] **Step 1: Failing tests, pure**:
  - `linkTarget`: the three page forms; `javascript:`, `data:`, `file:`, `vbscript:`, mixed case,
    leading spaces, control characters and `//host` are undefined; `/note/x`, `/day/2026-02-30` and
    `/day/2026-12-26/settings` are undefined; a page address on another host is a web link
  - `any title survives becoming a link`: fast-check: title → `pageLink` → parsed words = title, inside
    a paragraph, a list item and a table cell (`| \ [ ] * _ ~ < ` and backticks, `&amp;`, emoji)
  - `linksIn` leaves out inline code, fenced and indented code, images and unsafe ones; takes links in
    table cells, headings, bold text, bare `https://…` and `<https://…>`; keeps positions with Windows
    line endings
- [ ] **Step 2: Failing tests of the editor** (state and real browser): links are drawn as the handoff
      says, web links with the arrow, links to a deleted note dotted and in soft ink, and as working
      while the tree is not known; the markdown shows on the line being edited; escapes hide off it; a
      click opens; on the edited line ⌘-click (Ctrl off a Mac); a middle or ⌘-click elsewhere opens a new
      tab; a link in a table cell opens instead of starting to edit; dragging over a link selects; a tap
      opens and does not focus the editor; nothing is a link in `inert` previews
- [ ] **Step 3: Failing tests of saving**: every save sends `pageTargets(text)`: typing, a title-only
      page brought back, resolving a conflict, saving on leaving, and applying a template; a page still
      showing its template sends nothing; after a merge the list for the merged text follows, once, and
      again after a lost answer; text with 1500 links is saved
- [ ] **Step 4: Implement, screenshots, all checks, commit** `feat: links that work in the text`

### Task 12: Opening a note, a day or a week

**Files:**

- Create: `packages/core/src/openNotes.test.ts`, `apps/web/src/notes/CoveredPage.tsx` (the strip),
  `notes/useOpenPage.ts`, `notes/opening.test.tsx`
- Modify: `packages/core/src/openNotes.ts`, `notes/openNotes.ts`, `app/routes.tsx`,
  `planner/LayoutView.tsx`, `planner/PlannerPage.tsx`, `planner/pageFocus.ts`, `commands/registry.ts`,
  `e2e/notes.spec.ts`

**Interfaces, produced:**

```ts
// core/openNotes.ts
interface OnScreen { openChildren: OpenChildren; openDrawers: readonly Edge[] }
interface ShownNote { note: string; role: 'pinned' | 'browser' | 'cover'; editable: boolean }
shownNotes(layout: ResolvedLayout, open: OpenNotes, on: OnScreen): ReadonlyMap<string, ShownNote> // by panel id
type Opening = { panelId: string; action: 'focus' | 'browse' | 'cover' }
whereNoteOpens(layout, open, on, note: string, from: string | undefined /* panel id */): Opening
// web
useOpenPage(): (target: PageRef, from?: { panelId: string }) => void
```

A cover whose `over` is not the page its panel now shows is not shown. Pinned panels come in Task 15; the
types take them already.

- [ ] **Step 1: Failing property tests** over any layout, open notes and screen state: at most one
      editable place on screen for a note; `whereNoteOpens` follows the four rules in order; what it
      returns, applied, shows the note on screen; a cover never hides the page selected by a link just
      followed
- [ ] **Step 2: Failing app tests**: a note opens over the week or the day it was linked from, with
      "‹ Week 52" as the way back; unsaved text and a conflict of the covered page survive; a chain of
      notes over one page goes back one by one with Back and all at once with the strip; the panel
      moving to another day drops the cover; "Open Notes" is now everywhere, over the page being written
      in when there is no browser; a link to a day or week selects it and uncovers it, and keeps the
      selected day when it is in that week; `/note/<key>`, `/week/<day>` and `/note/<deleted>` as
      addresses, also when signed out first; a link to a deleted note says "This note was deleted."
      beside it; the command "Open link"; a cover's note deleted elsewhere uncovers; a layout changed on
      another device leaves one editor; closing a drawer or accordion part keeps the cover
- [ ] **Step 3: Implement** after `notes-in-place-of-week`, `notes-link-in-note`; screenshots, light and
      dark, and the phone; e2e for following a link and going back; all checks; commit
      `feat: open notes over a page`

### Task 13: `[[`

**Files:**

- Create: `packages/core/src/linkChoices.ts`, `linkChoices.test.ts`; `apps/web/src/editor/linkMenu.ts`,
  `linkMenu.browser.test.tsx`; `notes/CreateNoteDialog.tsx`, `notes/linkList.test.tsx`
- Modify: `editor/PageEditor.tsx`, `notes/useOpenPage.ts`, `styles.css`, `e2e/notes.spec.ts`

**Interfaces, produced:** `linkChoices(query, { tree, today, weekRule, locale })`: notes, then weeks and
days, each with its label, its place or dates and the matching range; at most 8 notes and 4 weeks or
days. `[[` and a query on one line, without `]`, opens the list.

- [ ] **Step 1: Failing tests**: order and rows of `notes-link-list`; `we` finds "Weekly spread", "Week
      52", "Week 53" and "Wednesday"; "52", a weekday, "tomorrow", a date such as "Dec 24" and
      `2026-12-24` find their page; notes with the same title show their places; the two ways to create
      are last, and missing when a note has exactly that title or nothing is typed; arrows, Enter, Esc;
      inserting replaces `[[we` with the link and leaves the cursor after it, as one step to undo; not
      in code; the words are the note's title, "Week 52" or "Saturday"; "Create “packing list”" goes in
      the current note, or in Notes from a day or week; "Create “packing list”…" opens the tree and
      "Create in Home"; Cancel gives back the line as typed, with the cursor; when creating fails, the
      text goes back to `[[packing list`, unless it was changed, and says so; a title from a query of 300
      characters is cut
- [ ] **Step 2: Implement** after `notes-link-list`, `notes-link-create`, `notes-create-where` and
      `phone-notes-link-list`; screenshots; e2e: create by `[[`, follow it; all checks; commit
      `feat: link to any page with [[`

---

# PR 6: `feat/linked-from`

### Task 14: "Linked from" and its switch

**Files:**

- Create: `apps/web/src/notes/LinkedFrom.tsx`, `linkedFrom.test.tsx`; `editor/linkLines.ts` and its test
- Modify: `packages/contract/src/settings.ts` and tests, `settings/GeneralSettings.tsx`,
  `planner/NotePage.tsx`, `notes/NoteView.tsx`, `planner/useLiveUpdates.ts`, `api/client.ts`,
  `styles.css`, `apps/server/src/settings/settings.test.ts`, `e2e/notes.spec.ts`

**Interfaces, produced:** `UserSettings.linkedFrom: boolean`, default true when missing.
`linkLines(text, isTarget): { text: string; words: TextRange[] }[]`: the lines without markdown.
`Api.backlinks(kind, key)`; query key `['backlinks', kind, key]`.

- [ ] **Step 1: Failing tests**: stored settings without `linkedFrom` keep every other setting and turn
      it on (contract and server); the section shows on notes, days and weeks, only when something links
      there; one button for each page with every line, the link's words in ink; a page whose text no
      longer has the link is not shown; a week finds links to any of its days; following an entry goes by
      the four rules; it is up to date after an own save, a change on another device, a server merge, a
      template applied and a deletion; the switch hides it everywhere and asks the server for nothing;
      unsafe text in a line stays text
- [ ] **Step 2: Implement** after `notes-linked-from`, `settings-general` and
      `phone-settings-general`; screenshots, light, dark and phone; all checks; commit
      `feat: show what links to a page`

---

# PR 7: `feat/pinned-note`

### Task 15: Pinning a note in the layout editor

**Files:**

- Modify: `packages/core/src/layout.ts`, `layoutEdit.ts`, `layouts.ts`, `openNotes.ts`,
  `layoutArbitrary.testing.ts`, `packages/contract/src/layout.ts`, their tests;
  `layoutEditor/pageChoices.ts`, `PageControls.tsx`, `EditorPanel.tsx`, `useLayoutDraft.ts`,
  `layoutEditor.test.tsx`; `planner/PagePreview.tsx`, `settings/LayoutPreview.tsx`
- Create: `apps/web/src/layoutEditor/ChoosePinned.tsx`

**Interfaces, produced:** `PinnedNotePanel { type: 'pinnedNote'; noteKey: string }`, and a view with the
same fields. `useLayoutDraft.start(id, { fromSettings, choosePinned?: panelId })`.

- [ ] **Step 1: Failing tests**: two panels cannot pin one note, two different ones can; `noteKey` must
      be a `NoteId`; `samePanel` compares it; settings with a pinned note that was deleted still parse;
      "Pinned note", "Always the same note" is the last choice and starts on "Notes", or on the first
      note not pinned; the second button "Pinned note: Agendina. Choose another" opens the tree, where
      notes pinned elsewhere cannot be chosen; the preview shows the note
- [ ] **Step 2: Implement** after `notes-editor-choose`, `notes-editor-pinned` and
      `notes-editor-pinned-deleted`; screenshots; checks; commit `feat: choose a pinned note`

### Task 16: The pinned note on screen

**Files:**

- Create: `apps/web/src/notes/PinnedNote.tsx`, `pinned.test.tsx`
- Modify: `planner/LayoutView.tsx`, `notes/NoteView.tsx`, `notes/NotesBrowser.tsx`,
  `packages/core/src/openNotes.ts` and tests, `planner/PlannerPage.tsx`, `e2e/notes.spec.ts`

**Interfaces:** consumes `shownNotes`, `whereNoteOpens`, `choosePinned`.

- [ ] **Step 1: Failing tests**: the header with the pin and "Pinned"; a note opened from it, or from a
      page when there is no browser, lies over it with "‹ Pinned note"; with several, over the one it was
      opened from, else the first in reading order; the browser standing on a pinned note beside it is
      read-only, a click in it puts the cursor in the pinned one, and it takes edits again when the
      pinned one is no longer on screen, with no text lost in either direction, also with unsaved text,
      a title being typed and a conflict; "This note was deleted" and "Edit layout", which opens the
      editor on that panel with "Choose a note" focused (on the phone there is no such button); page
      moves and accordion bars know it; the property tests of Task 12 hold with pinned panels
- [ ] **Step 2: Implement** after `notes-pinned`, `notes-over-pinned` and `notes-pinned-deleted`;
      screenshots; e2e with browser, pinned note and day in one layout; all checks; commit
      `feat: the pinned note`

---

# PR 8: `feat/phone-notes`

### Task 17: Notes in the phone's accordion

**Files:**

- Modify: `packages/core/src/layout.ts` (`PHONE_JOURNAL`), `accordions.ts` and tests,
  `planner/AccordionView.tsx`, `planner/PlannerPage.tsx`, `planner/TopBar.tsx`, `planner/WeekStrip.tsx`,
  `notes/*`, `planner/phone.test.tsx`, `settings/LayoutPreview.tsx`, `styles.css`, `e2e/phone.spec.ts`

**Interfaces, produced:** `AccordionNode.initial?: string`: the child open when nothing is remembered;
without it the first. `LayoutSchema` accepts and keeps it.

- [ ] **Step 1: Failing tests**: the order Notes, day, week, with the day open at first, also for
      someone with a remembered open part; the bars' names and arrows; each part remembers the note open
      over it or in it while the others are open; a note linked from the day opens inside the day's part,
      with "‹ Saturday"; tapping a day or the week in the strip while Notes is open opens that part; the
      ‹ and › arrows leave Notes open and change the two bars; the bar of "Notes" keeps that name;
      "Open Notes" opens the part, with the cursor only by keyboard; the page sliding in comes from the
      side of its bar
- [ ] **Step 2: Implement** after the seven `phone-notes-*` screens of pages; screenshots at 393 × 852,
      light and dark; targets of at least 44px; e2e on iPhone and Pixel; commit
      `feat: notes on the phone`

### Task 18: The dialogs on the phone, and the docs

**Files:**

- Modify: `notes/NoteDialog.tsx`, `DeleteNoteDialog.tsx`, `NoteMenu.tsx`, `editor/linkMenu.ts`,
  `styles.css`, `e2e/phone.spec.ts`, `docs/plan.md`, `CLAUDE.md` (layout of the code), `README.md` or
  `docs/self-hosting.md` where they list features

- [ ] **Step 1: Failing tests** (browser and e2e): the dialogs rest at the bottom with 52px rows, above
      the home indicator; the tree scrolls inside, the buttons stay in view, also at 667 × 375 and with
      the keyboard up; the `[[` list stays above the keyboard; tapping a link does not raise the keyboard
- [ ] **Step 2: Implement** after `phone-notes-create-where`, `phone-notes-link-list` and the dialog
      rules of the handoff; screenshots, light and dark
- [ ] **Step 3: Mark Phase 11b done in `docs/plan.md`**, all checks, commit
      `feat: note dialogs on the phone`
