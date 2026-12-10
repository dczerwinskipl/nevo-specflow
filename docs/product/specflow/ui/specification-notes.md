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
again when the window regains focus, with the open Overview's refresh and after an owner's change.
No polling.

## Layout and navigation

- Desktop: the Documents page's two panes. The list (filter, rows) in Primary, its cap widened to
  400 px (the shared 25 % share decides below it); the note in Secondary. Without a note in the
  address the list's first note is shown. No notes at all: one pane with a short explanation.
- Phone: the list is a peer area (hamburger); a note is a stacked screen with the header Back, which
  returns to the list with its filter and its scroll position.
- The filter (`status`, default Open) is the Sessions list's segmented control with counts: **Open**,
  **Done**, **Rejected**, **All**. Where the options do not fit one row (320 px, Polish) they wrap.
  An empty filter says so with **Show all (N)**. A list that cannot be read shows the Sessions list's
  alert with **Retry**.

## Rows

The same row on the page and in the Overview preview: the kind's mark (issue or idea, named by its
tooltip and to assistive technology), the title, `status · relative date of the latest change` and
what the note is about (a Task's title or **Specification**). Where the note came from is in the
details only.

## Statuses

Every filter, count and status is the effective status: **Open again** (a Task-created or
Task-updated resolution whose Task was removed or cancelled) and **Conflict** (changed in two places
with outcomes that disagree) count as Open. A fork whose outcomes agree keeps that outcome.

## Details

Kind and status, the title; the **Needs handling again** banner (the Task and the earlier
resolution) or the **Changed in two places** banner (both changes); the actions, near the top; for a
done or rejected note **Resolution** (outcome, reason, Task, who and when) before **Observation**,
otherwise Observation first; Related to, Source, Recorded; **History** (Recorded and every stored
change with its author and time). A derived reopen is not a stored change, so it is told only in the
banner and the status, never as a dated history entry. No commit is shown.

## Actions

Open note: **Resolve**, **Reject**, **Change target**; done or rejected note: **Reopen**, **Change
target** (`spec.manage`). Each opens a dialog: a reason is required for Resolve, Reject and Reopen,
optional for Change target. Resolve asks how the note was handled; Task created and Task updated ask
for the Task, never a cancelled one (the field says so), and are unavailable, with the reason, when
the Specification has no Task that is not cancelled. Change target never changes the status. A
refused or unconfirmed change is explained in the dialog, which keeps what was entered; the same
request repeated after a lost answer is replayed, not applied twice. On an ended Specification the
actions are replaced by one line saying why.

After a change the note stays shown with its new status, its address naming it (as an open document
or Session stays open after its own action); the list and counts follow the filter, so a note
resolved under Open leaves the list but not the details.
