---
id: product.specflow.ui.specification-notes
type: product
title: Specification Notes page
status: current
scope: specflow
areas: [ui, ai]
tags:
  [
    agent-notes,
    notes,
    lifecycle,
    needs-attention,
    planned,
    postpone,
    batch,
    resolve,
    reject,
    reopen,
    retarget,
    decision-requests,
  ]
read_when:
  - changing the Notes page of a Specification at /specs/:specId/notes
  - changing its rows, filters, details, actions, dialogs or the Overview's Agent notes preview
summary: >
  The Notes page of one Specification: the views Needs attention, Planned and All, the search, rows
  that say what happens next with a note and which Task it is given to, giving notes to a Task, postponing
  them, changing several at once, a note's details with its banners and history, the owner's dialogs,
  the owner's New note, decision requests, the Overview preview and a Task's Notes.
related:
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.documents-tree
  - adr.0032-agent-note-lifecycle
  - adr.0034-decision-requests-are-escalated-agent-notes
---

# Specification Notes page

`/specs/:specId/notes` and `/specs/:specId/notes/:noteId` (page title **Notes**, after Documents in
the navigation, with no count) show the non-blocking observations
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
- **Views.** One filter button beside the search, as in Documents, offers **Needs attention** (the
  default), **Planned** and **All**, each with its count. A view other than the default shows as a
  chip that removes it. The address keeps the view in `show`; an old `status` address for closed or
  all notes opens All. On
  an ended Specification nothing needs attention, so All is the default.
- **Search** looks through the titles of all notes, whatever the view is.
- The list is in titled groups that collapse: under Needs attention **Waiting for you** (a request to
  decide, a decision whose agent the owner can start now, an agent that asks about one), **Came back** (every note to look at again, one changed in two places included) and **New**; under
  Planned **Your decisions, not carried out yet**, **Agents work on** (an agent of its Task started
  after the note was given to it, and that part is not done), **Waiting in a Task** and **Postponed**; under All the two views, then **Done**, **Outside this Specification**, **Rejected**
  and, on an ended Specification, **Left open**. Decision requests are oldest first, other notes
  latest recorded first.
- When nothing needs the owner, the list says so with the number of planned notes and **Show
  planned**; beside an alert about files that cannot be read it says **No other note needs you**, without
  the check mark. A list that cannot be read shows the Sessions list's alert with **Retry**.
- When single note files cannot be read, an alert above the list says so in every view ("1 note cannot be
  read"), that it blocks completing the Specification, and, for a missing note, a missing earlier change or changes in
  a circle, what to do: restore the missing file from Git or from the checkout where it was made, and when it cannot
  be recovered, repair the history of the note by hand. **Details**, closed at first, has each file's path in the
  repository, an action that copies it, and why it cannot be read: what is missing, in the language of the page
  (`cause`), else the parser's own words (`reason`). The other notes stay usable. The page does not open or repair such a file: the owner restores or corrects it
  in the repository.

The Runtime decides which notes need the owner (`state.attention`), which Tasks they are given to
(`state.plan`, with `inWork` once an agent of the Task started since), which Task did not do them
(`state.declined`) and how they are postponed (`state.postponed`). The page never judges it again.
Every count shows first how many notes need the owner; how many there are is secondary.

## Rows

The same row on the page, in the Overview preview and in a Task's Notes: the kind's mark (issue or
idea), the title, `kind · date recorded`, and one line that says what happens next:

- needs attention: **Waits for your decision** (attention tone), **New**, **Reopened**, **Changed in
  two places**, **Came back**, **Task did not resolve** (its agent said that it did not do it) or **Task
  ended without a statement**;
- planned: for each Task, as a link to it, "Given to ‹Task› · not started on" (with **on hold** or
  **draft, waits for approval** when the Task itself waits), "In the work of ‹Task›", or "Given to
  ‹Task› · its part is done"; or **Postponed**. A row never says that a Task will close
  the note: only a recorded statement does;
- closed: **Closed by** the Task when one closed it, **Rejected**, or **Outside this Specification**.

A row holds only the short status. The reason somebody gave (an agent, the owner) is in the details.

### Task notes

A Task screen's **Notes** section (Secondary, after Context) lists the notes planned in that Task,
the notes about it and the open ones that came back from it, from the same notes read: at most three
in the list's order, with the count ("N of M need attention", or only M when none does, as in the Overview preview) and
**All notes**. The row names the screen's own Task as **this
Task**, without a link. In one column the section collapses like the Task's Documents and Context.
Hidden while the Task has no note.

## Statuses

A note is **New**, **Came back**, **Awaiting decision**, **Awaiting execution** (an agent carries out the
owner's decision), **Given to a Task**, **In work**, **Postponed**, **Done**, **Outside this Specification**, **Rejected**, or, on an
ended Specification, **Left open**. A planned note is done when an agent of every Task of its plan
recorded that its part is done; the end of a Task never closes a note. It comes back to Needs attention
when an agent of a Task says that it did not do it, or a Task of its plan is cancelled, removed or ends
without a statement. This holds for every note resolved into a Task, whenever it was stored. When a later
attempt of a Task takes a statement back, the note is that Task's work again; a decision request goes to
the owner instead. A change made in two places with outcomes that disagree needs attention too; a fork whose
outcomes agree keeps that outcome.

What a note is about is its effective target too: an open note recorded about a Task that was
removed, cancelled or whose work finished is about the whole Specification, because no agent of
that Task will handle it (ADR 0032, amendment of 2026-12-14). It is listed, counted and judged by a
`notes` gate as a Specification note; its recorded Task stays stored and is named.

## Details

Read top to bottom as an item the owner manages, not as a document:

1. Kind and status, then the title.
2. Its context, directly under the title: **Found in**, the Session the note was recorded in as a link
   to it, with what recorded it under it (`step · attempt N`, with the attempt's Task when that is not
   the note's own Task, or **Agent conversation** for an ad-hoc Turn); **Recorded by** for an owner's
   note; **Recorded**; and **Related to** for a closed note. A Session the Specification does not list
   is not linked: the line then says only what recorded it.
3. The banner that says why the note came back (with a link to the Task, and the reason its agent gave), or
   that an agent gave the owner's decision back (**An agent gave the decision back to you**, with who and why), or the **Changed in two
   places** banner (both changes, made independently and later merged), so the reason to act is read
   before the actions. The banner does not list the actions: they are right below it.
4. The actions. Under them a planned note has **Given to a Task** (or **Given to N Tasks**) with how
   far each Task is, that the note is not done yet, and what brings it back, and a postponed one says when it comes back.
5. For a done or rejected note **Resolution** (outcome, reason, Task, who and when, its source
   files) before **Observation**, otherwise Observation first. The observation is never shortened.
   A note decided (done or rejected) by an agent attempt the owner later interrupted (Switch
   agent…, ADR 0036) says what backs it, in the attention tone above its Resolution, from the
   workflow history of that attempt: "…its fix is unfinished work in progress (`3f9a1c7`), not
   verified", "…that left no work; nothing backs this resolution", "…you committed its work during
   recovery", or, while its commit is pending or failed, "…whose work is not secured". Its status,
   on the row and the details' badge, never says Done alone: "Done · not verified", or "Work not
   secured" while the commit is pending or failed. A note such an attempt resolved into a Task is given to that Task
   and carries the same mark on its row and badge, with the sentence above its Tasks.
6. **Source files**: the places the note names, as their own section.
7. **History** (Recorded with its time, and every stored change with its author, time and reason),
   only once the note has a stored change: Recorded alone repeats the context above.

The sections are the Task page's page sections (section title, section divider); History's title
carries the history icon, in line with the timeline's markers; its entries are 12 px, as the Task
history's. Reasons are Markdown, rendered as the sibling screens render free text. An agent is
named by its step and attempt (`step · attempt N`); a person by their id, and the viewer as **You**
(Polish **Ty**: the author stands alone, unlike the shared "przez ciebie"). A note that came back has no stored change, so it is
told only in the banner and the row, never as a dated history entry. No commit is shown.

## Actions

Every action needs `spec.manage`. One main action, the rest in the menu beside it:

| Note                       | Main action     | In the menu                                                                     |
| -------------------------- | --------------- | ------------------------------------------------------------------------------- |
| New or came back           | **Create Task** | Give to Task, Postpone, Requires decision, Decide, Resolve, Reject              |
| Planned in Tasks           | **Change plan** | Bring back, Postpone, Requires decision, Decide, Resolve, Reject                |
| Postponed                  | **Bring back**  | Create Task, Give to Task, Postpone, Requires decision, Decide, Resolve, Reject |
| Outside this Specification | **Bring back**  |                                                                                 |
| Done or rejected           | **Reopen**      | Change target, as a second button                                               |

- **Give to Task** plans the note in one Task that can still handle it; cancelled and finished Tasks
  are not offered.
- **Postpone** asks until when. **Later in this Specification** moves the note to Planned until no Task
  has work left; it is unavailable, with the reason, when none has and while open notes hold the
  completion of the Specification, because the note would come back at once. **Outside this
  Specification** lets the Specification be completed without it, and requires a reason.
- **Bring back** returns the note to Needs attention at once; from outside the Specification it asks
  for a reason.

Resolve, Reject and Reopen require a reason; Change target takes an optional one. Resolve asks how the note was handled; Task created and Task updated ask
for the Task, never a cancelled or finished one (the field says so), and are unavailable, with the
reason, when the Specification has no Task that can still handle the note. Change target never changes the status. A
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
blocker show it with the other gates, in the same list. Now says each note once: **Done when** leaves out the
notes and unreadable files that have an entry in Needs you, and the whole gate when nothing else is left in it; notes without
such an entry stay there as `N more notes are open:`. The Finish step dialog and a start blocker always show the gate in
full: **No agent note about the whole
specification is open** (or **No agent note of the specification is open**), `not yet · N notes
are open:` and the notes it names, each a link to it on the Notes page (as a drafts gate links its
draft Tasks), with **Open notes** as its action and the hint "To finish, resolve or reject each open note, or move it to a
task that will handle it." No new surface is added.

After a change the note stays shown with its new status, its address naming it (as an open document
or Session stays open after its own action); the list and counts follow the view, so a note given to
a Task leaves Needs attention but not the details.

## Changing several notes

Every open note has a checkbox, except a decision an agent will carry out, and each group's header has
one for the whole group. Ticking a note opens nothing; clicking its title does. While any note is
ticked, a bar under the list shows how many, **Create Tasks**, and **More** (Give to Task, Postpone,
Resolve, Reject). An ended Specification has no checkboxes.

- **Create Tasks** returns the Specification to the step its workflow declares with `produces: tasks`,
  with the notes and what the owner adds as the feedback, and starts that step's agent; its Session
  opens. The dialog names the step first. It is offered when that return is possible now
  (`actions.return.targets[].producesTasks`) and no agent's attempt or result would be cut off by it;
  otherwise the bar's button is **Give to Task**. When the return was made and the agent could not
  start, a repeat starts only the agent. When the Specification waits at that step already, nothing
  returns: the agent gets the notes and the guidance as the owner's message, beside the feedback the
  step was sent back with. The agent works in the Session its start check prefers. A single note's details offer the same as their main action,
  with Give to Task in the menu. Where Give to Task finds no Task that can take the notes, its
  dialog offers Create Tasks instead.
- One request changes all selected notes with one outcome (`POST /api/specs/:specId/notes/changes`).
- Decision requests can be ticked but are left out of every change, and the dialog says how many: only
  the owner decides them, one at a time.
- The bar says when selected notes are planned already, because a new outcome replaces their plan.
- A note that changed in the meantime is refused alone. It stays ticked with the reason on its row, and
  the bar says how many were not changed.
- Resolve offers only the outcomes that name no Task.
- One change takes at most 100 notes. At the limit no further note can be ticked, and the bar says why.

## Decision requests

A decision request ([ADR 0034](../../../architecture/decisions/0034-decision-requests-are-escalated-agent-notes.md))
is a note only the owner may decide. Its details carry the signpost (`productIcons.decisionRequest`). What
the page shows comes from the list read (`state.decision`: phase, escalation, the decision in force,
a conflict, and who carries the decision out, `carrier`) and the Specification's projection
(`decisions.returns`: the checkpoints; what holds the checkout); the page never reads the workflow
graph.

- **List.** Requests that wait for the owner are the first group of Needs attention, oldest first. A
  decided request the owner can do nothing about now is under Planned, in **Your decisions, not carried out
  yet**: an agent will carry it out, a step ends first, or another agent works in the checkout. One whose
  agent the owner can start now or has to answer, or with two decisions that disagree, stays in Needs
  attention. The counts in the filter, on the Overview and on a Task follow the same rule.
- **Details.** The kind is followed by **Decision request**; the status badge is the phase, or
  **In progress** while an agent carries the decision out and **Waiting for you** while it asks. A
  **Decision** section before the observation: **To decide** (the escalation's reason), while it waits
  **Recommended** (what the agent recommends and why, and `Return to <step>`), once decided **Your
  decision** (**The agent decides.** when it was left to the agent) and **Route** (**Don't go back**
  or `Returned to <step>, <time>`). Two merged decisions show a **Changed in two places** banner listing
  both: neither is in force. A request recorded with its note (an agent's or the owner's) has one
  History entry, **Decision requested**, with its source and the recommendation (the Engine links them
  by id, `decision.raisedWith`); an ordinary note escalated later keeps **Recorded** and **Asked for
  your decision** apart. Then each decision (**Decided: don't go back**, **Decided: return to <step>**), a
  replaced one muted with **Replaced by a later decision**, a conflicting one marked.
- **Who carries it out.** One sentence under the facts, from `state.decision.carrier`, and one action:

  | Carrier                         | Sentence                                                | Action                                                     |
  | ------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
  | Automation                      | An agent carries out the decision before the next task. | None; the menu is in the header                            |
  | A step                          | An agent carries out the decision in `<step>`.          | None; the menu is in the header                            |
  | An agent that works             | An agent is carrying out your decision.                 | **Open session**                                           |
  | An agent that asks              | The agent waits for your answer.                        | **Open session** (primary)                                 |
  | The owner                       | None                                                    | **Run with agent** (primary)                               |
  | The owner, after an agent ended | The agent finished without carrying out the decision.   | **Run with agent** (primary); **Open session** in the menu |
  | The owner, no agent to start    | Choose an agent to carry out the decision.              | **Run with agent…** (primary)                              |
  | The owner, another agent works  | You can run an agent when the current one finishes.     | None; the menu is in the header                            |
  | The owner, a result to confirm  | Decided · after the result of `<step>` is settled       | None; the menu is in the header                            |
  | The owner, a person on the step | Decided · after `<step>` is finished                    | None; the menu is in the header                            |
  | The owner, no agent can do it   | Decided · no agent can carry it out                     | **Change decision** (primary)                              |

  The list says the same in its line. No agent can do it when the decision was changed in two places, or
  when no step an agent does comes after the return.

- **Run with agent** starts the agent that asked and opens its Session. When none is known (the
  owner's own request, or it could not be started) the button is **Run with agent…** and the agent
  choice of every other start opens first. The choice also opens when only another agent can start: the
  limit of its provider, not signed in, not installed, no model. Another failure says **The agent did
  not start** and why. After a lost answer pressing again never starts a second agent. The failure goes
  once somebody else carries the decision out.
- **Actions.** While it waits: **Decide** (primary), **Resolve**, **Reject**; once decided **Change
  decision** instead of Decide. A decision request has no Change target (it is always about the
  Specification). An open ordinary note offers **Requires decision** (what is to be decided,
  required). Resolve and Reject say what they mean for a request: settling it yourself, after which
  completion no longer waits, or, with a Task chosen as the outcome, leaving it to that Task's agent while completion waits; no decision
  needed, a decision given is cleared.
- **Handed to a Task.** The owner may resolve a request into a Task; that Task's agent then answers it. The
  agent carries the decision out, saying what was decided and why, or gives it back with a reason, and then
  it waits for the owner again. No other agent settles it, and an agent never passes it on. When the Task is
  cancelled, removed or ends first, the request waits for the owner again with the same banner as an ordinary note
  (**Its Task was cancelled**, with the Task).
- **Given back.** An agent of the Specification may give a decided request back too. It waits for the
  owner again, among the other requests in the order in which they started to wait. The banner says who gave it back and why, **To
  decide** keeps the original question, and History has **Decision given back**, with the earlier decision
  marked as no longer in force.
- **Decide dialog.** The note's title, then **What should the agent do?** (required), then **What
  next?** with two choices: **Don't go back** and **Go back to an earlier step**. Above the field stands
  **Agent recommends: …** with **Insert**, which puts the text in the field; nothing stands there when
  the agent recommends nothing or the request is older than recommendations. The reason for not going
  back stands under it. The recommended choice
  has the badge **Recommended** and is chosen from the start. Going back shows the step list (**Choose
  a step**): the recommended step first, with the agent's reason, then the others in workflow order. With
  nothing recommended the dialog starts on Don't go back. When the steps arrive after it opened, it takes
  the recommended one unless the owner changed something. The inserted text sent unchanged with the
  recommended choice is recorded as the agent's recommendation, anything else as the owner's own
  decision. While a
  result waits for confirmation or the active step's attempt is an agent's, going back is disabled and
  says what to do first (**First confirm or reject the result of `<step>`**, or that the owner's saved answer to it has to be applied first, **First take over the
  agent's work on `<step>`**). A missing instruction or step is named at its field, which takes the
  focus. A return blocked after it was chosen is not sent. Changing a decision starts on Don't go back with the instruction in force; a return done
  already is a fact. The submit reads **Decide and go back** for a return. On a short viewport the
  note's title keeps one truncated line.
- **New note.** The page header's **New note** (not on an ended Specification): kind, title,
  observation (required), what it is about, and **Needs my decision**, which fixes the target to the
  Specification and says why.
- **Busy.** While an agent Turn holds the Specification's checkout (its own attempt's Turn or an
  agent of one of its Tasks), the details say so with the work it does and a link to its Session, and
  every action is disabled. Where the Runtime allows it (`state.decision.whileAgentWorks`), **Decide**
  and **Change decision** stay enabled: the dialog decides without going back, and the return says that
  it is possible once the agent finishes. Such a request is listed as if no agent worked. A decided request says it only in its menu, at **Change decision**: **When
  the agent finishes**. A write refused `WORKFLOW_SPECIFICATION_BUSY` names the Session in the
  dialog as well.

**Overview.** Now has one row for each decided request, titled by it, in the group its carrier puts it
in: **Next** (automation or a step carries it out), **In progress** (an agent works on it: its tool and
how long, **Open session**) or **Needs you** (an agent asks: **Open session**; or the owner starts
one: **Run with agent**). A row the owner can do nothing about yet (a result to confirm, a person on the
step, another agent at work while the decision cannot change) is in **Next** and says what it waits for; the result to confirm is in the
step's own block. When no agent can carry the decision out, its row stays in Needs you with **Change
decision**. Otherwise that is in the row's menu. **Change decision** and **Resolve** open the note
with their dialog; a reload or Back shows the note alone. The question of a Session that carries a
decision out has no second row. The requests
that wait for the decision share one row in Needs you: **Waits for your decision** (`· N more`) titled
by the oldest, with **Decide** (opens it; the row opens it too). When an agent gave that one back, the
row says so with the first sentence of its reason; the note has all of it. No decision row hides Next.
A request has exactly one row also while the reads of the workflow and of the workspace land one after
the other: once it is decided it is no longer among those that wait, and one that is given back keeps
a row.

**Completion.** A result that would complete the Specification while requests
are open is unavailable. Now names as links with their phase only those without a row of
their own (a `notes` gate never counts decision requests), and the Finish menu says the result becomes available once every request is settled.

Unless the workflow allows open notes at completion (`openNotesAtCompletion`), every other open note
nobody accounted for, one postponed for later too, holds the completion as well. While the
step the Specification is at can complete it, Needs you has one entry for all of them, like its
neighbours: "2 unaccounted notes", "They block completing the specification", and **Review**, which opens
Notes with the default filter. Now does not repeat them. The Finish menu says that the result becomes
available once every open note is accounted for, a refused finish links to the same place with
**Review**, and when they hold the end of the last wait, **End wait** is not offered. When
the workflow allows them, there is no such entry; the
finish dialog says how many notes stay open.

A note file that cannot be read has its own entry in Needs you, whatever step the Specification is at:
"1 note cannot be read" (one entry for several), "It blocks completing the specification", and **Review**,
which opens Notes, where the alert names the files. It stops no Task.
