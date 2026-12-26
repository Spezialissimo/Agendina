# Architecture decision records

One file per decision: context, decision, consequences. Superseded ADRs stay, marked as such.

| #    | Decision                                                                     | Status                          |
| ---- | ---------------------------------------------------------------------------- | ------------------------------- |
| 0001 | [Storage: database with verbatim markdown](0001-storage.md)                  | Accepted                        |
| 0002 | [Revisions and three-way merge, no CRDT](0002-merge.md)                      | Accepted                        |
| 0003 | [Full-TypeScript monorepo](0003-stack.md)                                    | Accepted                        |
| 0004 | [CodeMirror 6 live-preview editor](0004-editor.md)                           | Accepted                        |
| 0005 | ["Open planner" layout as data](0005-layout.md)                              | Accepted                        |
| 0006 | [Accounts, entitlements, E2E-readiness](0006-accounts-product.md)            | Accepted                        |
| 0007 | [Command registry and cmd-based shortcuts](0007-shortcuts.md)                | Accepted                        |
| 0008 | [Templates as versioned notes](0008-templates.md)                            | Accepted                        |
| 0009 | [AI-driven test-driven development](0009-testing.md)                         | Accepted                        |
| 0010 | [Kysely on node:sqlite and Postgres](0010-database-layer.md)                 | Accepted                        |
| 0011 | [Accounts and sessions](0011-authentication.md)                              | Accepted                        |
| 0012 | [Hosting on Cloud Run + Neon, continuous deployment](0012-hosting.md)        | Accepted                        |
| 0013 | [Crisp monochrome theme, bundled fonts, focus mode](0013-theme-and-fonts.md) | Accepted; focus mode superseded |
| 0014 | [Live updates by polling the changes feed](0014-live-updates.md)             | Accepted                        |
| 0015 | [Installable app: vite-plugin-pwa, app files only](0015-pwa.md)              | Accepted                        |
| 0016 | [Notes in a tree, stored with the pages](0016-notes-and-tree.md)             | Accepted                        |
| 0017 | [Links are markdown, and the client lists them](0017-links.md)               | Accepted                        |
