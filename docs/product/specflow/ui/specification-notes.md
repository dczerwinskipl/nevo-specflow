---
id: product.specflow.ui.specification-notes
type: product
title: Specification Notes page
status: current
scope: specflow
areas: [ui, ai]
tags: [agent-notes, notes, lifecycle, resolve, reject, reopen, retarget, decision-requests]
read_when:
  - changing the Notes page of a Specification at /specs/:specId/notes
  - changing its rows, filters, details, actions, dialogs or the Overview's Agent notes preview
summary: >
  The Notes page of one Specification: the agent notes from the list read with their effective
  status, the Open/Done/Rejected/All filter with counts, simplified rows, a note's details with its
  resolution, banners and history, the owner's Resolve, Reject, Reopen and Change target dialogs,
  the owner's New note, and decision requests (Decide, Ask for my decision, Carry out in a session,
  Needs you and the blocked completion), and the Overview preview.
related:
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.documents-tree
  - adr.0032-agent-note-lifecycle
  - adr.0034-decision-requests-are-escalated-agent-notes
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
  returns to the list with its filter and its scroll position. Its header names the screen by its
  type and the Specification's key (**Note · key**), as a Task page's does; the title is shown once,
  as the body's heading.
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
what the note is about (a Task's title or **Specification**; an open note whose Task was removed,
cancelled or finished reads **Specification (recorded about <Task>)**). An **Open again** row has no date: its
reopen is derived (no stored change), and the stored date is the earlier resolution's. Where the note came from is in the
details only.

### Task notes

A Task screen's **Notes** section (Secondary, after Context) lists the notes whose target is that
Task and the open ones recorded about it that are about the whole Specification now (the Task was
cancelled or finished; their row says **Specification (recorded about <Task>)**), from the same notes read: at most three on this row, open ones first, with the count, "Raised
while working on this task" and **All notes**. Its rows leave out what the note is about (the
screen is that Task's), except for a note that fell back, which says it. In one column it collapses like the Task's Documents and Context. Hidden
while the Task has no note.

## Statuses

Every filter, count and status is the effective status: **Open again** (a Task-created or
Task-updated resolution whose Task was removed or cancelled) and **Conflict** (changed in two places
with outcomes that disagree) count as Open. A fork whose outcomes agree keeps that outcome.

What a note is about is its effective target too: an open note recorded about a Task that was
removed, cancelled or whose work finished is about the whole Specification, because no agent of
that Task will handle it (ADR 0032, amendment of 2026-12-14). It is listed, counted and judged by a
`notes` gate as a Specification note; its recorded Task stays stored and is named.

## Details

Read top to bottom as an item the owner manages, not as a document:

1. Kind and status, then the title.
2. Its context, directly under the title: **Related to** (a link to the Task, or **Specification**);
   **Source**, the Session the note was recorded in as a link to it, with what recorded it under
   it (`step · attempt N`, with the attempt's Task when that is not the note's own Task, or **Agent
   conversation** for an ad-hoc Turn); **Recorded**. A Session the Specification does not list (so
   no title to name it by) is not linked: Source then says only what recorded it.
3. The **Needs handling again** banner (the Task and the earlier resolution), the **About the whole
   specification now** banner (an information banner: the Task it was recorded about, that it was
   removed, cancelled or finished, and what to do: resolve, reject, or change its target to a Task
   that will handle it) or the **Changed in two places** banner (both changes, made independently
   and later merged), so the reason to act is read before the actions. Related to then reads
   **Specification**.
4. The actions.
5. For a done or rejected note **Resolution** (outcome, reason, Task, who and when, its source
   files) before **Observation**, otherwise Observation first. The observation is never shortened.
   A note decided (done or rejected) by an agent attempt the owner later interrupted (Switch
   agent…, ADR 0036) says what backs it, in the attention tone above its Resolution, from the
   workflow history of that attempt: "…its fix is unfinished work in progress (`3f9a1c7`), not
   verified", "…that left no work; nothing backs this resolution", "…you committed its work during
   recovery", or, while its commit is pending or failed, "…whose work is not secured". Its status,
   on the row and the details' badge, never says Done alone: "Done · not verified", or "Work not
   secured" while the commit is pending or failed.
6. **Source files**: the places the note names, as their own section.
7. **History** (Recorded with its time, and every stored change with its author, time and reason),
   only once the note has a stored change: Recorded alone repeats the context above.

The sections are the Task page's page sections (section title, section divider); History's title
carries the history icon, in line with the timeline's markers; its entries are 12 px, as the Task
history's. Reasons are Markdown, rendered as the sibling screens render free text. An agent is
named by its step and attempt (`step · attempt N`); a person by their id, and the viewer as **You**
(Polish **Ty**: the author stands alone, unlike the shared "przez ciebie"). A derived reopen is not a stored change, so it is
told only in the banner and the status, never as a dated history entry. No commit is shown.

## Actions

Open note: **Resolve**, **Reject**, **Change target**; done or rejected note: **Reopen**, **Change
target** (`spec.manage`). Each opens a dialog: a reason is required for Resolve, Reject and Reopen,
optional for Change target. Change target starts from the recorded Task of a note that is about the
Specification now, so choosing **Specification** records it there. Resolve asks how the note was handled; Task created and Task updated ask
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

## Workflow `notes` gate

A step may require the notes to be settled before it finishes or starts (a `notes` gate; the
seeded Specification workflow has one on Breakdown for the notes about the whole Specification and
one on Acceptance for every note). The Now block's **Done when**, the Finish step dialog and a start
blocker show it with the other gates, in the same list: **No agent note about the whole
specification is open** (or **No agent note of the specification is open**), `not yet · N notes
are open:` and the notes it names, each a link to it on the Notes page (as a drafts gate links its
draft Tasks), with **Open notes** (the Notes page on its Open filter) as its action and the hint "To finish, resolve or reject each open note, or move it to a
task that will handle it." No new surface is added.

After a change the note stays shown with its new status, its address naming it (as an open document
or Session stays open after its own action); the list and counts follow the filter, so a note
resolved under Open leaves the list but not the details.

## Decision requests

A decision request ([ADR 0034](../../../architecture/decisions/0034-decision-requests-are-escalated-agent-notes.md))
is a note only the owner may decide. Its mark is the signpost (`productIcons.decisionRequest`). What
the page shows comes from the list read (`state.decision`: phase, escalation, the decision in force,
a conflict) and the Specification's projection (`decisions`: the checkpoints and who carries out a
decision in place; what holds the checkout); the page never reads the workflow graph.

- **List.** Open decision requests come first, waiting for the owner then decided and not carried
  out, oldest first in each (the Overview preview uses the same order). The row keeps its shape: its
  status is the phase (**Waits for your decision**, **Not carried out yet**, **Left open when
  abandoned**), and its supporting line reads **Decision request · Specification** with the signpost,
  in the attention tone while it waits for the owner.
- **Details.** The kind is followed by **Decision request**; the status badge is the phase. A
  **Decision** section before the observation: **To decide** (the escalation's reason), while it waits
  **Recommended** (`Return to <step>`), once decided **Your decision**, **Route** (**In place** or
  `Returned to <step>, <time>`) and, while not carried out, **Carried out by** (`The agent of <step>,
or a specification session you start`). When no step will carry the decision out, a banner **No
  step carries out your decision** names why (the human-only step before which none runs, the end of
  the workflow, a result that waits for confirmation, or a person working on the step, as the Engine
  reports it) and offers **Carry out in a session**. Two merged decisions show a **Changed in two places** banner listing
  both: neither is in force. A request recorded with its note (an agent's or the owner's) has one
  History entry, **Decision requested**, with its source and the recommendation (the Engine links them
  by id, `decision.raisedWith`); an ordinary note escalated later keeps **Recorded** and **Asked for
  your decision** apart. Then each decision (**Decided: in place**, **Decided: return to <step>**), a
  replaced one muted with **Replaced by a later decision**, a conflicting one marked.
- **Actions.** While it waits: **Decide** (primary), **Resolve**, **Reject**; once decided **Change
  decision** instead of Decide. A decision request has no Change target (it is always about the
  Specification). An open ordinary note offers **Ask for my decision** (what is to be decided,
  required). Resolve and Reject say what they mean for a request (settling it yourself; no decision
  needed, a decision given is cleared).
- **Decide dialog.** **Your instruction** (required) first, then where the decision is carried out,
  with the recommended checkpoint as the first option right under the instruction. On a short
  viewport (a phone with the keyboard open) the dialog's description steps aside and the note's title
  keeps one truncated line, so the recommendation stays in view while the instruction is typed. The agent's recommended
  checkpoint leads the options and is chosen, with a **Recommended** badge; then **In place**, with
  who carries it out (the only option whose effect differs), then the other checkpoints as plain
  options. One line under them says what every return does: "Returning keeps existing Task statuses.
  The next agent receives your instruction." While a result waits for confirmation or the active
  step's attempt is an agent's, the returns are disabled and a note says why and what to do (In place
  can still be decided). Changing a decision starts on In place with the instruction in force; a
  return done already is a fact. The submit reads **Decide and return** for a return.
- **New note.** The page header's **New note** (not on an ended Specification): kind, title,
  observation (required), what it is about, and **Needs my decision**, which fixes the target to the
  Specification and says why.
- **Busy.** While an agent Turn holds the Specification's checkout (its own attempt's Turn or an
  agent of one of its Tasks), the details say so with the work it does and a link to its Session, and
  every action is disabled; a write refused `WORKFLOW_SPECIFICATION_BUSY` names the Session in the
  dialog as well.
- **Carry out in a session.** Opens the Specification's New session; the start form says what the
  Session is for, and once started its Composer holds a prepared first message naming the request,
  the decision id and the instruction (from Needs you: the request, read by the agent itself), which
  the owner sends. The Session is an ordinary Specification Session with no other rights. (A future
  automatic orchestration should start it through a Runtime contract naming the request and its
  decision version, not through the Composer draft; not implemented.)

**Needs you and completion.** The Overview's Needs you has at most one decision row per
Specification: **Waits for your decision** (`· N more`) titled by the oldest request, with **Decide**
(opens it; the row opens it too), else **No step carries out your decision** with **Carry out in a
session**. The row does not hide Next. A result that would complete the Specification while requests
are open is unavailable: Now lists the open requests as links with their phase, and the Finish menu
says the result becomes available once every request is settled.
