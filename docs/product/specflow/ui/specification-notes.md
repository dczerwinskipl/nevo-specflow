---
id: product.specflow.ui.specification-notes
type: product
title: Specification Notes page
status: current
scope: specflow
areas: [ui, ai]
tags: [agent-notes, notes, lifecycle, resolve, reject, reopen, retarget]
read_when:
  - changing the Notes page of a Specification at /specs/:specId/notes
  - changing its rows, filters, details, actions, dialogs or the Overview's Agent notes preview
summary: >
  The Notes page of one Specification: the agent notes from the list read with their effective
  status, the Open/Done/Rejected/All filter with counts, simplified rows, a note's details with its
  resolution, banners and history, the owner's Resolve, Reject, Reopen and Change target dialogs,
  and the Overview preview.
related:
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.documents-tree
  - adr.0032-agent-note-lifecycle
---

# Specification Notes page

`/specs/:specId/notes` and `/specs/:specId/notes/:noteId` (page title **Notes**, after Documents in
the navigation, with no count: notes are not attention items) show the non-blocking observations
agents recorded ([ADR 0031](../../../architecture/decisions/0031-agent-notes.md)) with their
lifecycle ([ADR 0032](../../../architecture/decisions/0032-agent-note-lifecycle.md)). One list read
(`GET /api/specs/:specId/notes`) gives every note with its state, history and the counts; it is read
again when the window regains focus, after an owner's change, and every 10 s while the Overview or
the Notes page is open and visible (the Overview's refresh, which on the Notes page also reads the
Tasks and Sessions the notes name and whether the Specification ended). Each read lands in place:
the selected note, the list's scroll and an open dialog with what was typed stay. A background read
that fails keeps the notes shown; only a first read that fails shows the error.

## Layout and navigation

- Desktop: the Documents page's two panes. The list (filter, rows) in Primary with the Documents
  tree's 360 px cap; the note in Secondary. The owner asked for the list 40–60 px wider, which the
  shared workspace rules out: below about 1710 px the pane is the shared split's 25 % share, which
  the cap does not reach, and no other share exists, so Notes keeps its sibling's geometry. Without a note in the
  address the list's first note is shown. No notes at all: one pane with a short explanation.
- Phone: the list is a peer area (hamburger); a note is a stacked screen with the header Back, which
  returns to the list with its filter and its scroll position.
- The filter (`status`, default Open) is the Sessions list's segmented control with counts: **Open**,
  **Done**, **Rejected**, **All**, in the control's `fit` layout (owner, variant B): equal segments in one row while
  the widest label with its count fits its segment at its natural size, otherwise two columns (2×2),
  otherwise one column. The labels are never shortened and the counts never hidden; the arrow keys
  keep the one linear order in every layout.
  An empty filter says so with **Show all (N)**. A list that cannot be read shows the Sessions list's
  alert with **Retry**.

## Rows

The same row on the page, in the Overview preview and in a Task's Notes: the kind's mark (issue or idea, named by its
tooltip and to assistive technology), the title, `status · relative date of the latest change` and
what the note is about (a Task's title or **Specification**). An **Open again** row has no date: its
reopen is derived (no stored change), and the stored date is the earlier resolution's. Where the note came from is in the
details only.

### Task notes

A Task screen's **Notes** section (Secondary, after Context) lists the notes whose target is that
Task, from the same notes read: at most three on this row, open ones first, with the count, "Raised
while working on this task" and **All notes**. Its rows leave out what the note is about (the
screen is that Task's). In one column it collapses like the Task's Documents and Context. Hidden
while the Task has no note.

## Statuses

Every filter, count and status is the effective status: **Open again** (a Task-created or
Task-updated resolution whose Task was removed or cancelled) and **Conflict** (changed in two places
with outcomes that disagree) count as Open. A fork whose outcomes agree keeps that outcome.

## Details

Kind and status, the title; the **Needs handling again** banner (the Task and the earlier
resolution) or the **Changed in two places** banner (both changes, made independently and later
merged); the actions, near the top; for a done or rejected note **Resolution** (outcome, reason,
Task, who and when) before **Observation**, otherwise Observation first; Related to, Source,
Recorded; **History** (Recorded and every stored change with its author and time). A person is
named as elsewhere in SpecFlow: "You" for the viewer, else their id. A derived reopen is not a
stored change, so it is told only in the banner and the status, never as a dated history entry. No
commit is shown.

## Actions

Open note: **Resolve**, **Reject**, **Change target**; done or rejected note: **Reopen**, **Change
target** (`spec.manage`). Each opens a dialog: a reason is required for Resolve, Reject and Reopen,
optional for Change target. Resolve asks how the note was handled; Task created and Task updated ask
for the Task, never a cancelled one (the field says so), and are unavailable, with the reason, when
the Specification has no Task that is not cancelled. Change target never changes the status. A
refused change is explained in the dialog by its reason (the note changed, the Task is no longer
open, the Specification ended or is busy, the agent's work awaits its commit, the project lock),
with what was entered kept. A change whose answer was lost says so and that pressing again is safe:
the same request is replayed, not applied twice. While a change is being sent the dialog cannot be
dismissed. When the owner's commit after a change fails or holds files back, or the commit of the
change's own document operation fails, the note says so under its actions, as the Task's Now block
does. A failed document operation commit blocks Close and is not retried by a flush, and the UI has
no retry for it, so the note names the CLI retry of that operation, whose id is the note event's:
`nevo-specflow specs documents retry <operationId>`. When the commit needs recovery
(`recoveryRequired`, e.g. `history-changed` or `uncertain`), a retry is not allowed: the note names
`specs documents status <operationId>` and the operator's `specs documents recover <operationId>`
with `--resume`, `--adopt` or `--abandon` instead. A document operation commit still pending is not
mentioned: the Engine settles it in the background, as after a document's Save. On an ended Specification the
actions are replaced by one line saying why.

After a change the note stays shown with its new status, its address naming it (as an open document
or Session stays open after its own action); the list and counts follow the filter, so a note
resolved under Open leaves the list but not the details.
