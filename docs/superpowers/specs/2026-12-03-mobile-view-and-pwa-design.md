# Mobile view and PWA — design

Date: 2026-12-03 · Refines Phase 10 in `docs/plan.md`.

## Intent

Agendina on the phone, used every day, installed on the home screen like an app. The phone is
**its own design, not a shrunken desktop**: one page at a time, a week strip always on top for
changing day, and none of the desktop's layout machinery. It is built from what Phase 9 added
(week strip panel, accordions, drawers), so the phone view is a layout, not a special case.

## Goals

- A phone shows one layout, **Phone journal**: the week strip fixed on top as one compact row,
  and below it the day page and the week page stacked in an accordion (day first), so one is open
  at a time (amended 2026-12-03 after the device check, see "Changing day").
  Tapping the closed page's title bar opens it: this is the plan's "tapping the week header opens
  the week note".
- Everything the desktop does besides arranging layouts is available on the phone: writing,
  ticking, templates, Settings, the command palette, the "Aa" text size, export.
- Installable as a standalone app (PWA) that always opens, even without a connection.

## Non-goals

- No layout editor and no layout picker on the phone; the desktop presets are not offered there.
  With a single phone layout a picker would be clutter (decided 2026-12-03). If phone layouts
  multiply (Phase 12), a picker appears in phone Settings, on the phone only.
- No redesign of Settings or the template editor: they are only made to fit a phone (Phase 11
  reworks them, see "Notes for Phase 11").
- No offline editing or cached notes (Phase 13).
- No swipe gestures: they would get in the way of editing text (decided 2026-12-03).

## Anti-goals

- The keyboard popping up when the user only wanted to look, tick or change day.
- The desktop changing in any way the user would notice, except the installable app and the
  drawer rule, both stated below.
- A narrow desktop window suddenly switching layouts while the user types.

## What counts as a phone

Decided once per page load from the **device's screen, not the window**: a phone is a device
whose screen's short side is under 600 CSS px (`Math.min(screen.width, screen.height) < 600`).
So every phone, in either orientation, is a phone; an iPad is a desktop (desktop layout, editor
and all); a desktop window dragged narrow stays a desktop. The screen type is injected through
`AppProviders` (like `platform`), so app tests render either view.

## The phone layout

- A new preset in `packages/core`, `PHONE_JOURNAL` (id `phone-journal`), data like Open planner:
  `{ main: split(column)[ weekStrip, accordion(column)[ note(day, 0), note(week, 0) ] ],
drawers: {} }`, the strip with the least share, as tall as its content (amended 2026-12-03:
  it was in a top drawer).
- Presets belong to a screen type. The phone shows only phone presets; desktop Settings lists
  only desktop presets, so Phone journal never appears there, nor in the desktop's fallbacks.
  The split is the client's (`core`); the server's validation stays as it is (my call).
- **`active.phone` is not written in this phase.** The phone shows `active.phone` when it names a
  phone preset, otherwise Phone journal. Every account stores `open-planner` there today (the
  default, never chosen: there was no phone view), so all phones show Phone journal with no
  migration. This also keeps the previous release working during a deploy (ADR 0012): its
  `Layouts` validation rejects an `active` id it does not know, so writing `phone-journal` there
  must wait until a release after this one (that is, until a picker needs it).
- The phone shows no splitter, so it stores no sizes for its preset (amended 2026-12-03).
- Which accordion child is open is kept per device, as today (first child, the day, until the
  week is opened). Picking a day reveals the day page, as navigation does today.

## Changing day

Tap a day in the strip: that day's page shows, with no keyboard (touch navigation does not focus
the editor, as today).

Amended 2026-12-03 after the device check: the strip was first in a top drawer (» strip) that
closed when a day was picked; on a real phone that was one tap too many. The strip is now always
there, fixed on top as one compact row: the week arrows and the seven days (short weekday and
date; no written dot, amended again 2026-12-03), today bold with a thin underline under its date,
apart from the selected day's fill, and no coloured flash on a tap. The arrows keep the page that
is open, on every screen (the week stays open on the next week); picking a day, Today or "Choose a day…" opens the
day. Its week label, "Today" and
the month button are left out on the phone; Today and "Choose a day…" are in the command palette
(its button in the top bar), and the month pops up below the strip. The rule below stays, for
desktop drawers. Focus mode is off on the phone, with no section in its Settings (the stored
setting still drives the desktop): it faded the strip, and the first tap on a day only ended it.

- **New rule (my call): picking a day inside a drawer set to close on blur closes that drawer,**
  on any screen. Today such a drawer closes only on a press outside it, so the user would have
  to tap the page after every change of day. The rule holds for picking a day in the week
  strip, in its month pop-up, in the calendar panel, and for "Today"; the arrows (‹ ›) do not
  close it, so the user can browse weeks or months first. On the desktop this changes behaviour
  only for a drawer holding a strip or calendar with close-on-blur on, where the next click in
  the pages would have closed it anyway.

## Everything else on the phone

- **Top bar**: stays as on the desktop (brand, Settings, Sign out), plus a **command palette
  button** on the phone only (no ⌘K without a keyboard). We look at it on a real phone and adjust
  later; hiding it while typing is an idea to try then, not part of this phase.
- **Settings** and the **template editor** pop-ups fill the screen on the phone, same content,
  scrolling where needed. Phone Settings has **no Layouts section**. Focus mode is off on the
  phone and its Settings have no Focus section (amended 2026-12-03, see "Changing day"); it is
  removed everywhere right after this phase (ADR 0013).
- The palette offers no layout commands on the phone (edit layout, choose layout).
- **Export** stays a download link (`/api/export`); check it works in the installed app on iOS
  and Android, which handle downloads differently from the browser. Dropping it from the phone
  is acceptable if it cannot be made to work (decided 2026-12-03).
- **Fitting the phone**: room for the notch and the home bar (`viewport-fit=cover`,
  `env(safe-area-inset-*)`), tap targets big enough for a finger (title bars, the » strip, the
  strip's days, top bar buttons), pages fill the screen without the page itself scrolling
  sideways. The text being written stays above the on-screen keyboard: check on iOS, where the
  layout viewport does not shrink with the keyboard.

## Installable app (PWA)

On **every screen**, not only phones (decided 2026-12-03): an iPad installs too, and desktop
Chrome and Edge offer "Install Agendina", giving it its own window. On the desktop this is the
one stated exception to "no visible change": the install button, and the offline screen instead
of the browser's error page on a reload without a connection. E2E tests that simulate a lost
connection must account for the service worker.

- A web app manifest: name "Agendina", standalone display, start URL `/`, theme and background
  colours from the theme (ADR 0013), icons.
- **A placeholder icon** drawn by us (a letter "A" on paper-coloured ground), as SVG plus the PNG
  sizes installers need (192, 512, a maskable one, an Apple touch icon) and a favicon. The user
  replaces it later.
- **A service worker that caches the app's own files** (HTML, JS, CSS, fonts, icons) so the
  installed app opens without a connection. It never caches `/api` responses: no note text is
  stored on the device (E2E-encryption guardrail, and Phase 13 owns offline data).
- **An off switch**, shipped with the first service worker: deploying a change can make the
  installed worker drop its cached files and unregister, so a faulty worker never leaves the
  phone stuck on a broken copy (decided 2026-12-03). How it is triggered is the builder's call;
  the ADR documents how to use it.
- Opened without a connection, the app starts and says it is **offline** (no notes, no sign-in
  form), and loads normally once the connection is back, without the user restarting it.
- Updates: each deploy (every green commit, ADR 0012) changes the cached files; the new version
  takes over on the next open or reload, without a prompt. A tab still running the old version
  is the same situation as today's deploys.
- How the service worker is built (by hand or a library such as `vite-plugin-pwa`) is the
  builder's call; a library choice gets an ADR.
- Service workers need HTTPS (or localhost): a self-hosted instance served over plain HTTP gets
  no install and no offline start, but otherwise works as today. Say so in
  `docs/self-hosting.md` (my call).
- Known platform fact: on iOS the installed app does not share cookies with Safari, so the user
  signs in once inside it. Sessions renew themselves while used, so that is once.

## Testing

Per CLAUDE.md, test-first:

- `core`: the Phone journal preset resolves and passes `layoutProblems` for any day and week rule;
  the phone/desktop preset split and the `active.phone` fallback.
- App tests (jsdom, phone injected): the phone shows Phone journal whatever the desktop shows; no
  Layouts section, no layout commands, a palette button; picking a day in the fixed strip shows
  the day without focusing the editor; tapping the week's bar opens the week.
- Browser tests (Chromium) where real touch, focus or layout matters (keyboard not raised when
  changing day in the fixed strip).
- E2E: Playwright phone projects (an iPhone profile in WebKit, a Pixel profile in Chromium) for
  the phone journeys; in Chromium, the manifest is valid, the service worker installs and the app
  opens offline to the offline screen.
- Real-device checks happen on production after each merge (decided 2026-12-03): every merge to
  `main` deploys, there are no preview URLs, and the user is the only user. The user tries the
  whole phase on their own phone before it is closed.

## Constraints

- Product guardrails (CLAUDE.md): notes verbatim, no server feature reading note content, cmd
  shortcuts unchanged on the desktop.
- ADR 0012: the previous release keeps working during a deploy (see `active.phone` above).
- ADR 0005 gets a refinement section for the phone layout; the PWA gets an ADR (service worker,
  caching rule, update behaviour).

## PRs, in order

Ordered so that no release in between leaves the phone half-done: the fitting work lands while
the phone still shows the desktop layout, then the phone layout, then the installable app.

1. **Docs**: this design, the refined acceptance criteria in `docs/plan.md`, the implementation
   plan.
2. **Fitting the phone**: screen detection, full-screen Settings and template editor, the
   palette button, safe areas, tap targets, keyboard check.
3. **Phone view**: the Phone journal preset and per-screen presets, no Layouts section and no
   editor or layout commands on the phone, the fixed compact week strip.
4. **Installable app**: manifest, placeholder icon, service worker with its off switch, offline
   screen, ADR.

Then, as its own PR: remove focus mode (ADR 0013).

## Notes for Phase 11

- Settings and the template editor were only made to fit the phone; design them for it.
- The top bar on the phone (keep, shrink, or hide while typing) is to be decided after use.
- A phone layout picker (and whether custom phone layouts exist) once there is more than one.

## Left to the builder

- Title bar and strip sizes on touch.
- How the offline screen looks, and how the app notices the connection is back.
- How the service worker is built, within the caching rule above.
- Test layering per CLAUDE.md.
