# Agendina: design brief

## What I'm asking for

1. **Redesign Settings** (desktop and phone).
2. **Redesign the layout editor** (desktop only).
3. **Propose a better look for the app as a whole**: the planner, its week strip, pop-ups and controls, so all of it feels like one product.

Please start with two or three distinct visual directions, each shown on the same three screens: the default planner, Settings on its Layout category, and the layout editor with a complex layout. Once I pick one, develop it into the full set of screens listed at the end.

The screenshots show the app as it is today, with invented content. (They are not in the repository.)

## The product

Agendina is a planner and journal for the web that should feel **as close as possible to a paper journal, with infinitely many digital pages**. There is a page for each week and a page for each day. You open it and write.

- **The default view is an open planner**: the week's page on the left, the day's page on the right, a strip of days on top.
- **Pages are markdown, shown formatted as you type.** They hold headings, to-dos, tables with checkboxes, quotes and plain prose. Pages save by themselves.
- **Templates**: new day and week pages start from a template. Changing a template can also update existing pages from a chosen day or week on.
- **Layouts**: on a desktop, people can arrange which pages are on screen and save several named layouts.
- **Keyboard friendly**: shortcuts and a command palette (⌘K).
- **Phone**: installable, with one page open at a time.
- It is self-hostable. Today its author is the main user, but it is built for other people too.

**Principle: no bloat.** Every control must earn its place, and removing beats adding. No habit trackers, widgets, streaks or dashboards.

## The look today

Crisp and monochrome: a grey desk, white pages with a 1px border, near-black ink. Light and dark follow the system.

| Token | Light | Dark |
|---|---|---|
| Desk (background) | `#ededed` | `#1a1a1a` |
| Page | `#ffffff` | `#222222` |
| Ink | `#1f1f1f` | `#ececec` |
| Soft ink | `#696969` | `#9a9a9a` |
| Rules, borders | `#e0e0e0` | `#2e2e2e` |
| Chip, selection | `#e2e2e2` | `#2c2c2c` |
| Danger (the only colour) | `#a23b2a` | `#e08a7a` |

- **Fonts**: Inter for the interface, Source Serif 4 for page titles and everything you write.
- **Corner radius**: 6px for pages, 8px for main buttons.
- **Shadows**: only on things that float, such as pop-ups.

The calm of the writing pages works and is worth keeping. The palette, spacing, type scale and controls are open to change.

## Problem 1: Settings

*Screenshots 10, 11, 12, 15 and 33. Templates: 13, 14 and 34.*

Settings grew one section at a time into a single narrow, scrolling column.

- Every section sits in an outlined box with its title cut into the border, like a default web form.
- A rarely changed week setting carries as much weight as choosing a layout.
- The title and Close button scroll out of view.
- Controls look like browser defaults, and the download link is default blue.
- A layout card's actions (Edit, Duplicate and edit, Delete) are not visible until you point at the card.
- Editing a template or a layout closes Settings and does not bring you back.

### What Settings contains

| Category | Contents |
|---|---|
| **General** | Week starts on (Monday to Sunday). Week 1 is (first week with 4 days, and other rules). |
| **Layout** (desktop only) | Cards with a miniature of each layout: choose, edit, delete with confirmation, new layout. The built-in "Open planner" cannot be changed, only duplicated and edited. |
| **Templates** | The day template and the week template, each edited in a full text editor. |
| **Your pages** | Download all pages as markdown files in a zip. |
| **This server** (admins only) | Whether anyone can create an account. |

A **Shortcuts** category will come later, so leave room for it.

### Direction so far

- A larger pop-up with a sidebar of categories, one category at a time, no scrolling on a desktop.
- Plain rows instead of boxes: label on the left, control on the right, a short explanation below where needed.
- The layout in use is clearly marked "Applied". A muted green is an option.
- Templates are edited inside Settings, not in a second pop-up. This needs a way to switch between day and week, the "Save and apply from week 52" button with its calendar, and a warning before unsaved changes are lost.
- On the phone, Settings fills the screen: a list of categories, each opening with a way back.

## Problem 2: the layout editor

*Screenshots 20 (simple), 21 (complex), 22 (dragging) and 23 (dark). Compare 21 with 05, which is the same layout in use.*

Every page shows all its controls all the time.

- Each page carries a "+" and an arrow on all four sides, a dropdown and a red "Delete page" button: ten controls per page. The six-page example has sixty, before counting the group controls.
- "Delete page" is the loudest thing on screen, although it only takes the page off the layout and nothing written is lost.
- Nested dashed frames, each with an "Arrange pages" dropdown, show the internal structure rather than the result.
- In small pages the controls are cut off.
- The header takes about a quarter of the height, so the pages being arranged are squeezed.
- The "+" signs that add a drawer are tiny and unexplained.
- It does not look like the planner it is arranging.

### What the editor must be able to do

- **Choose what a page shows**: the selected day or week, a day or week before or after it, a calendar, or the week strip.
- **Add** a page on any side of another, **remove** it, and **move** it by dragging.
- **Resize** pages by dragging between them.
- **Arrange a group** of pages: side by side, stacked, or as an accordion (one open at a time, the others shown as title bars) in either direction. Groups can be nested.
- **Drawers**: up to one on each edge of the screen, holding pages that can be hidden and shown. Add, resize and remove them.
- **Name** the layout, then save or cancel. Nothing changes until it is saved.

### Direction so far

- Only the selected page shows its controls. The others are plain sheets that look like the planner's own pages.
- The arrangement control appears only for the group holding the selected page.
- The header fits on one line: name on the left, Cancel and Save on the right.
- A drawer's controls show only when something inside it is selected.
- Saving or cancelling returns to Settings, on the Layout category.

These abilities must all stay, and must not be hidden behind an "advanced" mode. How they are presented is open, including ideas that replace the direction above.

## The rest of the app

*Screenshots 01 to 08, and 30 to 32.*

Things I would like a fresh look at:

- **Vertical space**: the top bar and week strip take a good share of the height before the first page starts. The top bar holds only the name, Settings and Sign out.
- **Consistency**: the planner feels considered, while Settings, the template pop-up and the layout editor each feel like a different app.
- **Page furniture**: the "Aa" text size button and the "Saved" label repeat on every page.
- **Spacing in the text**: headings leave a lot of space before the list or table under them.
- **Accordion bars and drawers** (04, 05): a closed drawer is almost invisible at the screen's edge.
- **Conflict screen** (07): shown when the same lines changed on two devices. It falls back to raw markdown in a monospaced font.
- **Phone command list** (32): shows keyboard shortcuts, which mean little on a phone.

## Constraints

- **Light and dark** versions of everything.
- **Accessible**: everything works by keyboard, visible focus, readable contrast, finger-sized targets on the phone. Dragging always has a keyboard alternative.
- **Fonts must be free to bundle** (open licence). The app loads nothing from third parties.
- **Buildable with React and plain CSS**, using design tokens as CSS variables.
- **The phone has no layout editor and no layout choice.** It always shows the day and week pages, one open at a time.
- **The interface is in English**, but leave room for longer words in other languages.

## What comes next in the project

Released and in daily use. The current phase is the overhaul this brief is about:

1. Drawers that stay open: done.
2. **Settings with categories**: next.
3. **Templates inside Settings.**
4. **A quieter layout editor.**

After that, the features most likely to need a place in the design:

- **More built-in layouts** to choose from, beyond "Open planner".
- **Working offline**, then syncing. Conflicts may become more common.
- **A shortcut editor**, as a new Settings category.
- **End-to-end encryption**, and later free and paid plans.

## Screens to deliver

Desktop at 1440 × 900 and phone at 393 px wide, in light and dark:

1. Planner, default layout.
2. Planner with a drawer open and an accordion.
3. Settings: General, Layout and Templates, including confirming a deletion.
4. Layout editor: a simple layout, a complex one, a page selected, and a page being dragged.
5. Phone: a day page, the Settings list, and one Settings category.
6. A small component sheet: tokens, buttons, selects, rows, cards, pop-ups and focus states.

## Screenshot index

| File | Shows |
|---|---|
| `01-planner-default` | Default layout: week and day |
| `02-planner-month-popover` | Picking a day from the month |
| `03-command-palette` | Command palette (⌘K) |
| `04-planner-custom-drawer-closed` | A custom layout, its left drawer closed |
| `05-planner-custom-drawer-open` | The same layout, drawer open |
| `06-planner-default-dark` | Default layout, dark |
| `07-conflict-resolver` | The same lines changed on two devices |
| `08-sign-in` | Sign in |
| `10-settings-top` | Settings, top |
| `11-settings-scrolled` | Settings, scrolled to the end |
| `12-settings-delete-layout-confirm` | Confirming a layout's deletion |
| `13-template-editor-popup` | Editing the week template |
| `14-template-editor-apply-from` | Choosing the week to apply it from |
| `15-settings-dark` | Settings, dark |
| `20-layout-editor-simple` | Layout editor, default layout |
| `21-layout-editor-complex` | Layout editor, with a drawer and an accordion |
| `22-layout-editor-dragging` | Dragging a page to a new place |
| `23-layout-editor-complex-dark` | Layout editor, dark |
| `30-phone-day` | Phone, day page open |
| `31-phone-week` | Phone, week page open |
| `32-phone-commands` | Phone, command list |
| `33-phone-settings` | Phone, Settings |
| `34-phone-template-editor` | Phone, editing the week template |
