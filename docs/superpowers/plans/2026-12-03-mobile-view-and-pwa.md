# Mobile view and PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agendina on the phone as its own one-page-at-a-time view (Phone journal), and installable
as an app that opens without a connection.

**Architecture:** The screen type (`desktop` | `phone`) is decided once per load from the device's
screen and injected through `AppProviders`. The phone shows a new preset, Phone journal, built only
from Phase 9 pieces (a top drawer with the week strip, an accordion of the day and week pages);
presets belong to a screen type in `packages/core/src/layouts.ts`. The PWA is `vite-plugin-pwa`
(Workbox precache of the app's own files, never `/api`), with its `selfDestroying` option as the
off switch.

**Tech Stack:** React 19, Vite 8, Vitest (jsdom + browser mode), Playwright 1.64, Hono,
`vite-plugin-pwa` (new, ADR 0015).

**Spec:** `docs/superpowers/specs/2026-12-03-mobile-view-and-pwa-design.md`

## Global Constraints

- A phone: `Math.min(screen.width, screen.height) < 600` (CSS px), decided once per page load; an
  iPad and a narrowed desktop window are desktops.
- One topic per PR, each branched from `main` (four PRs: docs, fitting, phone view, installable
  app). Each PR passes `pnpm check` and `pnpm e2e` before it is opened; the user merges.
- `active.phone` is never written in this phase (the previous release rejects an unknown id,
  ADR 0012). `DEFAULT_LAYOUTS.active.phone` stays `OPEN_PLANNER_ID`.
- The service worker never caches or answers `/api` requests (no note text on the device).
- An update never reloads an open page; the new version takes over on the next open or reload.
- No change to the desktop except: the install button / offline screen (PWA), and a drawer set
  to close on blur closing when a day is picked in it.
- Never delete, skip or weaken a test. Tests that encode the old phone behaviour change because
  the spec changes it; each such change is named in its task and in the PR description.
- Prettier: no semicolons, single quotes, width 100. Relative imports with `.ts`/`.tsx`.

## Review Focus

- **Rotating a phone to landscape**: still the phone view, and the open week strip drawer shows
  its days whole (pages are ~390 px high). Test: Task 7, landscape case.
- **Export in the installed app**: `/api/export` must reach the server, not the SW's
  `index.html` fallback. Test: Task 10, export while the worker controls the page.
- **A deploy while the app is open**: the new worker must not reload the page under the user's
  typing. Test: Task 10, the built registration script contains no reload.
- **A desktop drawer holding the selected page**: picking a day in that drawer must not close
  it. Test: Task 6.
- **Coming back online on the offline screen**: the app loads by itself, without a restart. Test:
  Task 9.

---

## PR 1 — Docs (branch `docs/mobile-view-design`)

### Task 0: Design, plan and acceptance criteria

**Files:**

- Add: `docs/superpowers/specs/2026-12-03-mobile-view-and-pwa-design.md`, this plan
- Modify: `docs/plan.md` (Phase 10 section)

- [ ] **Step 1:** Replace Phase 10's "to be refined" criteria with the decided ones (dated
      2026-12-03): Phone journal on every phone (screen short side < 600 px), one panel at a time,
      no layout editor, picker or desktop presets on the phone, everything else available (palette
      via a button), picking a day closes a close-on-blur drawer, installable everywhere, opens
      offline to an offline screen, off switch; link the design and the plan; list the four PRs.
- [ ] **Step 2:** `pnpm format` and `pnpm check`; commit; push; open the PR.

---

## PR 2 — Fitting the phone (branch `feat/phone-fit`)

The phone still shows the desktop layout after this PR.

### Task 1: Screen detection

**Files:**

- Create: `apps/web/src/app/screen.ts`, `apps/web/src/app/screen.test.ts`
- Modify: `apps/web/src/app/AppProviders.tsx`, `apps/web/src/test/render.tsx`,
  `apps/web/src/planner/PlannerPage.tsx` (the `.planner` div)

**Interfaces:**

- Produces: `PHONE_MAX_SHORT_SIDE = 600`; `screenOf(size: { width: number; height: number }): Screen`
  (`Screen` from `@agendina/core`); `AppProviders` prop `screen?: Screen` (default
  `screenOf(window.screen)`); `useScreen(): Screen`; `renderApp(..., { screen?: Screen })`
  defaulting to `'desktop'`; `.planner` carries `data-screen="phone" | "desktop"`.

- [ ] **Step 1: Write the failing tests** in `screen.test.ts`:

```ts
it.each([
  [390, 844, 'phone'], // iPhone, portrait
  [844, 390, 'phone'], // the same phone turned sideways
  [599, 900, 'phone'],
  [600, 900, 'desktop'],
  [1024, 1366, 'desktop'], // iPad
  [1920, 1080, 'desktop'],
])('a %ix%i screen is a %s', (width, height, screen) => {
  expect(screenOf({ width, height })).toBe(screen)
})
```

and an app test (`planner.test.tsx`): `renderApp(server, '/day/2026-10-26', { screen: 'phone' })`
→ the element with class `planner` has `data-screen="phone"`; default render → `"desktop"`.

- [ ] **Step 2:** `pnpm vitest run --project web screen planner` → FAIL (`screenOf` not defined).
- [ ] **Step 3:** Implement as in Interfaces.
- [ ] **Step 4:** Run again → PASS.
- [ ] **Step 5:** Commit `feat: tell a phone from a desktop by its screen`.

### Task 2: Command palette button on the phone

**Files:**

- Modify: `apps/web/src/planner/PlannerPage.tsx` (top bar), `apps/web/src/app/icons.tsx`
- Test: `apps/web/src/commands/commands.test.tsx`

**Interfaces:**

- Consumes: `useScreen()` (Task 1).
- Produces: a top-bar button, `aria-label="Commands"`, before Settings, rendered only on the
  phone; it runs `palette.open`. Icon `CommandIcon` (stroke icon like the others).

- [ ] **Step 1: Write the failing tests:** `it('opens the command palette from a button on the phone')`:
      render with `screen: 'phone'`, click `getByRole('button', { name: 'Commands' })`, expect
      `getByRole('dialog', { name: /command/i })` (match the palette's accessible name).
      `it('has no palette button on the desktop')`: `queryByRole('button', { name: 'Commands' })` is null.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: a button opens the command palette on the phone`.

### Task 3: Fit the phone screen, with phone E2E projects

**Files:**

- Modify: `apps/web/index.html` (viewport `width=device-width, initial-scale=1.0, viewport-fit=cover`),
  `apps/web/src/styles.css`, `playwright.config.ts`
- Create: `e2e/phone.spec.ts`

**Rules (CSS):**

- `.planner` pads by `env(safe-area-inset-top|right|bottom|left)` (zero on the desktop).
- `.planner[data-screen='phone']`: `.settings`, `.template-dialog` and `.palette` fill the
  viewport (no radius, no margin, `100dvh` tall, content scrolls inside).
- `@media (pointer: coarse)`: top-bar icon buttons, accordion title bars, the drawer's » strip
  and the strip's day buttons are at least 44 px in their short dimension.
- No horizontal page scroll on the phone.

**Playwright:** two projects, `iphone` (`devices['iPhone 15']`, WebKit, port 4177) and `pixel`
(`devices['Pixel 7']`, Chromium, port 4178), running only `*.phone.spec.ts`; the desktop browser
projects ignore `*.phone.spec.ts` (keep `API_SPECS` handling as is).

- [ ] **Step 1: Write the failing E2E tests** in `e2e/phone.spec.ts` (sign in with `enter(page)`):
  - `test('is the phone view')`: `.planner` has `data-screen="phone"` (guards the device emulation:
    if a project reports a desktop-sized `window.screen`, set `screen` in its `use` to the
    viewport size).
  - `test('opens Settings over the whole screen')`: open Settings; the dialog's bounding box equals
    `page.viewportSize()` (±1 px).
  - `test('opens the template editor over the whole screen')`: Settings → "Edit day template"; same
    assertion on the template dialog.
  - `test('opens the command palette from its button')`.
  - `test('does not scroll sideways')`: `document.scrollingElement.scrollWidth <= innerWidth`.
  - `test('gives buttons room for a finger')`: Settings and Commands buttons ≥ 44 px high.
- [ ] **Step 2:** `pnpm e2e --project iphone --project pixel` → FAIL (dialogs smaller than the screen).
- [ ] **Step 3:** Implement the CSS and config.
- [ ] **Step 4:** `pnpm e2e` (all projects) → PASS; desktop journeys unchanged.
- [ ] **Step 5:** Commit `feat: settings, templates and the palette fit a phone screen`.

### Task 4: Close PR 2

- [ ] **Step 1:** `docs/plan.md`: Phase 10 PR 2 done, next PR 3. Add to the PR description the
      real-device checks for the user after merge: the iOS keyboard does not cover the line being
      written (if it does, log it in `docs/feedback.md` as a `[fix]`), notch and home bar clear,
      export from Settings downloads in the browser.
- [ ] **Step 2:** `pnpm check`, `pnpm e2e`; push; open the PR.

---

## PR 3 — Phone view (branch `feat/phone-journal`)

### Task 5: Phone journal preset and presets per screen (core)

**Files:**

- Modify: `packages/core/src/layout.ts`, `packages/core/src/layouts.ts`,
  `packages/core/src/index.ts` (exports)
- Test: `packages/core/src/layouts.test.ts`, `packages/core/src/layout.test.ts`

**Interfaces:**

- Produces:
  - `PHONE_JOURNAL: Layout` in `layout.ts`: main = accordion `phone-pages`, direction `column`,
    children `[{ size: 0.5, node: panel 'day' note(day, 0) }, { size: 0.5, node: panel 'week'
note(week, 0) }]`; drawers = `{ top: { node: panel 'strip' weekStrip, size: 0.15,
closeOnBlur: true } }` (size may change in Task 7 if the strip does not fit).
  - `PHONE_JOURNAL_ID = 'phone-journal'`; `interface Preset extends CustomLayout { screen: Screen }`;
    `PRESETS: readonly Preset[]` = Open planner (`desktop`), Phone journal (`phone`).
  - `layoutsFor(layouts: Layouts, screen: Screen): NamedLayout[]`: desktop → desktop presets then
    custom layouts; phone → phone presets only.
  - `activeLayout(layouts, screen)`: the layout `active[screen]` names among `layoutsFor(screen)`,
    else the first of them.
  - `selectLayout(layouts, screen, id)`: unchanged unless `id` is in `layoutsFor(screen)`.
  - `allLayouts(layouts)` keeps listing every layout (used by `resizeLayout`, `startLayoutEdit`).
  - `adoptLegacyLayout` matches only desktop layouts.

- [ ] **Step 1: Write the failing tests:**
  - `it('shows Phone journal on the phone whatever the desktop shows')`:
    `activeLayout(DEFAULT_LAYOUTS, 'phone').id === PHONE_JOURNAL_ID`, also after
    `create(DEFAULT_LAYOUTS, DAY_ONLY)` and with `active.phone` set by hand to a custom id.
  - `it('offers the phone only phone presets, and the desktop no phone preset')`:
    `layoutsFor(DEFAULT_LAYOUTS, 'phone').map(l => l.id)` → `['phone-journal']`;
    `layoutsFor(…, 'desktop')` does not contain it; `selectLayout(layouts, 'phone', OPEN_PLANNER_ID)`
    and `selectLayout(layouts, 'desktop', PHONE_JOURNAL_ID)` return `layouts` unchanged.
  - `it('keeps the phone setting as stored')`: `DEFAULT_LAYOUTS.active.phone === OPEN_PLANNER_ID`.
  - Property (fast-check, existing day-key and week-rule arbitraries): `PHONE_JOURNAL` resolves for
    any focus day and rule, `layoutProblems` is empty, `selectedNote` finds a day and a week page.
  - Contract: `UserSettings` accepts stored settings with `presetSizes['phone-journal']`.
- **Existing tests that change, because the spec changes phone behaviour** (say so in the PR):
  `'offers Open planner, active on every screen at first'` (phone → Phone journal; presets list
  gains it), `'is chosen separately for the desktop and the phone'` (the phone can no longer pick
  a custom layout: rewrite as the phone keeping Phone journal while the desktop changes),
  `'switch the screens showing a deleted layout to the default one'` (drop the phone half; the
  desktop half stays), and `names()` uses `layoutsFor(…, 'desktop')`.
- [ ] **Step 2:** `pnpm vitest run --project core layouts layout` → FAIL.
- [ ] **Step 3:** Implement per Interfaces.
- [ ] **Step 4:** Run `pnpm test` → PASS (contract and server included).
- [ ] **Step 5:** Commit `feat(core): Phone journal, a preset for the phone only`.

### Task 6: The phone shows Phone journal; picking a day closes its drawer

**Files:**

- Modify: `apps/web/src/planner/PlannerPage.tsx`, `apps/web/src/planner/DrawerFrame.tsx`,
  `apps/web/src/planner/pageFocus.ts`, `apps/web/src/planner/WeekStrip.tsx`,
  `apps/web/src/planner/CalendarPage.tsx`, `apps/web/src/planner/MonthPicker.tsx` (as needed),
  `apps/web/src/settings/SettingsDialog.tsx`
- Test: `apps/web/src/planner/phone.test.tsx` (new), `apps/web/src/planner/drawers.test.tsx`

**Interfaces:**

- Consumes: `useScreen()` (Task 1); `layoutsFor`, `activeLayout`, `PHONE_JOURNAL_ID` (Task 5).
- Produces:
  - `PlannerPage`: `activeLayout(layouts, screen)`; on the phone `layout.edit` is unavailable in
    the palette and `startLayoutEdit` does nothing.
  - `SettingsDialog`: no "Layout" fieldset on the phone; on the desktop it lists
    `layoutsFor(layouts, 'desktop')`.
  - `DrawerFrame` prop `resizable: boolean` (false for a preset): no drawer separator.
  - `PageFocusApi.closeDrawerAfterPick(origin: Element): void`: closes the drawer holding
    `origin` when that drawer has `closeOnBlur` and holds no selected note page (offset 0) of
    the layout at the picked day. Called after a day is picked in the week strip (day buttons,
    Today, its month pop-up) and in the calendar panel; never by the arrows.

- [ ] **Step 1: Write the failing app tests** (`phone.test.tsx`, `screen: 'phone'`):
  - `it('shows the day page, the week as a bar, and the week strip behind a drawer')`: day
    textbox present; week bar `button` with `aria-expanded="false"`; no strip days until the »
    drawer button is clicked.
  - `it('opens the week from its bar')`.
  - `it('closes the drawer when a day is picked, without focusing the editor')`: open drawer,
    click the strip's next day → URL `/day/2026-10-27`, drawer closed, `document.activeElement`
    not inside `.cm-content` (simulate touch the way `accordion.test.tsx` does).
  - `it('keeps the drawer open while browsing weeks')`: click the strip's next-week arrow → open.
  - `it('has no layouts in Settings and no Edit layout command')`.
  - `it('shows Phone journal even when the desktop shows a custom layout')`.
- Desktop tests (`drawers.test.tsx`, `settingsWithLayout` with a top drawer holding the strip):
  - `it('closes a close-on-blur drawer when a day is picked in it')`, also for the calendar panel.
  - `it('keeps a drawer open when it is set to stay open')`.
  - `it('keeps a drawer open when it holds the selected page')` (drawer with strip and day page).
  - `it('never lists Phone journal among the desktop layouts')` (in `settings/layouts.test.tsx`).
- [ ] **Step 2:** `pnpm vitest run --project web phone drawers layouts` → FAIL.
- [ ] **Step 3:** Implement per Interfaces.
- [ ] **Step 4:** `pnpm test` → PASS.
- [ ] **Step 5:** Commit `feat: the phone shows Phone journal`.

### Task 7: Phone journeys (E2E), ADR, plan

**Files:**

- Modify: `e2e/phone.spec.ts`, `docs/adr/0005-layout.md`, `docs/plan.md`

- [ ] **Step 1: Write the E2E tests:**
  - `test('writes in the day, ticks the week, and changes day from the strip')`: day page visible;
    type text, `savedOnServer(page, 'day/<today>', …)`; open the week bar; open », tap tomorrow →
    drawer closed, URL changed, no focused editor, tomorrow's day page shown.
  - `test('shows the whole week strip in the open drawer, upright and sideways')`: open », each day
    button fully inside the drawer's box; `page.setViewportSize` to the swapped size and check
    again (still `data-screen="phone"`). If this fails, raise `PHONE_JOURNAL`'s drawer size (≤
    `MAX_DRAWER_SIZE`) or give a strip-only drawer a content-sized minimum in `drawerTracks`.
- [ ] **Step 2:** Run against PR 3's build → PASS (fix as above until it does).
- [ ] **Step 3:** ADR 0005: refinement "Phone journal (2026-12)": presets per screen, the
      fallback rule and why `active.phone` is not written, no drawer resize on presets, the
      pick-closes-drawer rule. `docs/plan.md`: PR 3 done, next PR 4.
- [ ] **Step 4:** `pnpm check`, `pnpm e2e`; commit; push; open the PR.

---

## PR 4 — Installable app (branch `feat/pwa`)

### Task 8: Manifest and placeholder icon

**Files:**

- Create: `apps/web/public/icon.svg` (a serif "A" in `--ink` #1f1f1f on `--paper` #ededed, square,
  content inside the maskable safe zone), the generated PNGs (`pwa-192x192.png`,
  `pwa-512x512.png`, `maskable-icon-512x512.png`, `apple-touch-icon-180x180.png`, `favicon.ico`)
- Modify: `apps/web/vite.config.ts`, `apps/web/package.json`, `apps/web/index.html`,
  `apps/server/src/app.ts` (`.webmanifest` → `application/manifest+json`), `apps/server/src/app.test.ts`

**Decisions:** `vite-plugin-pwa` (dev dependency, exact version pinned); PNGs generated once with
`pnpm dlx @vite-pwa/assets-generator --preset minimal-2023 public/icon.svg` and committed.
Manifest: `name` and `short_name` "Agendina", `display: 'standalone'`, `start_url: '/'`,
`scope: '/'`, `theme_color` and `background_color` `#ededed`. `index.html`: favicon, apple touch
icon, `<meta name="theme-color">` `#ededed` light / `#1a1a1a` dark (media queries).

- [ ] **Step 1: Write the failing server test:** `it('serves the web app manifest as a manifest')`
      (`/manifest.webmanifest` → `content-type: application/manifest+json`), following the existing
      `webDir` tests.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement manifest, icons, head tags, content type.
- [ ] **Step 4:** `pnpm test` and `pnpm --filter @agendina/web build` → PASS; `dist/` holds the
      manifest and icons.
- [ ] **Step 5:** Commit `feat: a web app manifest and a placeholder icon`.

### Task 9: Offline screen

**Files:**

- Modify: `apps/web/src/auth/AuthGate.tsx`
- Test: `apps/web/src/auth/auth.test.tsx`

**Interfaces:**

- Produces: when the auth query fails with a network error (not an `ApiError`), the gate shows
  "You're offline. Agendina will open when the connection is back." (`role="status"`), no
  sign-in form, a "Try again" button; on the window's `online` event it refetches. Other
  failures keep "Agendina could not reach its server."

- [ ] **Step 1: Write the failing tests:** `it('says it is offline when it starts without a connection')`
      (`server.setOffline(true)` before `renderApp`); `it('opens by itself when the connection is back')`
      (then `setOffline(false)`, `window.dispatchEvent(new Event('online'))`, the planner's day page
      appears); `it('shows no sign-in form while offline')`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: an offline screen when the app starts without a connection`.

### Task 10: Service worker, off switch, ADR

**Files:**

- Modify: `apps/web/vite.config.ts`, `playwright.config.ts` (if needed), `docs/self-hosting.md`,
  `docs/plan.md`, `docs/adr/README.md`
- Create: `e2e/pwa.spec.ts` (Chromium project only: `test.skip(browserName !== 'chromium')`),
  `docs/adr/0015-pwa.md`

**Decisions:** `VitePWA({ registerType: 'autoUpdate', injectRegister: 'script', workbox: {
globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,webmanifest}'], navigateFallback:
'/index.html', navigateFallbackDenylist: [/^\/api\//], cleanupOutdatedCaches: true } })`: the
app's own files precached, `/api` never handled, the new worker takes control without reloading
the page. Off switch: `selfDestroying: true` in the same call, deployed, unregisters the worker
and drops its caches; ADR 0015 says how and when.

- [ ] **Step 1: Write the failing E2E tests** (`e2e/pwa.spec.ts`):
  - `test('links a manifest an installer accepts')`: fetch the `<link rel="manifest">` href; `name`
    "Agendina", `display` "standalone", icons of 192 and 512 px.
  - `test('opens without a connection, saying it is offline')`: `enter(page)`, wait for
    `navigator.serviceWorker.ready` and a controlled reload, `context.setOffline(true)`, reload →
    "You're offline" visible.
  - `test('keeps no API response in its caches')`: after use, `caches.match('/api/auth/state')` and
    a scan of every cache for `/api/` URLs find nothing.
  - `test('lets the export through to the server')`: with the worker controlling the page,
    `fetch('/api/export')` run in the page → status 200 and `content-type` not `text/html`.
  - `test('never reloads an open page on update')`: the built `dist/registerSW.js` contains no
    `reload`.
- [ ] **Step 2:** `pnpm e2e --project chromium pwa` → FAIL.
- [ ] **Step 3:** Implement; ADR 0015 (library choice, caching rule, update behaviour, off
      switch, plain-HTTP self-hosting gets no install or offline start, iOS signs in once in the
      installed app); `docs/self-hosting.md` HTTPS note; `docs/adr/README.md` index.
- [ ] **Step 4:** `pnpm check`, `pnpm e2e` (all projects: offline-simulating desktop tests still
      pass with a worker installed), `docker build -t agendina:local . && scripts/docker-smoke-test.sh`
      → PASS.
- [ ] **Step 5:** `docs/plan.md`: Phase 10 done pending the user's try-out on their phone; next:
      remove focus mode (ADR 0013). Commit; push; open the PR, listing the device checks: install on
      iPhone and Android, open offline, export inside the installed app (if it cannot work, the
      phone drops export in a follow-up).
