# 0005 — "Open planner" layout, layouts as data

Date: 2026-10-24 · Status: Accepted

## Context

Daily use: write today's page each morning, consult and tick the week page (which holds a wide
workout table), glance at yesterday occasionally. The [first mockup](../first-mockup.png) (three
day columns + narrow week sidebar) wasted space on mostly empty neighbour days and squeezed the
widest content.

## Decision

Default layout "Open planner": a week strip on top (‹ week › and Mo–Su, no content dots; click
to open a day, hover to peek; a month popover), the week page on the left, the focused day on the
right, both editable, with a draggable splitter whose size is remembered.

Layouts are data: a JSON tree of row/column splits whose panels are relative to the focused
day, e.g. `note(day, 0)` (the focused day), `note(day, -1)` (the day before), `note(week, 0)` (the
week containing the focused day), `note(week, 1)` (the next week). Offset 0 is the selected
page; the others are its neighbours, written in too since 2026-11 (see below). Split sizes are
fractions, at least `MIN_PANE_SIZE` each, addressed by split id when the user drags a splitter. The week strip was
fixed chrome above the tree at first; it is a panel since 2026-11 (see below). Implemented in `packages/core/src/layout.ts`.

Refinement (Phase 1): the focus is just a day. The day/week "granularity swap" of the first
mockup is not needed for the Open planner; it can return as a preset later. Later: more presets (weekly spread, the original
mockup), a user layout editor, and a mobile journal-scroll view (week header ↔ day footer).

Week start and numbering are a user setting (default Monday, ISO weeks), modelled as a
`WeekRule { firstDay, minimalDays }` (the CLDR / java.time model; ISO = Monday/4, US = Sunday/1).

A week note is identified by the **first day of the week** (`2026-10-19`), not by its number
(`2026-W43`): the number depends on the user's rule, so a number-based key would point to
different days after a settings change. The week number is a display label only.

Refinement (Phase 6): after a change of week start, week pages written before it begin on another
day of their week. A week shows the page keyed by its first day or, if there is none, the earliest
page keyed by another of its days; edits keep going to that page. Nothing is re-keyed, so changing
the setting back and forth never moves or merges pages.

Refinement (layout editor, 2026-11): users edit the tree themselves. The editor opens from
Settings (or the palette) and takes the place of the pages: each panel is a placeholder with its
controls, each split has a direction control and keeps its splitters. It works on a draft, saved
or cancelled as a whole like the template editor; meanwhile there is no navigation and no
shortcut, so no note is open while panels come and go.

- A panel has a list of what it shows, a delete button and, on each of its four sides, a button
  that adds a page there and one that moves the panel one step that way (past its neighbour, out
  of its group, or across that whole edge of the screen).
- A panel is also moved by dragging it, with pointer events rather than the browser's drag and
  drop: that one cannot show an opaque card, nor a preview, and does not work by touch. The
  panel follows the pointer as a card; the layout already shows the result, with an empty slot
  where the panel would land. The side is chosen against the places the panels had when the
  drag started, so a preview that moves them cannot flicker under a resting pointer.
- Every change glides: panels are animated from their previous box to the new one ("FLIP", the
  Web Animations API, in `apps/web/src/planner/layoutDrag.ts`), unless the system asks for
  reduced motion. View transitions were tried first and dropped: they freeze the page while
  they run, which does not suit a preview that follows the pointer.
- The operations are pure functions in `packages/core/src/layoutEdit.ts`. A usable layout
  (`layoutProblems`) has a page to write in (offset 0), shows no page twice, so a note never
  has two editors (there is no limit on the number of panels); the editor offers no change that
  breaks this and `LayoutSchema` rejects such trees on the server.

Refinement (calendar panel, 2026-11): a second panel type, `{ type: 'calendar' }`: the month
of the focused day, always open, where clicking a day focuses it and the arrows browse other
months until the focus changes. It shares its grid with the pop-up of the calendar button. A
layout shows it at most once and it is not a page to write in, so a layout still needs one. The
week strip stays fixed chrome above the tree for now. Settings saved with a calendar are not
valid for a release older than this one (it falls back to the default layout while it still
serves during a deploy, ADR 0012), which is acceptable for the minutes that lasts.

Refinement (named layouts, 2026-11): settings keep several layouts (`layouts` in the user
settings, `packages/core/src/layouts.ts`): the presets, which are data in `core` and never
change, and the user's custom layouts, each with an id, a name and its own tree. There is one
active layout per type of screen (desktop, phone), so every desktop shows the same one.

- A preset stores nothing but the splitter sizes the user chose for it (`presetSizes`, by split
  id; sizes that no longer fit the preset are ignored), so moving a splitter never turns it into
  a custom layout. A preset is not edited but duplicated ("Duplicate and edit"): saving makes
  a new custom layout, even unchanged. A custom layout is edited in place.
- Settings shows each layout as a card with a miniature of its pages; clicking it shows that
  layout, its buttons edit or delete it. The name is edited in the layout editor, with the
  arrangement. The editor's "Reset to Open planner" is gone: choosing Open planner does that.
- New layouts start from the one on show and are named "Custom layout N", one past the highest
  number in a name; ids were `custom-N` the same way, and are random since 2026-12: an id is never
  used again, so that a layout made on one device is not taken for one deleted there that another
  device still has (`mergeSettings`). Deleting a layout (after a confirmation)
  shows the default preset on the screens that showed it. A user keeps at most 100 custom
  layouts (`MAX_CUSTOM_LAYOUTS`); at the limit, Settings offers no new layout or duplicate.
- A template edit whose page the active layout no longer shows is closed whenever the active
  layout changes (editor, Settings, another device), so it never comes back stale.
- Migration (ADR 0012): the single `layout` setting stays, always filled by the server with the
  active desktop layout, so the previous release keeps working. Settings saved without `layouts`
  (stored before this change, or saved by a tab still running the previous release, which has
  no reload prompt) are taken in by `adoptLegacyLayout`. Such a tab may show a layout another tab
  has switched away from, so its layout only updates the sizes of the layout with the same
  arrangement (the active one first), and an arrangement no layout has becomes a new custom
  layout (dropped at the limit); no layout's arrangement is ever replaced. The server validates
  the merged result before storing it. Drop `layout` a release later, once no tab can still run
  the old code. Dropped with drawers (2026-12): the server no longer writes or accepts `layout`;
  it is only read from settings stored before named layouts, taken into the default layouts.

Refinement (editable neighbours, 2026-11): neighbours are no longer read-only. Every note page
is written in where it is, and clicking one no longer selects its day. Offset 0 is still the
selected page (`NoteView.selected`, `selectedNote`): a layout needs one (`layoutProblems` is
unchanged), it is marked (`aria-current`, a darker edge), a navigation puts the cursor in it (the
one of the kind the user was writing in) and never in a neighbour, and a template change is
applied from it by default (ADR 0008). A shortcut to move the cursor between panels is still to
come.

Refinement (week strip panel, 2026-11): the week strip is no longer fixed chrome above the
tree but a third panel type, `{ type: 'weekStrip' }`, shown at most once and not a page to write
in. The top bar keeps only the brand, Settings and Sign out; a layout without the strip shows
none, and the "Choose a day" command (the strip's month pop-up) is then not offered.

- It is resized like a page, but never smaller than its content: its share may go down to
  `MIN_STRIP_SIZE` rather than `MIN_PANE_SIZE` (`minimumSize`), as its content keeps it
  readable, and a resize starts from the sizes on the screen, so a strip its content keeps
  bigger than its share follows the pointer at once. Stacked with other panels it lies across;
  beside them it stands, its days one under the other. In the layout editor its placeholder is
  one low row when it lies across.
- The calendar panel's month fills its panel, in both directions.
- Open planner gains it on top (a share of 0.1): a column split `planner` around the strip and
  the `pages` split, which keeps its id, so the splitter sizes saved for it still apply. Custom layouts saved
  before get no strip: no migration, as the only user so far chose (they add it back in the
  editor, under Navigation). A previous release cannot read a layout with the strip and falls
  back to its default layout while it still serves during a deploy, as for the calendar.

Refinement (accordions, 2026-11): a layout group may be an accordion, the first half of the
drawers-and-accordions design (`docs/superpowers/specs/2026-11-27-drawers-and-accordions-design.md`).

- The node type is `accordion` (`{ type: 'accordion', id, direction, children: { node, size }[] }`),
  a group like a split, so the tree code (finding, moving, removing, resizing) handles both and
  `arrangeGroup` replaces `setSplitDirection`: a group is side by side, stacked, or an accordion
  in either direction. Exactly one child is open; each other one shows as a title bar (a
  button, `aria-expanded="false"`) in its place, sized by its content. For page moves only,
  `pageInDirection` models a closed child as taking a fixed share of the accordion
  (`CLOSED_BAR_SHARE`), not the bar's measured size.
- Which child is open is not part of the layout: it is kept per device (localStorage
  `agendina.accordions`, keyed by layout id), as the first child until another is opened.
  A stored id that is no longer a child is ignored.
- Navigating reveals: whatever moves the selected page (navigation, the page moves ⌃⇧H/J/K/L) opens
  the accordion children that hold it (`revealPage`), and clicking a bar puts the cursor in
  the page it opens. On touch it opens without moving the cursor, so no keyboard appears.
  `pageInDirection` places a closed child at its bar, so a page move goes through the bars as
  they are on screen.
- The limit of six pages is removed (`MAX_PANELS`): with accordions, many pages no longer need
  room at once. In a split of 7 or more pages, where the minimum sizes no longer fit, each
  page's minimum is lowered to at most 1 / (2 × pages), so a resize is still kept as asked.
- No compatibility with the previous release was kept, by decision: a layout with an accordion
  is not readable by it.

Refinement (drawers, 2026-12): a layout has up to four drawers, one per screen edge, each hidden
behind a » strip that pushes the other pages aside (same design document).

- The layout is `{ main, drawers }`: `main` is the tree above (type `LayoutNode`, resolved
  `ResolvedNode`), `drawers` maps an edge (`top`, `left`, `right`, `bottom`) to
  `{ node, size, closeOnBlur }`, `node` being a tree of its own. A bare tree, as saved before
  drawers, is read as `{ main: tree, drawers: {} }`; this reads the user's own saved data, it is
  not support for the previous release.
- Rules: every page appears once in the whole layout, drawers included; at least one selected
  page, at most one per kind; the main area always holds a panel (a layout cannot be all
  drawers); no nested drawers. Removing the last page of a drawer removes the drawer. The
  editor operations in `core` take the whole layout and act on whichever area holds the page.
- `size` is the drawer's share of the pages area along its axis, between `MIN_DRAWER_SIZE` 0.1
  and `MAX_DRAWER_SIZE` 0.45 (two open drawers on opposite edges leave the main area at least
  0.1); a new drawer gets `DEFAULT_DRAWER_SIZE` 0.3.
- Geometry (decided 2026-12-02): top and bottom drawers span the full width of the pages area;
  left and right ones sit between them. Reading order: main, then top, left, right, bottom.
- Drawers stay open (amended 2026-12-04, Phase 11): a drawer stays open or closed as the user
  left it, toggled by its » button, ⌘\ or a per-edge command (ADR 0007). Focus or a pointer press
  outside it, and picking a day in it, no longer close it. `closeOnBlur` (once a checkbox in the
  editor, default true) is gone from the editor and ignored; it stays in the contract and the new
  code writes `false` for one release, because the previous release requires it (ADR 0012), then
  becomes optional and is no longer written.
- Which drawers are open is remembered per layout on this device (`localStorage`,
  `planner/openDrawers.ts`, like the accordions' open children), never in the synced settings: a
  drawer opened here stays closed on the phone and other desktops, and toggling writes no
  settings. Without a stored state they start closed. Saving a layout in the editor starts its
  drawers closed. Navigation (and the page moves) opens the drawer holding the selected page at
  once; the » button and the shortcuts slide them (View Transitions through `slide.ts`, the
  `layout-slot` class shared with the accordions; no slide with `prefers-reduced-motion`)
  (decided 2026-12-02, amended 2026-12-04).
- For page moves, a closed drawer is a strip of `DRAWER_STRIP_SHARE` 0.02 at its edge, its pages
  laid out as if open just beyond the screen edge. The side arrows move a page inside its own
  area; dragging can move it between areas.
- The single legacy `layout` setting was dropped with drawers: clients send only `layouts`, and a
  stored `layout` is read only to adopt settings saved before named layouts (ADR 0012).

- Phone journal (decided 2026-12). Presets are per screen: `PHONE_JOURNAL` is offered on the phone
  only and Open planner on the desktop only. A screen's active layout falls back to its
  default when the stored id is not among that screen's layouts (the stored `open-planner` is not
  offered on the phone, which shows its default, Phone journal), so `active.phone` is not
  written: the previous release, still serving during a deploy (ADR 0012), would reject the
  value (the id). A preset never resizes a drawer by itself; sizes stay what the layout says. The one
  exception is the fit: an open drawer holding only the week strip is never smaller than its
  content (`drawerTracks`, `min-content`), on every screen and not only the phone, so the strip is
  not cut or covered by the drawer's button on any phone, upright or sideways. Picking a day (strip, month pop-up, calendar,
  Today) closed a close-on-blur drawer on any screen, unless the drawer held the selected page
  (gone 2026-12-04: drawers stay open); the arrows do not focus the editor, so the phone's
  keyboard stays down.
- Phone journal's strip is fixed (amended 2026-12-03, after trying it on a phone): a drawer was
  one tap too many before every change of day. `PHONE_JOURNAL` has no drawers; a column split
  `phone-journal` holds the strip (share `MIN_STRIP_SIZE`, as tall as its content) above the
  accordion `phone-pages`. On the phone the strip is one row of the week arrows and the days,
  today bold and thinly underlined apart from the selected day's fill, with no written dot (both
  amended 2026-12-03; no screen has the dot any more, amended 2026-12-04, user decision: the
  accessible name still says "written"); its week label, Today and the month button are left
  out (decided by the screen in `WeekStrip`), Today and "Choose a day…" being in the command
  palette, whose month pops up below the strip. The phone shows no splitter, so it never stores
  sizes for the preset; sizes stored for an earlier shape are ignored (`withSizes`). The
  strip-only drawer fit above stays, for desktop drawers. Focus
  mode (ADR 0013) is off on the phone and absent from its Settings: it faded the strip, and the
  first tap on a day only ended it. On every screen the week arrows and the previous/next-week
  shortcuts keep the selected page that is open (`keepOpenPage`; amended 2026-12-03, first phone
  only, the shortcuts added later): a tap never puts the cursor in a page, nor does a reload, so
  the side the desktop would keep is unknown there. Today and picking a day are unchanged. Picking a day opens the day page.

Refinement (week strip switch and two drawers, redesign, 2026-12): the week strip is no longer a
panel but a switch of the layout, and drawers are only at the sides. This replaces what the
refinements above say about the strip panel and about top and bottom drawers.

- A layout is `{ weekStrip, main, drawers }`, `drawers` having at most `left` and `right`. A panel
  is a page or the calendar. `OPEN_PLANNER` is the `pages` split (keeping its id, so the splitter
  sizes saved for it still apply) and `PHONE_JOURNAL` the `phone-pages` accordion, both with the
  switch on. `MIN_STRIP_SIZE` is gone: every pane has the same least size.
- Stored layouts are upgraded when read (`upgradeLayout` in `core`, from `LayoutSchema`), also
  those a tab of the previous release saves. A boolean `weekStrip` marks the new shape; anything
  without it is read as the previous one. A strip panel anywhere turns the switch on and goes,
  and a group or drawer left empty goes with it. The pages of a top drawer go above the main area
  and those of a bottom drawer below it, in a column split sized like the drawers, the main area
  keeping at least `MIN_PANE_SIZE`. A main area left empty takes the top and bottom pages, else
  the left drawer, else the right one. No page is added or lost, so every layout the previous
  release accepted is still accepted: a rejected one would reset all of the user's settings.
- The previous release (ADR 0012) can read what is written now, as `closeOnBlur` is still there.
  A tab or server of that release ignores the switch and shows such a layout without its strip.
  Its client sends all settings on every save, so any change saved from an open tab of that
  release turns the switch off in every custom layout. Presets are unaffected and no page is
  lost.
- Today and the calendar button belong to the strip: they stand beside its days and are hidden with
  it (amended after trying it; the design kept them in the bar). Without the strip, "Today" and
  "Choose a day…" are in the command palette, which opens the month in the same bar.

Still to come: more presets (Phase 12).

## Consequences

- The layout resolver is pure and lives in `core`.
- New layouts need no new rendering code, only new panel types when content types are added.

Refinement (Settings page, 2026-12): Sign out is no longer in the top bar; it is in Settings,
which is a page with categories, and it is still a command. A copy of a layout is named after its
original, "X copy", then "X copy 2" (`copyName`), not "Custom layout N": with "Duplicate", which
adds the copy after the original without applying it, and with "Duplicate and edit" on a preset,
unless another name is typed in the editor. New layouts are still named "Custom layout N".

Refinement (editor with controls for one page, redesign, 2026-12): this replaces what the layout
editor refinement above says about placeholders and about controls on every page.

- The editor has an address of its own, `…/settings/layout/edit`; opened without a draft, it leads
  to Settings, Layout. It shows the real pages, read-only and inert, and controls only on the one
  selected page. A group's arrangement is offered for the innermost group of that page
  (`groupOf`), so a group that holds no page directly cannot be arranged until it does.
- A page is moved by dragging it, or by its Move button and the arrow keys (Enter keeps the new
  place, Esc puts it back). The side buttons "Move page left/right/up/down" are gone.
- Leaving with changes asks first, in every way out but Cancel and Save, through the same guard as
  the template editor (`app/useLeaveGuard.ts`).
- Saving stays in the editor until the server has the layout, so a failed save loses nothing.
  Cancel and Save are off meanwhile (what is under way cannot be undone); Back asks.
- Settings are sent one request at a time (`planner/useSettings.ts`), so that an older one never
  arrives last; a change made meanwhile is sent after.
- All settings are stored at once, so a change is first merged into what the server has by then
  (`mergeSettings` in `core`): a planner left open for days does not undo what another device saved.
  They are also read again when the window gets the focus. There is no revision, so what another
  device saved can still be lost: when both change the same part (one layout is one), when it was
  saved between the reading and the saving here, or since the last reading when a change is sent as
  the page is hidden or closed, which is sent without reading.
- The code is in `apps/web/src/layoutEditor/`.
- Reading and saving the settings are given up together after 10 seconds without an answer
  (`planner/useSettings.ts`) and count as failed, so that they do not hold up later changes. Sign out
  waits at most for the one under way and its own: 20 seconds.
