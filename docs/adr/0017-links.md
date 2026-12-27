# 0017 — Links are markdown, and the client lists them

Date: 2026-12-26 · Status: Accepted

## Context

Any page can link to a note, a day or a week, and every page shows what links to it. Text must stay
portable and verbatim (ADR 0001), and no server feature may read it, so that end-to-end encryption
stays possible (ADR 0006).

## Decision

- **Page links are ordinary markdown links** to addresses of the app: `[Agendina](/note/<key>)`,
  `[Saturday](/day/2026-12-26)`, `[Week 52](/week/2026-12-21)`. `[[` is only a way to type them.
  `[[Title]]` in the text was ruled out: renaming a note would break it or rewrite the user's text.
- **The words belong to the user.** They are the title at that moment, escaped, and never change by
  themselves.
- **The client sends the list of page links with each save**, read by the editor's own markdown parser;
  the server stores it (`note_links`) and does not check it against the text. "Linked from" asks for
  the pages that link here, and the client finds the lines to show. A page without such a line is not
  shown, so an extra stored link does no harm; a missing one would.
- **After a merge** the text is not the one the list was made from. The server keeps the stored and the
  sent links together, and the client sends the right list for the merged revision. A list for an
  older revision or another text is ignored and never changes the page, and a save without a list (the previous release) leaves the stored one.
- **A bad list never blocks a save**: the client drops what is not valid and sends at most 1000.
- **A link to a week is a link to any of its days.** The first day of the week is a setting (ADR 0005),
  so asking what links to a week covers its seven days.
- **Only `http:`, `https:` and `mailto:` addresses open**, in a new tab with `noopener noreferrer`.
  Anything else that is not a page of the app is drawn as text.

## Consequences

- The text works in any markdown tool, though page links open only in Agendina. The export's
  `notes/index.json` maps each key to its file.
- On the line being edited the address shows, with the note's key.
- The server sees which pages link to each other. Accepted for encryption later.
- A page nobody opened since this release has no list until it is saved again.
