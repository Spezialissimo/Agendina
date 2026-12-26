# 0013 — Crisp monochrome theme, bundled fonts, focus mode

Date: 2026-10-29 · Status: Accepted; focus mode superseded 2026-12-04 (removed, see below);
colours and type refined 2026-12-25 (see the end)

## Context

The warm paper look (beige desk, cream pages, a blue accent, system fonts) felt dated. The goal is
the calm of distraction-free writing apps such as scrivi.la: a good font, nothing competing with
the page, controls that only show up when you reach for them. Three directions were mocked up
(soft shadowed sheets, one borderless sheet, crisp bordered cards); the crisp cards were chosen.
Layout stays as in ADR 0005; this is about the theme only.

## Decision

- **Monochrome tokens** on `:root`, following the system light/dark setting: grey desk
  (`#ededed` / `#1a1a1a`), white or charcoal pages (`#ffffff` / `#222222`) with a 1px border
  instead of a shadow, near-black or near-white ink. `--accent` is the ink colour: there is no
  brand colour; "today" and the current day are marked by weight and a grey chip. Only
  `--danger` keeps a colour, so problems stand out. Shadows remain only on what floats above the
  pages (popovers, dialogs).
- **Bundled fonts:** Inter (interface, headings) and Source Serif 4 (the text you write, page
  titles, read-only pages, editor headings), both variable fonts from the `@fontsource-variable` npm packages,
  imported in `main.tsx`, so Vite emits the `.woff2` files into the build and the instance serves
  them. Both are under the **SIL Open Font License 1.1**: bundling and redistribution are allowed,
  the licence text ships in each package, the fonts are used unmodified. This replaces the earlier
  rule "system fonts only" with the rule it protected: **a self-hosted instance makes no
  third-party requests** (checked by an e2e test).
- **Icon buttons** for the top bar actions: small inline SVGs, no icon library. Each keeps its
  accessible name and has a matching tooltip.
- **Focus mode (superseded 2026-12-04, see the end):** a key pressed in a page's editor (any key, arrows included), keyboard focus
  moving into a page, or a mouse that has
  rested for 1.5 seconds (a user setting, as is turning focus mode off) while the cursor blinks in a page, dims and desaturates everything but that
  page and hides every button and the mouse pointer; a real mouse movement, a pointer
  down, focus leaving the editor, Escape, or opening the palette or settings brings everything
  back. "Real" movement means the pointer moved in the window: browsers fire `mousemove` under a still
  pointer when the page scrolls under it (CodeMirror scrolling to the caret while you type), and
  that must not end focus mode. Errors, offline/conflict states and the conflict resolver are
  never dimmed; the template pop-up pauses focus mode, like Settings. Focus placed by a navigation
  (a shortcut or a click that opens another day or week puts the cursor in the new page) starts
  neither trigger: the hand may still be on the mouse, about to click the week arrow again, and
  focus mode's first click only brings the buttons back. Typing or clicking in that page does.

## Consequences

- The fonts add about 100 kB (Latin Inter and Source Serif, regular) to the first visit; the
  browser only downloads the subsets a page uses (`unicode-range`), so Greek, Cyrillic and
  Vietnamese files are fetched only for text that needs them.
- A theme change is a token change in `styles.css`; components carry no colours.
- Focus mode is a document-level listener on the planner. CSS keys off
  `.planner[data-focus-mode]` and finds the page you work in with `:focus-within`, so pages need no
  knowledge of it.

## Focus mode removed (2026-12-04)

Focus mode is gone, on every screen (it had already been off on the phone since Phase 10). In
daily use it was not as useful as expected, and it cost its weight: a document-level listener,
a first click that only brought the buttons back, test helpers that moved the mouse before every
click, and a setting. Agendina stays small. The theme, fonts and icon buttons above stand.
`focusMode` left the settings contract; stored settings that still hold it stay valid, the key is
dropped (`docs/plan.md`, Phase 10).

## Refinement: the redesign's colours (2026-12-25)

The redesign (`docs/design/`, Phase 11) keeps the crisp bordered pages and the two fonts, and changes
the tokens:

- **Names and values** come from `docs/design/tokens.css`: `--desk`, `--page`, `--ink`, `--soft`,
  `--rule`, `--chip`, `--danger`, `--edge`, `--scrim`, `--font-ui`, `--font-writing`. The greys lean
  slightly green. `--accent` is gone: main buttons are ink.
- **Green joins the monochrome theme** (`--green`, `--tint`), only for what is applied, selected or
  focused. It is a sign, not decoration: nothing else is green.
- **`--edge`, the border of buttons and fields, is darker than drawn** (`#7f8682` / `#666e6b` instead
  of `#aab1ad` / `#5d6562`): the drawn values have a contrast of 2.2:1 and 2.7:1 on the page, and a
  control must be recognisable at 3:1 (WCAG 1.4.11).
- **Type:** interface text is 14px, writing 17/27, page titles 28/36, headings in a page 20/28. The
  text sizes of a page scale the writing and the title from there.
- The app's icon keeps its colours.
