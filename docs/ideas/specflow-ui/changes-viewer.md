---
id: ideas.specflow-ui.changes-viewer
type: product
title: Changes viewer — open items (#418)
status: draft
scope: specflow
areas:
  - ui
  - workflow
tags:
  - diff
  - changes
  - commit
  - range
  - working-tree
  - hidden-context
read_when:
  - adding a source of changes beyond one attempt commit (a branch range, the working tree, a Session's commits, a Turn)
  - deciding the deferred Changes viewer items (hidden context, opening a file from the history)
  - fixing a known limitation of the shipped Changes viewer
summary: >
  Proposal: what remains open after the Changes viewer of an attempt commit shipped (#418): future
  sources (branch range, uncommitted working tree, a Session's commits, a Turn), the deferred
  hidden-context expansion and per-file history links, design-system gaps (root tab description,
  app navigation collapse), the commit-wording cleanup, and the known limitations of scroll
  anchoring, find in page and patch caching.
related:
  - ideas.specflow-ui
  - product.specflow.ui.changes-viewer
  - product.specflow.ui.workflow-execution
  - design-system.implementation.react.workspace-dynamic-split
---

# Changes viewer — open items (#418)

The Changes viewer of an agent attempt commit shipped; its rules are in
[Changes viewer](../../product/specflow/ui/changes-viewer.md), and its entry points and the
Session's hand-off record in
[Manual workflow execution](../../product/specflow/ui/workflow-execution.md#the-attempts-changes).
This note keeps only what is still open.

## Future sources

The viewer takes a **source** and a host-supplied **identity**; the list, file sections, Jump to
file, loading, states and keyboard do not depend on the source. `commit` and `range` exist today.

| Source                    | Identity                                                                                   | Freshness                                                | Later entry points                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `range` (base → head)     | **Delivered (#428 B4).** `GitCompare` icon, "base 3c1a2b4 → feature/x", both shas copyable | immutable: both pinned to shas when the action is chosen | Repository's Branch status (View branch changes, View incoming changes); the start-point dialog's files not yet |
| `working-tree`            | `FileDiff` icon, "Uncommitted · <branch>", "Read 10:42"                                    | live: re-read on focus, with the read time               | Repository's Working tree **View changes**, the Specification's Changes area (`/specs/:specId/changes`)         |
| `commits` (Session total) | Session icon, "All changes of this session", "3 commits" under a disclosure                | immutable by its shas                                    | Session Context's Changes section header ("All changes")                                                        |
| `turn`                    | needs its own design: no historical file contents are stored per Turn                      | —                                                        | a Turn's Work block                                                                                             |

The tab identity is the source key (`commit:<sha>`, `range:<base>..<head>`, …). A full-width
host (the Changes area) would use the same component. Each new source needs its own Runtime read;
the commit read serves attempt commits and, with `repository.view`, the branch's commits; the range
read serves only a range of the branch against its integration branch from a common ancestor
([ADR 0039](../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)). A
diff of the start-point dialog's files (start commit → integration head) is not such a range: its
base is not a common ancestor, so it needs its own read and rule.

## Deferred decisions

- **O4 Hidden context.** Expanding the unchanged lines around a hunk needs both file versions from
  the Runtime. Patches carry Git's default three lines of context until then.

## Design-system gaps

- **Root tab description.** A stack cannot give its root tab a longer description for the tooltip
  and accessible name when the shown label is shortened (`ItemTab.description` exists; the root tab
  strip does not pass one). The viewer's tab label "Changes · 37ca67b" is short enough today.
- **App navigation collapse.** Full width hides only the Primary. The persistent app navigation of
  wide layouts has no collapse in `@nevo/ui` (only the drawer mode below the wide breakpoint); a
  collapsible sidebar would be a separate design-system decision.

## Wording and data gaps

- **Commit wording (O6).** The existing commit wordings say the same thing three ways: the
  history's "Committed · 3f9a1c7" ("Zacommitowane"), Now's "Work committed" ("Praca zatwierdzona")
  and the attempt notice's "Praca zacommitowana". The hand-off record adds no fourth (its row shows
  the sha alone). One wording is to be picked in a later cleanup.

## Known limitations

- **Scroll anchoring.** A file across the viewport's top is corrected for by the line the reader
  last scrolled to. When that line itself is replaced (the file's skeleton replaced by its diff
  while the reader is inside the skeleton), the file is not corrected for and what the reader looks
  at can move.
- **Find in page.** A diff far from the viewport (more than about three screens) is not rendered,
  so the browser's find in page does not find its lines. Its file header stays in the list, so
  keyboard and screen-reader navigation to the following files is unchanged (owner decision,
  2026-12-17).
- **Resizing very large commits.** With about 5 000 files, a width change (window resize, panel
  drag) blocks the page for about half a second, against a 200 ms target. The cost is the
  browser's layout of every file header; only full virtualization of the list would remove it.
  The miss is accepted for such commits and the list is not virtualized (owner decision,
  2026-12-17). Measurements: tools/benchmarks/changes-viewer/README.md.
- **Patch cache lifetime.** A patch stays cached for five minutes after the viewer closes, not for
  the life of the page, which bounds the memory of large commits; reopening later reads it again.
- **Size wording.** File sizes are formatted in decimal units, so the 256 KiB threshold and the
  16 MiB cap read "262.1 kB" and "16.8 MB". Kept for consistency with the design system's file
  sizes (owner decision, 2026-12-17).
