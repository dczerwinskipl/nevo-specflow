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
  app navigation collapse), the commit-wording cleanup, Task results in the Specification's Now
  without a commit, and the known limitations of scroll anchoring, patch caching and Windows paths.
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
file, loading, states and keyboard do not depend on the source. Only `commit` exists today.

| Source                    | Identity                                                                    | Freshness                                                      | Later entry points                                                                                      |
| ------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `range` (base → head)     | `GitCompare` icon, "main → feature/x", both shas copyable                   | immutable when both are shas; a ref is resolved once and named | Repository's incoming commits, the branch update preview, a Specification's whole branch                |
| `working-tree`            | `FileDiff` icon, "Uncommitted · <branch>", "Read 10:42"                     | live: re-read on focus, with the read time                     | Repository's Working tree **View changes**, the Specification's Changes area (`/specs/:specId/changes`) |
| `commits` (Session total) | Session icon, "All changes of this session", "3 commits" under a disclosure | immutable by its shas                                          | Session Context's Changes section header ("All changes")                                                |
| `turn`                    | needs its own design: no historical file contents are stored per Turn       | —                                                              | a Turn's Work block                                                                                     |

The tab identity is the source key (`commit:<sha>` today; `range:<base>..<head>`, …). A full-width
host (the Changes area) would use the same component. Each new source needs its own Runtime read;
the commit read serves only attempt commits of the Specification.

## Deferred decisions

- **O4 Hidden context.** Expanding the unchanged lines around a hunk needs both file versions from
  the Runtime. Patches carry Git's default three lines of context until then.
- **O5 History file rows.** Each "N changed files" row in Task history could open the viewer
  scrolled to that file (Jump to file on open). Today there is one **View changes** per commit.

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
- **Task results in the Specification's Now.** Last completed on the Specification Overview offers
  View changes only for the Specification's own results: the workspace's `RecentResult` carries no
  commit, and reading each Task's history for it is not worth the cost. A commit sha on
  `RecentResult` would close the gap.
- **Identity's Task line.** The viewer can end its identity with "Task: <title>" where the host
  does not name the subject (a Task attempt opened from the Activity history), but no host passes
  it yet.

## Known limitations

- **Scroll anchoring.** Only files lying wholly above the top of the viewport are corrected for. A
  file straddling the viewport's top whose content above the reader's row changes height (its diff
  arriving while the reader is inside it) moves what the reader looks at.
- **Patch cache lifetime.** A patch stays cached for five minutes after the viewer closes, not for
  the life of the page, which bounds the memory of large commits; reopening later reads it again.
- **Windows paths.** A path containing `\`, from a commit made outside Windows, reads as `missing`
  on Git for Windows, so its file shows "The diff of this file is not available." (see the
  [commit changes read](../../reference/api/specification-documents.md)).
- **Size wording.** File sizes are formatted in decimal units, so the 256 KiB threshold and the
  16 MiB cap read "262.1 kB" and "16.8 MB".
