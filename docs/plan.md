# Agendina — Development Plan

## Context
Agendina is a standalone planner/journal web app (mobile later). It replaces a workflow of a weekly
markdown page (daily notes + weekly objectives + a workout table with checkboxes) next to a
separate calendar. Guiding principle: **as close as possible to a paper journal, with infinitely
many digital pages** — no habit trackers or widgets for now. No integrations with other apps for
now. Personal project, but built as a product: self-hostable server, free hosted version with some
features gated later. Development is test-driven and mostly carried out by AI, so the foundation
(tooling, tests, rules) matters as much as the features.

The first layout sketch ([`docs/first-mockup.png`](first-mockup.png)) is superseded by layout A below.

## Decisions
- **Storage**: the database is the source of truth; note content is stored verbatim as markdown.
  SQLite (built-in `node:sqlite`) for self-host, Postgres for hosted, behind one Kysely schema
  (ADR 0010).
- **Merging / offline**: revisions + line-based three-way merge (git-like). No CRDT.
  Edits in different places merge automatically; overlapping edits keep both versions and show a
  resolve UI — the app never invents text.
- **Stack**: full TypeScript pnpm monorepo. React + Vite frontend, Node + Hono backend, Kysely (ADR 0010),
  Zod-typed API contract shared by client and server, Vitest + Playwright.
- **Editor**: CodeMirror 6 live preview (markdown rendered inline; raw syntax only on the cursor
  line). Built in steps: inline rendering → clickable checkboxes (lists + table cells) → table
  widget + Tab navigation + add row/column → slash menu.
- **Default layout = "Open planner" (A)**: week strip on top (‹ Week 43 › · Mo–Su (no content
  dots, user decision 2026-12-04), click to open a day, hover to peek, 📅 month popover); left
  page = week note, right page = focused day note; both editable; draggable splitter, sizes remembered. Layouts are a JSON tree
  of row/column splits with panels relative to the focus `(date, granularity)`, so other presets
  (weekly spread, original mockup) and a user layout editor come later without rework.
  Mobile later: journal-scroll style (C); tapping the week header opens the week note, with the
  current day selectable in a footer.
- **Weeks**: week start and numbering are a user setting; default Monday / ISO weeks.
- **Shortcuts**: command registry (id, title, context, handler, default bindings) + per-user
  overrides stored in settings + command palette (cmd+K). Match on `event.code`. Defaults use
  **cmd** (opt is taken by AeroSpace). Combos the browser/OS keeps (cmd+T/W/N/Q/H) can't be bound;
  risky ones (cmd+L, cmd+[ ]) show a warning. Defaults verified by Playwright in Chromium, WebKit
  and Firefox.
- **Templates (MVP)**: a template is a note (`kind=template`, one each for day and week) with
  revisions. Pages record `templateId + templateRevision` when created from a template; an empty new
  page gets the template applied. An "Edit template" button on every page → save → three-way merge
  (base = old template, theirs = new template, mine = page) applied to the **current page and
  every future page that already exists**; past pages are untouched. Clean merges apply silently;
  conflicts are collected into one resolve list. Later: a table-aware per-cell merge.
- **Accounts**: multi-user data model from day 1; email + password, httpOnly session cookies,
  argon2. The first user becomes admin; the admin can disable signup.
- **Product**: an entitlements/feature-flag module from day 1, no billing yet. The free/paid
  split and the license (likely AGPL) are decided before public launch.
- **E2E encryption**: future goal. Keep the design ready for it: merge is client-capable (shared
  `core`), and no server feature may depend on reading note content.

## Architecture
```
apps/web        React + Vite SPA (layout renderer, editor, week strip, settings)
apps/server     Hono API, auth, sync endpoints, export, serves the built web app
packages/core   pure domain: periods/week math, focus navigation, merge (diff3), layout tree
                resolver, keymap matching, template propagation — no I/O, used by web + server
packages/contract  Zod schemas + types for every API request/response
packages/db     Kysely table types, migrations, test databases (node:sqlite + Postgres)
e2e/            Playwright tests (Chromium, WebKit, Firefox)
docs/adr/       one ADR per decision above
```
**Data model (first cut)**
- `users(id, email, password_hash, role, created_at)`, `sessions(...)`
- `notes(id uuid, user_id, kind day|week|template, period_key, content, revision,
  template_id?, template_revision?, updated_at, deleted_at?, change_seq)`
  — unique `(user_id, kind, period_key)`; keys like `2026-10-24` (day), `2026-10-19` (week = its first day, see ADR 0005), `template:week`
- `note_revisions(note_id, revision, content, created_at, device_id)`
- `user_settings(user_id, week_start, keymap json, layout json)`
- `entitlements(user_id, feature, ...)`

**Sync-shaped API** (used by the web app now, by offline mobile later):
`GET /notes?kind&from&to` · `PUT /notes/:kind/:periodKey {content, baseRevision}` → `200 {revision}`,
or a merge result, or `409 {conflict: base/mine/theirs}` · `GET /changes?since=cursor` (without
`since`: only the current cursor). The web app polls it while visible to show edits from other
devices (ADR 0014).

## How we work
Test-driven, small PRs: see `CLAUDE.md` (rules and commands) and `docs/developer-guide.md`
(planning, sizing, review). Every phase starts from its acceptance criteria, and gets an ADR when
it makes an architectural choice.

## Status
**MVP released** (Phases 0–6, 2026-10): monorepo and CI, core domain (week math, diff3 merge,
layout resolver), server (auth, notes with revisions/merge/409, changes feed, export), web shell
and live-preview editor, day/week templates with propagation, week-start setting, Docker image
on GHCR, self-hosting guide (`docs/self-hosting.md`). History: `git log` and `docs/adr/`.

Since then: daily use. Small fixes and wishes are logged and triaged in `docs/feedback.md`;
they do not belong here. Only features big enough to need acceptance criteria get a phase.

## Roadmap
Phases are done in this order. Each one is detailed below.

- **Phase 7 — Layout editor**
- **Phase 8 — Several named layouts**
- **Phase 9 — Week strip panel, accordions and drawers**
- **Phase 10 — Mobile view and PWA**, then remove focus mode
- **Phase 11 — UX overhaul: the redesign**
- **Phase 11b — Notes and links**
- **Phase 12 — Layout presets**
- **Phase 13 — Offline sync with client-side merge**
- **Phase 14 — Shortcut editor UI**
- **Phase 15 — Table-aware merge**
- **Phase 16 — E2E encryption**
- **Phase 17 — License decision**
- **Phase 18 — Freemium entitlements and hosted deployment**
- **Phase 19 — Capacitor app** (only if the PWA turns out not to be enough)

### Phase 7 — Layout editor
Layouts are already data (ADR 0005): a JSON tree stored in the user's settings and validated by
`LayoutSchema`. Keep it small: a minimal editor, not a general design tool.

Acceptance criteria:
- A minimal editor can change a split's direction, replace a panel's content (kind and offset),
  add and remove panels, and reset to Open planner. Invalid trees are impossible to build in the
  UI and still rejected by `LayoutSchema` on the server.
- Every layout has at least one editable page and at most one per kind (day, week), so a note
  never has two editors. Layouts without a day page or without a week page stay valid, as today.
- The editor opens from a button in Settings and takes the place of the pages, like the template
  editor (Cancel / Save layout): panels are placeholders with their controls, and nothing else
  can be done meanwhile (no navigation, no shortcuts).

Done (PR #58): the layout editor (ADR 0005, `packages/core/src/layoutEdit.ts`). A layout shows
no page twice (the limit of six pages is gone, Phase 9). Pages are added and moved with buttons on their four sides,
or dragged, with a live preview. Also a calendar panel: the month of the selected day, always
open (ADR 0005).

### Phase 8 — Several named layouts
Settings hold one layout tree today, with the splitter sizes inside it. This phase lets users
keep several, which the phone (Phase 10) and the presets (Phase 12) both need.

Acceptance criteria (decided 2026-11-10):
- Settings keep several layouts, each with a name and its own splitter sizes, so switching never
  loses an arrangement.
- Users can create as many custom layouts as they like, named "Custom layout 1",
  "Custom layout 2", … by default. A layout list in Settings shows them all; users can rename
  and delete their own layouts. Deleting the active one switches to the default layout.
- Presets (Open planner for now) cannot be changed: editing one saves the result as a new
  custom layout.
- There is one active layout per screen type (phone, desktop), saved in the settings, so every
  desktop shows the same layout and, from Phase 10, every phone too.
- Constraint (ADR 0012): while a deploy rolls out, the previous release still reads the single
  `layout` setting, so the new code keeps it filled with the active desktop layout until a
  release later.

Done (branch `feat/named-layouts`): named layouts (ADR 0005, `packages/core/src/layouts.ts`):
layout cards in Settings with a miniature of each (choose, Edit, Delete with confirmation, New
layout; presets offer "Duplicate and edit"), the name edited in the layout editor, Open planner
as the only preset. Done with drawers: the single `layout` setting is dropped (only read from
settings stored before named layouts), so a layout whose selected page is in a drawer is saved.

Right after it, a small PR: **neighbour pages become editable**. The days and weeks before and
after the selected one (offset ≠ 0) are no longer read-only, and clicking one no longer selects
its day: it is written in where it is, like the selected page.

Done (branch `feat/editable-neighbours`, ADR 0005 and 0008): every note page is written in;
the selected one (offset 0) keeps a darker edge and is where navigation puts the cursor. The
template editor became a pop-up: a first template starts empty, and "Save and apply from …"
applies it from the selected page or from a day or week picked in the calendar of its arrow.
Then (branch `feat/page-moves`): ⌃⇧H/J/K/L put the cursor in the page to the left, below, above
or right, as laid out on screen (`packages/core/src/pageMoves.ts`, ADR 0007).

### Phase 9 — Week strip panel, accordions and drawers
Panels the mobile view needs, useful on desktop too.

Acceptance criteria (decided 2026-11-11):
- The week strip becomes a panel type (`{ type: 'weekStrip' }`), placed and moved like the
  others, at most once per layout and not a page to write in. On the phone (Phase 10) it is the
  day footer. A layout without it shows no strip.
- It is resized like the other panels, never smaller than its content. Stacked above or below
  them it is a horizontal bar; beside them it stands vertically (days one under the other).
- The calendar panel's month fills its panel in both directions (it stopped at 22rem).
- The top bar stays, slimmer: the brand, Settings and Sign out. Open planner gains the strip on
  top of its pages (its `pages` split keeps its id, so saved splitter sizes still apply).
  Custom layouts saved before this get no strip (no migration: one user so far, who chose this);
  they add it in the layout editor, under Navigation.
- Collapsible panels are dropped: accordions and drawers replace them, designed in
  `docs/superpowers/specs/2026-11-27-drawers-and-accordions-design.md`.
- All of these stay expressible in the same layout tree, validated by `LayoutSchema`.

PRs: 1. the week strip panel; 2. accordions; 3. drawers.

Done (branch `feat/week-strip-panel`, ADR 0005): the week strip panel. Done (branch
`feat/accordions`, ADR 0005): accordions, and the six-page limit removed. Done (branch
`feat/drawers`, ADR 0005): drawers. Next: Phase 10.

### Phase 10 — Mobile view and PWA
Designed in `docs/superpowers/specs/2026-12-03-mobile-view-and-pwa-design.md`; implementation plan
in `docs/superpowers/plans/2026-12-03-mobile-view-and-pwa.md`.

Acceptance criteria (decided 2026-12-03):
- A phone is a device whose screen's short side is under 600 CSS px, decided once per load from
  the screen, not the window: a phone turned sideways stays a phone, an iPad and a narrowed
  desktop window are desktops.
- Every phone shows **Phone journal**, a preset for the phone only: the week strip fixed on top
  as one compact row (week arrows and days, today marked apart from the selected day), and the
  day and week pages stacked in an accordion (day first), so one page is visible at a time.
  Tapping the week's title bar opens the week note. Today and "Choose a day…" are in the command
  palette on the phone (amended 2026-12-03 after the device check: the strip was in a top
  drawer, one tap too many).
- The phone offers no layout editor, no layout picker and no desktop preset; the desktop never
  lists Phone journal. `active.phone` is not written yet (the previous release would reject it).
- Picking a day (strip, its month pop-up, the calendar panel, Today) in a drawer set to close on
  blur closes that drawer, on any screen (desktop drawers since 2026-12-03, the phone has none),
  unless it holds the selected page; the arrows do not.
- Everything else works on the phone: writing, ticking, templates, Settings (without its Layout
  section), the command palette (a button in the top bar), the text size, export. Settings and
  the template editor fill the phone's screen; room for the notch; tap targets for a finger.
- Installable on every screen (PWA). Without a connection it opens to an offline screen and
  loads by itself once the connection is back. Only the app's own files are cached, never `/api`.
  Updates take over on the next open, never reloading an open page. The service worker has an
  off switch.

PRs: 1. docs; 2. fitting the phone; 3. Phone journal; 4. installable app. Real-device checks on
production after each merge. Right after it: remove focus mode (ADR 0013).

Removing focus mode, acceptance criteria (decided 2026-12-04; it was less useful than expected,
and the app stays small):
- Nothing dims, hides or fades while writing, on any screen: the buttons and the mouse pointer
  stay as they are, and a click or tap right after typing acts at once.
- Settings has no Focus section, on any screen.
- `focusMode` leaves the settings contract. Stored settings that still hold it load as before,
  without it, and a client that still sends it (an open tab of the previous release) is accepted:
  the key is dropped, not stored. The previous release, reading settings without it, falls back
  to its default, so it keeps working while production migrates (ADR 0012). Nothing to clean up
  a release later: settings are one JSON value, and the next save leaves the key out.
- What the focus mode tests also covered stays covered: a save without a connection shows the
  offline status (E2E), and a tap on a checkbox ticks it once without focusing the editor (E2E,
  touch).

Done (PR #68): docs. Done (branch `feat/phone-fit`): fitting the phone (screen detection, a
palette button, full-screen Settings, template editor and palette, safe areas, finger-sized
targets, phone E2E projects on an iPhone and a Pixel). Done (branch `feat/phone-journal`):
Phone journal (ADR 0005, `PHONE_JOURNAL` in `packages/core/src/layout.ts`: the week strip fixed on
top as a compact row, the day and week in an accordion; picking a day closes a desktop drawer;
phone journeys in E2E).
Done (branch `feat/pwa`, ADR 0015): installable app (manifest and icons, a service worker that
caches only the app's own files with an off switch, the offline screen), pending the user's
try-out on their phone. Done (branch `feat/remove-focus-mode`): focus mode removed (ADR 0013).

### Phase 11 — UX overhaul: the redesign
Settings and the layout editor had grown one feature at a time. The overhaul became a redesign of
the whole app (2026-12-22): the design is in `docs/design/` (start with `HANDOFF.md`), the
implementation plan in `docs/superpowers/plans/2026-12-22-redesign.md`. The first design
(`docs/superpowers/specs/2026-12-04-settings-and-layout-editor-design.md`) still holds where the new
one says nothing.

Guiding principle: no bloat. The layout abilities stay (the app is meant for other people too); what
goes is how much shows at once and doing the same thing two ways.

Acceptance criteria (decided 2026-12-04, revised 2026-12-22). The user tries each PR, so the look is
settled in review, and any criterion may change with it. Tests pin behaviour, not looks.

- **Drawers stay open** as the user left them, remembered per layout on this device; ⌘\ toggles
  them. Done (PR #77).
- **One look**: the colours, type and controls of `docs/design/`, in light and dark, on the desktop
  and the phone. Green marks what is applied, selected or focused, and nothing else.
- **One top bar** holds the name, the week strip, Today, the calendar and Settings. The week strip is
  a switch of each layout, no longer a page; Today and the calendar go with it, and stay in the
  command palette.
- **Drawers on the left and right only.** A closed one names the pages inside it. Layouts saved with
  a week strip panel, or with top or bottom drawers, are upgraded when read and lose no page.
- **Quieter pages**: "Saved" and "Aa" show only on the page being written in; a problem saving always
  shows.
- **Settings is a full page** with categories (General, Layout on the desktop only, Templates, Your
  pages, This server for admins) and Sign out. On the phone the categories are a list, each with a
  way back. Opening it never loses unsaved text or a conflict on the pages.
- **Layout cards** show all their actions; the one in use is marked "Applied"; a deletion is confirmed
  on its card.
- **Templates are edited in Settings**, with a Day/Week switch and everything the pop-up did; the
  pop-up goes. Leaving with unsaved changes asks first.
- **A quieter layout editor**: the pages look like the planner's, with what is written in them. Only
  the selected page shows its controls, and the arrangement only for its group. Dragging has a
  keyboard alternative. Save and Cancel return to Settings, on Layout.
- **Conflicts** show formatted text with the differing words marked, for pages and templates.
  "Keep both" stays the default.
- **Sign-in, first run, offline, the command palette and the calendar** follow the same look. On the
  phone the palette leaves out shortcuts and the commands to move between pages.

PRs: 1. docs and assets; 2. colours, type and controls; 3. the top bar and the layout data; 4. the
planner's pages; 5. the Settings page; 6. templates in Settings; 7. the layout editor; 8. conflicts;
9. sign-in, offline, palette and calendar. ADR notes come with the PRs that change the behaviour.

Before the redesign (branch `feat/drawers-stay-open`): drawers stay open, ⌘\ and the per-edge
commands, open drawers remembered per layout on this device (`planner/openDrawers.ts`; ADR 0005,
0007). Next: PR 2.

Done (branches `feat/design-tokens`, `feat/top-bar`, `feat/planner-pages`, `feat/settings-page`,
`feat/templates-in-settings`, `feat/layout-editor-redesign`, `feat/conflict-screen`,
`feat/remaining-screens`): the redesign, PRs 2 to 9 (#80 to #87). Next: Phase 11b.

### Phase 11b — Notes and links
Things without a date have no home, so they are copied from one week to the next so as not to lose
them. This phase gives them one. It comes before the presets by the user's choice (2026-12-26); the
other phases keep their numbers.

The screens and what was decided about them are in `docs/design/` (`HANDOFF.md`, section "Notes and
links"; screens `notes-*` and `phone-notes-*`). The data, the API, the PRs and what to look for in
review are in `docs/superpowers/specs/2026-12-26-notes-and-links-design.md`.

Acceptance criteria (decided 2026-12-26). The user tries each PR, so the look is settled in review.

- **Notes** have a title and markdown text and belong to no day or week. Any note can hold others.
  The top of the tree, "Notes", can be edited but not moved or deleted.
- **A note shows** its text, then the notes inside it as a grid of cards with a preview, then what
  links to it. One button, "+ New note here", makes a note inside the one on show.
- **Two new panels** in the layout editor: the notes browser, to move around the tree without
  editing the layout, and the pinned note, which always shows the note chosen for it.
- **A note opens** where it already is on screen, else in the notes browser, else over the pinned
  note, else over the page it was opened from, whose edge is the way back. A note never has two
  editors, and covering a page loses none of its text.
- **Links**: `[[` finds notes, weeks and days, and can create a note. Links keep the words the user
  wrote after a rename or a move, and still work. Web links open in a new tab; unsafe addresses do
  nothing.
- **Linked from** shows on notes, days and weeks, with the lines that link there. A switch in
  Settings hides it.
- **Moving and deleting**: "Move to…" picks a place in the tree. Deleting always asks, says how many
  notes go, and leaves the words of the links to them.
- **By keyboard**: ⌃⇧H/J/K/L go to the notes browser and on from it. "Open Notes", "New note
  here", "Move to…" and "Delete note…" are in the command palette, without a default shortcut.
  Shortcuts work in a note's title too, and going to another day by one leaves the note and the
  cursor in it alone.
- **The phone** has Notes in its accordion, above the day and the week.
- The export holds the notes in folders like the tree. The server never reads a note's text: the
  client sends it the list of links.

PRs: 1. docs and ADRs; 2. storage and API; 3. the notes browser; 4. moving and deleting; 5. links;
6. linked from; 7. the pinned note; 8. the phone.

Done (branches `docs/notes-and-links`, `feat/notes-storage`, `feat/notes-browser`,
`feat/notes-move-delete`, `feat/page-links`, `feat/linked-from`, `feat/pinned-note`,
`feat/phone-notes`; ADR 0016, 0017): notes and links, PRs 1 to 8 (#89 to #96), pending the user's
try-out on their phone. Then the review of the whole phase: `fix/start-on-newer-database`, merged
before #90, and PR 9, `fix/notes-review`. Next: Phase 12.

### Phase 12 — Layout presets
Today only Open planner is offered. Keep it small: a few desktop presets, built on the layout
editor and the named layouts (Phase 8).

Acceptance criteria (to be refined with the user before writing tests):
- Settings lists the available presets (Open planner plus a few more, chosen when this phase
  starts; a seven-day weekly spread would need a new panel type, see ADR 0005); choosing one
  applies immediately and is kept after reload and on other devices.
- A preset needs no new rendering code unless it introduces a new panel type; presets live in
  `packages/core` as data, with tests that each resolves for any focus day and week rule.
- The layout editor can reset to any preset, not only Open planner.
- Switching presets never loses note content.

### Phases 13–19
- **Phase 13 — Offline sync with client-side merge**: needs an ADR first; must say how merging
  would work under E2E encryption (the server cannot merge what it cannot read). Before
  starting: review merge correctness (property tests in `core`), as merges become far more
  frequent.
- **Phase 14 — Shortcut editor UI**: per-user overrides already exist in settings (ADR 0007).
- **Phase 15 — Table-aware merge**: per-cell merge for tables, also for template propagation.
- **Phase 16 — E2E encryption**. Before starting: check that no server feature reads note
  content.
- **Phase 17 — License decision** (likely AGPL), before any public launch.
- **Phase 18 — Freemium entitlements and hosted deployment**. Before starting: a security review
  of auth, sessions and export.
- **Phase 19 — Capacitor app**: only if the PWA turns out not to be enough.
