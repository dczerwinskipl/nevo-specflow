---
id: product.specflow.ui.workflow-execution
type: product
title: Manual workflow execution and Task authoring
status: current
scope: specflow
areas: [ui, workflow]
tags: [workflow, manual-execution, task-authoring, now-block, close, abandon]
read_when:
  - changing the Now block of a Task or of the Specification Overview, or its dialogs
  - changing Task authoring on the Full Task page (documents, context, dependencies, details)
  - changing the first-start confirmation, Finish or Return dialogs, or exit gates in the UI
  - changing Close specification or Abandon specification
  - changing Run with agent (its Now block states, dialog, Stop, Continue, Take over, owner confirmation)
  - changing what Close lists as uncommitted changes
  - changing what Close asks about the files of a worktree, or the notice of a Close that left something
  - changing the attempt hand-off record in the Session conversation or where View changes is offered
summary: >
  How a person runs a Specification and its Tasks entirely in the UI, without any Session: the
  projection-driven Now block with one main action, the Finish, Return and first-start dialogs, exit
  gates, Task authoring on the Full Task page (documents in the Secondary, context, dependencies,
  details), the lifecycle actions, Close and Abandon with grouped blockers, and Run with agent (the
  start dialog, attempt states, the attempt commit and its View changes entry points, the Session's
  hand-off record, owner confirmation, take over and history).
related:
  - product.specflow.ui.changes-viewer
  - product.specflow.ui.specification-overview
  - product.specflow.ui.interaction-model
  - product.specflow.ui.shell-geometry
  - reference.api.specification-workflow
  - reference.api.task-reads
  - adr.0024-tasks-are-resources
  - adr.0023-neutral-workflow-coordinator-and-manual-execution
  - adr.0026-agent-step-execution
  - architecture.runtime.agent-step-execution
---

# Manual workflow execution and Task authoring

A person can create a Specification, author its documents, create Tasks of the project's own types,
edit their documents, context and dependencies, approve them, advance the Specification and every Task
step by step, and close or abandon the Specification, entirely in the UI and without an agent. Opening
anything only inspects; every change is an explicit action recorded with the person as its actor. The
Specification Overview and the Tasks page are described in
[Specification Overview](specification-overview.md); the data is the
[workflow action projection](../../../reference/api/specification-workflow.md) and the
[Task reads](../../../reference/api/task-reads.md).

## Rules

1. **Projection-driven.** The UI renders the Engine's action projection: a position (`not-started`,
   `ready`, `active`, `waiting`, `blocked`, `terminal`) and the actions allowed now. It never branches
   on step ids, never invents results and never mutates to discover actions.
2. **Titles, not ids.** Steps, workflows, transitions and returns are shown by their title. The step id
   and the workflow revision are detail: the step id only in the history meta, the revision only in
   the [Workflow inspector](#workflow-inspector)'s Technical details, the history meta and the
   Specification's Details; for a Specification and a Task alike. The Now lines name no attempt
   number; it stays in the history and in an agent step Session's name ("Implementation · attempt
   2"). The Workflow panel numbers a step's attempts only once it has more than one.
3. **Only allowed actions are shown.** A disallowed action is omitted. When nothing is allowed and the
   reason is not evident, one sentence says why. Exception: **Put on hold** during an active attempt
   stays visible, disabled, with its reason ("finish or return the current step first").
4. **One main action, in the Now block** (Approve, Resume, Start, Finish step, Close specification).
   Other lifecycle actions (Edit details, Put on hold, Cancel, Remove) are in the header overflow.
5. **The Task Type is immutable**: chosen at creation, never edited; a Task whose type is no longer
   allowed is cancelled or removed and created again.
6. **State is never colour alone**: every toned line has an icon or words; refusals and conflicts are
   `role="alert"`; the position is a polite live region.
7. Action labels carry no trailing ellipsis, and status icons sit on the first text line
   ([UI/UX guidelines](../../../design-system/principles/ui-ux-guidelines.md#action-labels)).

### While a Git operation is unfinished

A merge, rebase, cherry-pick or revert in the checkout holds starts of agents, commits and Close
([ADR 0047](../../../architecture/decisions/0047-one-rule-for-an-unfinished-git-operation.md)). One line
stands in place of the action it holds, here and on every other screen:

| Operation   | English                   | Polish            |
| ----------- | ------------------------- | ----------------- |
| Merge       | Merge in progress         | Trwa merge        |
| Rebase      | Rebase in progress        | Trwa rebase       |
| Cherry-pick | Cherry-pick in progress   | Trwa cherry-pick  |
| Revert      | Revert in progress        | Trwa revert       |
| Another one | Git operation in progress | Trwa operacja Git |

**Open branch** follows it ("Rebase in progress · Open branch"), except in a Session without a
Specification, and in the [line of finished work](specification-overview.md#actions-of-finished-work) in
Now, which is itself the link to the repository ("Rebase in progress ›").

- The screens read `waits` of the checkout's Git state (`runWithAgent`, `commit`, `confirm`, `close`) and the
  operation itself. They do not decide from the kind of the operation what is held.
- `runWithAgent` holds Run with agent, Resume agent, Hand to agent, what starts an agent in a Session, and switching
  [automation](specification-overview.md#automation) on or changing its Tasks.
  `commit` holds commits and their retries, Switch agent and Confirm and suspend. `confirm` is there only
  with automatic commits: then Confirm, Reject, Finish, Take over and a start by hand are held too. Without
  them a person can still do the step by hand.
- The line stands where the button stood and is as tall as the button, and the text around it stays (who
  runs the step, the row's `⋯`). So nothing moves when the operation ends.
- It is said once per block. A page with several held rows says it above them.
- It is not an error: the line is plain text or an attention note, never red.
- Changes, history, documents and Sessions stay available.
- The actions return without a reload. The Git state is read again when the window gets the focus and, while
  an operation is unfinished, every 20 seconds in a visible tab. When the operation changed, the workflow,
  the Specification and its Tasks are read again too.

## Now block

The top of the Full Task page, and of the Overview (its Specification variant is in
[Specification Overview](specification-overview.md#sections-and-order)), directly under the summary.
In reading order:

1. **Subject status** when it changes what can happen (a draft needs approval; on hold with its reason;
   an abandoned Specification with its reason). A Task's draft and cancelled notes sit under
   its title with the status glyph (`edit`, `close`) and a neutral tone: a status
   alone is not attention. An on-hold Task's Now leads with the hold: **On hold** (`circle-pause`)
   as its title, the reason under it, and where the workflow stands as the quiet line ("Not started ·
   First step · Implement"), with **Resume** as the main action; the header does not repeat the
   hold while Now shows it.
2. **Position**: the step title, or Not started / Completed / Abandoned (a Specification reads "Work
   completed": it is not closed yet); on the Overview the step
   track and its label (see [Specification Overview](specification-overview.md#sections-and-order));
   and one quiet line ("In progress since 11:18 · started by you"; or the first step, "First step · Design" before a Task's first start; or how
   it continues; "Starting…" while a start is recorded). **The Task screen is compact** (owner
   visual review, 2026-12-11): its header is the step title with "n / m" (the step's place among
   the Task type's steps, from the Specification projection's Task types) and **Workflow** as a
   text action; under it one state row, the state on the left ("You're working on it · started 5
   min ago", "Ready to start", "Agent working" with the provider) and the main action on the right
   (the state keeps 12rem; when two actions would leave it less, they wrap under it, starting at
   the text's left edge under the facts line, while the row's ⋯ stays in its top-right corner on
   the title line: it belongs to the whole row, owner 2026-12-11, variant B; every NOW row on
   both screens); before the first start the header is the
   first step's title. Its Now has no Goal, no "Then" line and no "who acts" line. When an agent
   holds the step, the quiet line is the **agent-work row** instead (`NowExecutor`), the same row
   as an open attempt on the Specification's NOW (`TaskWorkRow`, owner, 2026-12-11: the same
   information has the same representation on every screen): the state's mark (the spinner while
   it works), the state as the Specification's `activeWorks` names it, in its tone ("Agent
   working", "Waiting for your answer", "Ready for your confirmation", "Stopped, needs your
   decision", "Stopping the agent", "Agent status unknown"), one line `tool · time`
   ("Claude Code · 6 min", "Claude Code · asked 5 minutes ago"; never the model), and the commands
   on the right, the attempt's whole action set (no second action row): working — **Open session**
   (the primary), **Stop agent** in the row's ⋯ ("More for ‹task›"); waiting — **Answer the
   question** (the Session), Stop agent (⋯); stopping — Open session; unknown — **Check outcome**,
   Open session; ready for your confirmation — **Confirm**, **Reject**, the Session in the ⋯;
   the agent ended its Turn without a result — **Answer in the session**, the other commands in the
   ⋯ (see [After the agent stops](#after-the-agent-stops));
   stopped (any other end, a refused result, a Session never started) — one button:
   **Resume agent** (or **Retry start**), or **Switch agent…** while resuming is blocked now (see
   [Switch agent…](#switch-agent)); the other legal decisions (Switch agent… or Resume agent,
   Check again, **Take over…**) and the Session in the ⋯; a return that
   waits — **Returning…** (disabled) or **Stop again**, then Open session. A result being applied
   reads as the agent working, as on the Specification. The note under the block says what the
   state means (why it stopped, what Confirm applies, why the return waits). **Something
   runs, the state line says so first**: while an agent works or is being stopped, or a person's
   attempt is in progress, the title leads with the in-progress status mark of every surface (the
   blue spinner of a Task "In progress" in a list or Depends on; a state mark, never an entity
   icon): "Agent working · Review", "Stopping the agent · Review", or the step for a person's
   attempt. The compact Task Now, whose heading is the step, says it on the state row instead: the
   mark before "You're working on it", or the agent's state in the info tone. An agent waiting for
   you, a stopped or interrupted attempt and a result waiting for
   confirmation have no spinner: nothing runs. **Actionable readiness leads**
   (owner, 2026-11-26): a Task its dependencies hold reads **Waiting for dependencies** (clock,
   attention tone) as its state, "Not started" as the quiet line (the compact heading names the
   first step), and
   closes the state with "2 dependencies remaining · View dependencies ›". The domain state is
   unchanged; only the order and weight of its presentation.
3. **What the step is for.** Neither Now repeats it: the step's purpose is on the Workflow
   panel's current step card, and its instructions are in the Workflow panel.
4. **Done when**: the active step's exit gates, met or not, as one checklist (the same list for the
   Specification and the Task). It is read from the step's results (`position.exits`), so it shows
   whoever runs the attempt, an agent included, when the viewer has no Finish step. A met gate is a
   success check with the document that meets it; an unmet one is an open circle with "not yet",
   neutral, because the step is being worked on and the main action is its fix. A gate reads as
   what it needs, by the document's file name, never the type id ("behaviour.md has an Acceptance
   section · not yet"; without a document yet, by the type's word: "A Behaviour document has an
   Acceptance section"); a gate with its own declared label shows that label. The missing sections
   are named only when the label does not name exactly those ("not yet · Risks section missing").
   The Finish dialog uses the same words in the attention tone. Only a gate that cannot be met as
   things are says why (its file is missing or cannot be read). A gate that requires more than the
   initial content (`content: non-baseline`) says "not yet · initial content only" while its
   document still holds it. A gate on the drafts of a step that produces Tasks (`scope: drafts`,
   such as the breakdown's "each draft Task's task.md is written, or its initial content accepted")
   counts the drafts that fail it ("not yet · 2 tasks have initial content only:") and lists them
   under its line as links to their Task screens, one per line, in Task id order: the first three,
   then "Show N more" (four are shown in full). The links are that gate's fix, in Done when and in
   the Finish dialog alike; no other action repeats them. A derived label of a drafts gate names
   what each draft needs: on the Task scope (`documentType: task`) "Each draft task's scope is
   written"; on another document type that type, with every condition the gate declares ("Each
   draft task's Test plan document is written and has a Verification section"). A gate on one
   document that declares both says both too ("behaviour.md is written and has an Acceptance
   section"). Results that need different gates get one list each ("Done with Approved
   when"); a result that waits for open Tasks is left out (see Open Tasks). Where the work goes next
   is the Workflow panel's, not a "Then" line. A `notes` gate leaves out the notes and files that Needs you
   shows, and is left out itself when nothing else is in it ([Notes](specification-notes.md)). A step with no document gates (the shipped workflows
   declare none) has no "Done when" at all, never an empty heading; no document carries a relation
   label then, only its content state.
5. **Blocking reasons**, one line each with a link to where it is fixed (a missing required
   context entry · See Context; dependencies that can never finish). Dependencies still to finish
   are the readiness lead above, not a second line. An awaited process artifact is
   one neutral line.
6. **Last completed** (both screens, one component, after the actions): under a divider, the
   label "Last completed", then the newest completed result: the step as the title on the Task
   screen (the subject on the Overview), one facts line "result · executor · age" (on the Overview
   "step · result · executor · age": the same information in the same form on both screens; the
   executor is the agent's tool or the person; a rejection reads "Rejected by ‹person›", never as
   done, without a separate executor; a result that returns the work in the attention tone), then **View changes
   ›** only when the result's attempt committed (see [The attempt's changes](#the-attempts-changes)),
   **View result ›** only when the result has feedback and **Session** when the attempt has a
   Session the viewer may open. "N earlier results" on the label line expands the
   others in place. The Task screen reads its own workflow history and applies the record rule the
   workspace's `recentResults` applies (an attempt of a work step that ended with a transition,
   confirmed, rejected or needing no confirmation; a result that waits for the owner's confirmation
   is the step's own row, never Last completed), so both screens list the same results in the same
   order. It is absent when there is no result. It replaces the Last hand-off below wherever it is
   shown; the Last hand-off stays the component of the step's own row on other surfaces.
7. **Last hand-off** (the Specification and the Task, one shared component): under a divider, the
   label "Last hand-off", then one row: a status mark and the result as its title ("Breakdown
   approved"); the row opens nothing (one navigating action per kind of detail, View changes' and
   View feedback's; the work history is the header's History action); under it one line each for the step
   ("Review the breakdown"), who handed it over ("Claude Code · Opus 5.5") and when ("Nov 25, 5:09
   PM"); then what the attempt committed, with the Commit icon ("[commit] 3 documents · 3ca401a",
   from the history read, when an agent's attempt committed) and **View changes ›** at the end of
   that line; then **View feedback ›** when the
   hand-off left feedback, which opens the shared [Feedback view](#feedback) directly. The
   feedback is never previewed here: no fade, no cut fragment, no nested Show/Open (owner review,
   PR 169: one kind of information has one place of detailed presentation, with any number of
   direct entry points). A hand-off the next attempt must act on (a result that returns the work such as a review
   that requested changes, or a return) is marked in the attention tone (its status mark and
   `data-handoff-tone="blocking"`), with the same one View feedback. One rule decides that tone
   wherever a result appears (the Specification's and the Task's Now, the history and the
   Feedback view): the verdict of the result (`returns`), never its name or label. The Now of a terminal
   run shows no hand-off.
   **Review findings** follow either of them, last in Now, under a divider: "3 open review
   findings", "2 blocking" (else "Non-blocking"; "Left open when the workflow ended" once it did; while you work on a step that answers them "14 review findings need your answer", "4 blocking · 15 open", then "Every review finding has an answer") and **View findings ›**, which opens the
   [Review findings](#review-findings) screen. With no finding open the same row says
   "3 closed review findings" without a second line, also after the workflow ended, so an accepted
   risk stays reachable. Findings that only a result or a held suspension waiting for confirmation raises are named
   before the owner confirms it: "2 new findings, not confirmed yet", or, beside open ones, "2 new, not
   confirmed yet" at the end of the second line. A run that never had a finding has no row.
8. **The main action**, with at most one button-styled secondary, for the Specification and the Task
   alike (one rule, `nowActionPlan`). Finish step is the main action while some result can be taken.
   When every result waits for an unmet gate whose document exists, opening it is the main action
   ("Open task.md", with "Add the Verification section to task.md to finish.") and Finish step is the
   secondary. For an unmet drafts gate the fix opens its first failing draft: on the Task scope
   **Prepare scope** (with "To finish, write the scope of each listed task or use its initial
   content as scope." while they hold only their initial content), on another document type **Open
   task** with that document and every condition the gate declares ("To finish, each listed task
   needs a Test plan document with a Verification section, written or its initial content
   accepted."); built from the gate's facts, never from a step id; at a step that produces
   Tasks New task then stays a quiet button and is never the primary. An unavailable Finish step and Hand to agent beside another secondary are in the ⋯
   menu, which is left out when it has nothing to hold. Beside it, **Workflow** opens the
   [Workflow inspector](#workflow-inspector) (on the Specification Overview it is "Workflow ›" in
   the phase heading): Return to an earlier step, the step id and the revision are there. Workflow
   history is the page header's Activity history. A lifecycle main action (Approve, Resume) replaces
   the workflow actions and is not repeated in the header.

**Rows and the step's own Now** (see
[Specification Overview](specification-overview.md#sections-and-order)): the Overview's work groups
(Needs you / In progress / Next) are rows of one component: a state mark, the subject, one facts line
"step · state · time", the agent's executor line and the row's commands beside it, each the existing
operation. The subject's own step, on the Task page and on the Overview alike, is the Now block
described here; an agent's attempt in it is that same row (the agent-work row above), its state
as the title because the step is the heading. At a ready step **Run with agent** is the
main action when an agent may do the step, and **Start myself** (the manual start) stays beside it as
the secondary: a missing default provider or model is chosen in the agent start dialog and never
blocks the manual start. A held Task's **Resume task** is its Needs you row's command on the
Overview and the main action of its own Now. **One primary** per page: none while the page is stale;
while an agent's outcome is unknown it is **Check outcome**, the only way on (a secondary button when
the person may not check it). While it checks it reads "Checking…" and cannot be pressed again; an
outcome that stays unknown changes the row's one line ("The agent may still be working. Check again
in a moment."). No other disabled control is ever filled.

**Stale**: when the subject's projection read fails twice in a row (counted from the last good
read, never by the data's age), or the owner's own Refresh failed, while the last projection is
shown, every state-changing Now command (Start, Finish step, Confirm, Reject, Stop agent, Resume
agent, Take over, Check outcome, Re-evaluate wait) is disabled in place, points at the page's notice
as its reason (`aria-describedby`) and none is filled; navigation (Open session, a gate's document,
the Task links) stays live. One failed read changes nothing visible, however old the data is.

The full attempt history is the Secondary (Task history, Activity history), closed by default and
opened by the header's history toggle.

## Dialogs

- **Finish step.** The result is a full-row clickable list (`ChoiceList`) of the projection's transitions, each with where it goes ("Goes to Implement · feedback required", "Ends the workflow"). Feedback is required when the chosen transition requires it (inline error, Finish disabled); when feedback exceeds `TASK_STATUS_REASON_MAX_LENGTH` (16,384 characters), **Save as artifact** becomes the primary action (also pinned in the footer so it stays reachable with a mobile keyboard open), saving the text to a new `.md` document, attaching it, and replacing the inline text with a short reference while preserving entered text on any failure. Artifacts are optional: existing documents can be attached (with `Combobox` / mobile `PickerSheet`) or files imported directly from disk in-form (using `planImport` and idempotent `operationId` retention on unconfirmed writes). Finishing is blocked while an artifact import or feedback-artifact save is in flight; draft documents attached as artifacts clarify that they stay draft documents, and uncommitted-artifact warnings follow the real Git commit state rather than hiding newly imported files when commits are manual. Below `sm`, the dialog fills the viewport with a pinned compact footer (omitting duplicate Cancel when `×` closes and keeps the draft). A step that produces Tasks lists the drafts it proposed earlier, ticked: ticked drafts stay drafts, unticked ones are cancelled, Tasks created by hand are not affected; keeping a draft that depends on an unticked one is refused in the dialog.
- **What the commit did.** With automatic commits off, a Finish, a Return, a Confirm, a Reject and a
  Retry commit commit only their own workflow changes. When that commit left something behind, the
  Now block says so beside the subject's position (the latest such change of the subject; until its
  next attempt is active), keeping the change ("The step is finished.", "The run is back at the
  earlier step.", "The result is confirmed.", "The result is rejected.", "The commit was tried
  again.") apart from its commit: a file edited outside SpecFlow ("… stay uncommitted …. Commit those
  files in Branch → Commit; otherwise Close includes them."), shared workflow files that also
  hold other uncommitted workflow changes ("The shared workflow files stay uncommitted because they
  also hold other uncommitted workflow changes, … (<paths>). Commit them in Branch → Commit."),
  earlier changes that cannot be separated from it ("The workflow files of this change also hold
  earlier changes that cannot be separated from it, so SpecFlow made no commit (files: <paths>).
  Commit them together in Branch → Commit."), a change already recorded earlier, so no commit was
  made now ("SpecFlow made no commit now, because this change was already recorded earlier. …"), a
  Retry commit with nothing left to commit ("Nothing was left to commit, so no new commit was
  made."), and a commit that failed ("Its workflow state
  was not committed (<code>): it stays uncommitted. Commit it in Branch → Commit …"). A commit
  that took everything says nothing more.
- **Exit gates.** The selected result lists the gates it needs (met ones as satisfied checks, unmet
  ones with what is missing, in the attention tone, and an action such as opening or creating the
  document): here the gate refuses the action the person is about to take. While one is unmet Finish
  is unavailable for that result and other results stay available. The Now block lists the gates as
  its neutral "Done when" checklist. A gate action closes the dialog but keeps its
  draft (result, feedback, artifacts) and opens the document in the Secondary; Finish step reopens the
  dialog with the draft and evaluates the gates again. A draft Task's link under a drafts gate does
  the same and opens that Task's screen. The dialog judges a drafts gate without the drafts the
  owner unticks (the finish cancels them, and the Engine does not judge them): it lists only the
  failing drafts that are kept, reads as met once none is left, and Finish becomes available when
  that was the result's only unmet gate. Any other unmet gate still blocks, a kept draft that
  depends on an unticked one is refused by the Engine as before, and a refusal is shown in the
  dialog.
- **Open Tasks.** A result that completes the Specification is unavailable while any Task is open
  (owner decision A, [ADR 0024](../../../architecture/decisions/0024-tasks-are-resources.md)): the
  dialog names each open Task with why it is open ("t-02 is in progress, t-05 waits for other
  tasks") and Finish stays disabled for that result. The Now block says the same for each such result
  with **See Tasks**, and does not list the gates of such a result (meeting them would not help). On
  the Now block, Finish step is the main action only while some result can be taken; otherwise it
  moves to the ⋯ menu, unavailable, with the reasons, and an unmet gate's action becomes the main
  action only when meeting it would make a result available. When the Engine says the finish itself
  can close the open Tasks (`resolvableByFinish`), the dialog names the Tasks still open after the
  drafts the owner unticked and how each closes: "Untick t-08 below" for a draft of this step,
  "Cancel t-02 in Tasks first" for one only a status decision closes (the dialog sends no
  decisions). Finish becomes available once unticking leaves no Task open ("Finishing cancels the
  drafts you unticked"); such a result counts as available in the Now block, which asks
  to untick those drafts instead of naming them as open. A refused finish (the Tasks changed after
  the projection was read) shows the same explanation. Abandon remains the way to end a
  Specification with open Tasks.
- **Findings of another step** (`FinishAnswers`). The dialog says what the finish hands over: how many
  findings are marked as fixed and how many are disputed. The blocking findings without an answer are
  counted apart, in an attention note: they stay open, and the review must settle them before the work
  can be accepted. Non-blocking ones without an answer are one quiet line. "Go to the unanswered
  findings" closes the dialog, keeps its draft and opens the [Review findings](#review-findings) at the
  first of them. Missing answers never make Finish step unavailable. The dialog has no field to answer
  a finding: that is done on the finding.
- **Open findings.** A result that waits for blocking findings of this step (`openFindings`) can be
  chosen, and Finish step stays the main action. The dialog then lists those findings between the
  gates and the feedback as the compact rows of [Review findings](#review-findings), each with an
  outcome: Verified, Unfounded or Risk accepted. The hint says to choose another result when one is
  still not fixed. The footer counts how many are decided ("3 of 12 decided"; one that still needs its
  reason is not), above the reason why Finish cannot run, so the count stays while the list scrolls. It
  is beside the buttons on Wide; on Narrow the order is the count, Finish step, Cancel. Nothing is preselected; a reason field appears
  only for Unfounded and Risk accepted, which need one. Finish stays enabled: a submit without an outcome or a reason names it at the finding and focuses the first
  one. The outcomes go with the finish. Another result sends none, and what was chosen stays in the
  draft. A finding the projection names without its data gets no outcome: the row has its id and says
  that its text is loading or could not be read, one Retry for the list reads the projection again, and
  until then a submit of that result leads to the Retry. An answer given before counts again once the
  same finding is back. A finding that changed after its answer asks again; one that was closed is no
  longer listed or sent. A finding marked Verified is recorded with the text "Marked as verified when finishing the
  step, without a note.", since the dialog asks for none.
- **Undecided Tasks.** A result that leads to a step that only waits for Tasks is unavailable while a
  Task is a draft or escalated (`tasks-undecided`). The dialog and the Now block name those Tasks and
  say to approve, resume or cancel each one, or, for drafts of this step, to untick them. A waiting
  agent result that leads there says the same above Confirm, which is disabled, and its row reads
  "Waiting for task decisions"; Reject stays available. When a Task changed so that the result's
  decision about it no longer applies, the row reads "The result must be rejected", the text names
  each such Task and what it is now, and Reject is the main action: neither Confirm nor what it
  would apply is shown.
- **Return to an earlier step.** Opened from the Workflow inspector (and from a NOW attention row
  that asks for it): the projection's allowed steps and the reason, required when the return
  requires it.
- **First start of a Task** confirms what will be pinned: Task Type, workflow and revision, first step.
  Confirming sends the previewed revision; when the workflow changed in between, nothing starts and the
  dialog shows the new revision and the change ("Not started: the workflow changed just now", **Start
  with rev N**). A type no longer allowed explains that the Task keeps its type and offers **Not now**,
  **Cancel task** and **Remove task**. Later steps start without confirmation.
- **Approve with a missing required context entry** stays allowed and confirms first, naming the entry
  and saying the Task cannot start until it is fixed. Awaited process artifacts give no warning.
- A wait step has no Finish: it settles by itself; only Return is offered when allowed.

## Workflow inspector

**Workflow** in a Now block (a Specification's or a Task's) and the workflow title in the
Specification's Details open the subject's Workflow inspector: the Secondary on split layouts, its
own stacked screen with "Back to <screen>" on Narrow. Its header is the workflow's name ("Build
and review", "Feature specification"). It reads only what exists (the subject's projection, its
`/workflow/history`, and the steps: the Specification projection's `outline.steps`, a Task read's
definition section) and changes nothing except through Return, the existing command. It explains
the process, not the whole execution record (owner's visual review, 2026-12-11): one vertical
stepper of the declared steps in declared order, never drawn as progress.

- **Done and future steps** show their state icon (done: a check; to come: a grey dot) and name
  only. Their chevron opens the rest: the step's goal (a Task's definition carries one per step),
  its finished attempts (result → where it went, who and when; "After Changes requested in
  Review" when an attempt ran again) and where its results lead ("Changes requested →
  Implementation", a direction glyph, never a button): listed for a step still to come, and for a
  done step after its attempts behind the current step's collapsed **Possible outcomes**, so the
  results it did not take stay known. A step still to come that ran before says how it last ended
  ("Changes requested in previous attempt"). The Specification's steps other than the current one
  carry titles and their attempts only: today's reads give no goals or results for them.
- **The step the run is at** is the one card, on a soft background, with only what explains the
  situation: its name, "Attempt N" from the second attempt on, its state ("Agent working",
  "You're working on it", "Result waits for your confirmation", "Next to start"; the agent by
  its provider only), its goal, **Possible outcomes** (collapsed, so the card keeps its height;
  each result → where it leads, "Ready for review → Review"; only when the read names them, a
  Task's steps), the wait step's Task progress as the Specification's NOW reads it
  ("5 of 12 tasks done" with the same small bar and tones: done, running, started, the rest,
  ended apart, cancelled left out), from the same workspace read, never a count of its own (the
  projection's wait counts a cancelled Task as closed over every Task); without that read, the
  Tasks that keep it waiting ("7 tasks still open"), and
  "Continues when all tasks are done or cancelled.", on a second attempt why it came back (the
  hand-off's result, "Changes requested", in the attention tone for a result that returns the work) with
  **View feedback** when it left feedback, the agent's proposed result with "Confirm or reject it
  in Now." (Confirm and Reject stay in Now), **Earlier attempts N** (collapsed) and Return.
- **Return** is the only operation: "Return to Design…" for one target, "Return to an earlier
  step…" for several, opening the Return dialog (its reason is optional unless the target requires
  one). A return to the step the run is at restarts it and is named so ("Start Review again…"),
  never "Return to" where it already is. When Return cannot be sent now it stays visible,
  disabled, with why under it: the page could not be read again (stale), the agent's work is being
  committed, the agent is stopping, the agent's outcome is unknown, or a return is already
  requested.
- **Execution history ›** pushes the subject's existing history (the Specification's Activity
  history, the Task's history) over the inspector; Back returns to it. **Technical details**
  (collapsed) holds the only technical metadata, one row each with the label on the left and the
  value on the right: Identifier (the workflow id), Version and Revision, shortened to its first 8
  characters with a copy action that copies all of it. It does not repeat the steps or where their
  results lead: the stepper above shows them (Possible outcomes on the current step and on a done
  step opened, the list on a step still to come opened).
- An ended run says Completed or Abandoned above the steps. Steps that could not be read (only
  the current step is shown), attempts that could not be read and older attempts left out by the
  history read are each said in one line. A step whose attempts were all left out still shows as
  done: the history read names the steps finished in the records it leaves out.

## Full Task (`/specs/:specId/tasks/:taskId`)

Back returns to where the Task was opened from: opened from the Specification Overview, it steps
back to the Overview visit (its scroll kept, focus on its title); opened from the Tasks page, it
steps back to that page with its filter; otherwise (a deep link, a reload of one, another tab) it
leads to the unfiltered Tasks page. The Narrow Back label and the Wide trail's parent name the same
screen, and a Back never loops. The header (Narrow) or the trail's last item (Wide) names the Task
by its icon and key. The identity leads: the title, then "[Task] Task · Task Type" with the copyable key on the
same line (see [Page identity](interaction-model.md#page-identity-and-product-icons)), the
preparation notice (draft, cancelled with its reason, or on hold with its reason when Now is not
shown), the summary on one line with **Show more** when it runs past it (Show less folds it back),
and the **Task scope** row. Below the identity the page has two regions, arranged by the
[Overview's rule](specification-overview.md#one-or-two-columns) (Main and a 320 px Secondary side by
side from 1040 px of content width, down to 1024 px shrinking; one column with Secondary last below):

- **Main** — **Now** (the Now block; omitted when cancelled), then **Sessions**.
- **Secondary** — **Depends on**, **Documents**, **Context**, **Notes** and **Branch**.

Task history opens beside the page as the workspace's Secondary.

- **Task scope.** One row for the Task's existing `task.md`: the document glyph, **Task scope** in
  the link style, the edit pencil, and a disclosure chevron (down; up while open, `aria-expanded`).
  The label and the chevron expand `task.md` in place, rendered as markdown under a small
  `task.md` caption (a first heading that only repeats the Task's title is left out). A `task.md`
  that still holds only its initial content says **Initial content only** instead of the file name;
  when a gate needs it, the state names the step in the attention tone while that gate refuses what
  its run waits for now (**Initial content only · needed for Break the solution down**; the
  breakdown's drafts gate comes from the Specification's projection, a gate of the Task's own run
  from the Task's). The disclosure still shows that initial content. After the state, every such
  `task.md` (gate or not) offers **Use as scope** (Polish "Akceptuj zakres"), a text action: it
  accepts the initial content as it is (`accept-initial`; the file does not change), with no
  confirmation, and reads "Saving…",
  disabled, until the refreshed listing says so. Afterwards the row reads like any prepared scope,
  with no label of its own (the commit is the record). A reason known before the press (an agent's
  uncommitted work, the Git policy: the listing's `actions.acceptInitial`) is said under the row
  instead of the action; another change in progress (`busy`) does not withdraw it, and a refusal
  after the press is said under the row in the danger tone with Use as scope offered again. The
  pencil opens the existing document editor in the Secondary, as a Documents row does; where the
  Task's documents cannot be saved (an archived Specification) the pencil and Use as scope are
  absent and the reason shows in place. `task.md` stays the first Documents row.
- **Sessions.** The Task's Sessions (`GET /api/sessions?specId=&taskId=&order=activity`), the ten
  with the latest activity, on the [Sessions list](specification-sessions.md#rows) row. **All
  sessions** shows only when the read has more (`nextCursor`) and opens the Sessions page filtered
  to the Task; **New session** (the header's `+`, when the start is offered) creates the Session with
  this Task (`taskIds: [taskId]`). Without a Session: "No sessions for this task yet". Forbidden and
  unreadable reads are said in place (Retry for the latter); with Sessions turned off the section
  is left out.
- **Notes.** The agent notes about this Task ([Notes](specification-notes.md#task-notes)); hidden
  while it has none.
- **Repository.** The Specification's checkout, where the Task's work is uncommitted. It has **Open
  repository** only while a Git operation in the checkout is unfinished.

- **Placement.** Structured facts are edited where they are read, in these sections (no edit mode);
  documents open in the **Secondary** editor, several as tabs. On Narrow a document is a pushed page
  with Back.
- **Sections open when small.** At Wide (the workspace splits Primary and Secondary) Documents,
  Context and Depends on are ordinary sections with their icons, always expanded. Below Wide they are
  disclosures with the same spacing. A section starts **open** when it holds at most 3 rows
  (Documents) or 4 entries (Context, Depends on), or a blocker (a missing document file, a required context entry
  that does not resolve, a dependency that no longer exists); above that it starts **collapsed**
  with a one-line summary in its header ("Documents 5 · task.md, plan.md, +3", "Context 6 entries ·
  own list · 1 optional missing"). The user's toggle is kept per Task for the visit (in memory).
- **Rows and add actions.** A row click opens its object (a document as a Secondary tab, a context
  reference its target, a dependency that Task); the row `⋯` menu holds everything else. A section's
  add action is an icon-only **+** in its header with a label and tooltip ("New document", "Add
  dependency"); Context's **+** opens a menu ("Add context"). An empty section shows one labelled
  button instead.
- **Documents.** `task.md` first, then the Task's other documents, on the shared document row of
  Context and the Overview Documents (glyph, file name, a trailing state label; the role in the
  tooltip). The trailing label is the shared document state label
  ([document state](documents-tree.md#document-state-label)): the content state from the
  Task document listing (**Initial content only**, also for a generated `task.md` nobody edited yet)
  and the relation from the Task's own projection, with "this step" for the Task's active step
  (**Needed to finish this step** while `task.md` lacks a section its finish needs). A draft's
  `task.md` that the Specification's step needs keeps the short **Initial content only** here, as in
  the Specification's Documents list; the Task scope row above names that step. A file that is
  not on disk shows **File missing** and opens nothing. New document; Rename
  and Delete in the row menu, none for `task.md`. While the context is the Task's own list, New
  document says that the new document is not added to it ("Add it from Context if a step should
  read it"); with the default context it says nothing (the document joins by itself).
- **Context.** The effective list in declared order. Kinds: Task document, Specification document, Project
  document, Code path (with its current match count) and Instructions, each Required or Optional with an
  optional note. Each entry is the shared document row named by its file name (`overview.md`, not the
  document title), with its kind and note in the tooltip and a trailing label: **Required** or
  **Optional**, or the problem with its short reason, visible at every width (**Not found · required**, **Not found · optional**, **Not registered · required**,
  **Awaited · needed to start**). Trailing labels line up: while the context is
  editable every row keeps the `⋯` slot. In a narrow row (the 320 px Secondary column, a phone)
  the label sits on its own line under the name, so the name is never cut for it. The section opens with what the list is, "Context paths
  of this task, in order"; under it a short label says which list it is,
  **Default context** or **Own context list**, with an info button (the size of the row buttons)
  that opens the explanation in a popover, by click or tap: what context is, by state (before the
  first start "Inputs this task needs before it starts, in the order they are read", once started
  "Inputs this task reads, in order"), then for the default that it follows the task (`task.md`,
  its other documents and the Specification overview, all required) and that new task documents
  join it, and, when the context is editable (also after the start, until the task ends), set
  apart: "Your first change saves it as this task's own list. After that, new task documents are
  not added by themselves." For an own list: this task's own list, new task documents are not
  added by themselves, and, when it can go back, Choose “Use default context” in the + menu. The open header shows the count only ("2 entries"); the collapsed
  summary keeps the source ("6 entries · own list · 1 optional missing"). The first change of an
  editable default has no confirm; it is said where it happens, before it happens: the row `⋯`
  menu opens with a note above a separator, read before any choice ("A change here saves the context
  as this task's own list…", announced with the menu through `aria-describedby`), and every Add dialog opens with an
  info note directly under its description, before any field, so a long document list cannot
  scroll it out of view while **Add to context** stays in the footer ("Adding this saves the
  context as this task's own list…").
  Both disappear once the list is the task's own. The row menu shows Move up / Move down, and
  their separator, only when the entry can move. With an own, editable list the **+** menu ends
  with **Use default context**: a confirm says the list of N entries will be replaced by the
  default (all required), names the entries that go ("Entries you added will be removed: ux.md,
  src/auth/**, +1") and that the context then follows the task again (new task documents join it
  by themselves), then sends `context: null` with the read revision. The default it compares with is the Engine's
  (`taskAuthoring.context.defaultEntries`); the UI never derives it. Entries that need attention come
  first, then **Show all N entries in order**. Missing required entries are also named in the
  danger note above the rows ("1 required entry is missing: ux.md."); a missing optional one is an
  attention label only. An entry marked "Created earlier in
  the process" (a process artifact) is **Awaited** while missing: neutral, no warning. Marking the Task's own document as a required
  artifact is refused and explained in the dialog: what the Task produces is an exit gate, not context.
- **Depends on.** Rows with the dependency's state. **Add dependencies** (owner, 2026-11-26) names
  each Task by its title, never its id: **Available tasks · N** first; the Tasks that cannot be
  added (already a dependency, shown checked; a cycle, "Depends on this task already; adding it
  would create a cycle"; cancelled; broken) in a collapsed **Unavailable tasks · N** group, each with
  its reason. With no Task to add the available group says "No task can be added now." A list longer
  than a Select's (8) has a search that filters both groups. The confirm names the count ("Add 2
  dependencies"). After the first start, when the Engine no longer allows
  the edit, dependencies are fixed: no standing note (owner, 2026-12-11). The section's `+` stays
  in place, unavailable, and pressing it says "Dependencies are fixed once the task has started."
  (also its accessible description); the rows have no remove action.
- **One picker.** Add dependencies, New task's Depends on, and Add context's Specification and
  project documents use the same picker (the available items, then the collapsed unavailable ones
  with their reason, a search over a long list); Add context's confirm names the count too ("Add 2
  documents to context").
- **Edit details** changes Title and Summary; the Task Type is read-only with the remove-and-recreate
  hint. A revision conflict shows "Not saved: T-02 changed since you opened it" with **Copy my
  changes** and **Load the latest version**, edits kept; section edits that meet a newer revision show
  the same alert.
- **New task** (Overview header, Tasks page): Task Type (only the types the effective policy allows,
  each with its workflow and steps), Task id, Title, Summary (a short line for the task list: "Write
  the detail in Task scope."), **Task scope (optional)** and Depends on. Task scope is a markdown
  field of four lines to start with, resizable, always shown; what is typed is sent as the Task's
  first `task.md` (`document`), as typed. Left blank, nothing is sent and the Task starts from the
  initial content made from its title and summary. It creates a draft.

**Lifecycle actions** (the projection decides; this is the rule they follow):

| Preparation | Never started                           | Started, between steps   | Active attempt                          | Ended |
| ----------- | --------------------------------------- | ------------------------ | --------------------------------------- | ----- |
| draft       | **Approve**, Edit, Hold, Cancel, Remove | —                        | —                                       | —     |
| ready       | Edit, Hold, Cancel, Remove              | Edit, Hold, Cancel       | Edit, Cancel; Hold disabled with reason | none  |
| on-hold     | **Resume**, Edit, Cancel, Remove        | **Resume**, Edit, Cancel | —                                       | —     |
| cancelled   | none                                    | none                     | —                                       | none  |

## Close

**Close specification** is in the Overview header overflow and, once the workflow ended and the work is
integrated, [the next action](specification-overview.md#actions-of-finished-work) in the Now block (in the demo, which has no repository, it is unavailable with that reason). It
opens the Close dialog. Exactly one outcome is shown at a time (`closeDialogOutcome`). The dialog says
only what the person needs to act.

- **Title:** the operation as plain text, without an icon and without the Specification's name: **Close
  specification**, **Finish closing** once the Specification is archived or a Close stopped on its way,
  **Remove the worktree** when only that is left, **Keep the worktree** when it cannot be removed.
- **Status:** first under the title, an icon, what is going on, and at most one line about it (`InlineNote`
  with a title). Files or an instruction about it are behind a disclosure at its end, as at a row
  (`StatusFact`).
- **One status, one line per row:** the dialog has exactly one status icon, on the status; below it are only
  rows of one line without an icon (`Row`), and files, commands, ids, reasons and instructions are closed
  until the person opens them. The one exception is the warning that files will be deleted.
- **Rows:** a short name on the left, one action or one disclosure on the right (**Show files**, **What to
  do**, **Pull**). A row with both has the action on the right and opens at its name. When only one
  thing stops the Close it is the status itself, not a row under "Cannot close yet".
- **Announced:** the title and the line of the status are one live region that stays mounted, the check
  included, so a change that comes by itself is announced. Rows, disclosures and what they open are
  outside it.

The outcomes:

- **Checking:** a spinner with one line, "Checking whether it can close…", and after 3
  s a second line, "This can take a few seconds." The footer has only
  **Cancel**. In a project with a Git remote the dialog first fetches, as the Branch page does
  when it opens, and says "Fetching from origin…". A fetch that fails, or does not answer in 10 s, does
  not stop the check: under the status one line says why and when the last fetch was. When saved
  documents in the checkout are still queued for their automatic commit (`DOCUMENT_COMMITS_PENDING`,
  `commit-pending`), it reads **Saving document commits…** and the preview is read again by itself
  (every 1.5 s, about 30 s at most); after that it becomes a failed check with **Check again**.
- **Blocked:** "Cannot close yet", then a row per reason in a fixed order: working agents, the workflow,
  unfinished Tasks, broken Tasks, pending writes, the workflow state. A workflow that waits for Tasks is one
  row, "The workflow is waiting for 4 tasks". Behind a row are its Tasks (the title as a link, the id on its
  own secondary line as on a Task row, then the status with its mark from the one status model; at most
  five, then "and N more"; an On hold Task adds its hold reason, as its Tasks page row does). The last row
  is "Not going to finish this work?" with **Abandon instead**. The footer has only **Dismiss** (primary);
  when repository problems are listed as well (below), it also has **Check again**, as there.
- **An agent is still working** (`agent-working`, from `CLOSE_BLOCKED` or `CLOSE_CONFLICT`): "Wait until
  the session ends." with a row for each Session the refusal names (`blockers[].subjectIds`) and **Open
  session**. Without ids there is no row and no count: the person may not see those Sessions. When the agent finishes, the
  dialog checks again by itself and shows what it finds; it never starts the Close. It follows a Session
  the Overview shows as working through the Overview's own refresh (10 s). For any other one it reads
  `GET .../close/occupancy` every 4 s, only while this state is shown and the tab is visible. That read
  covers the worktree of the Specification. An agent in the folder the branch merges into is not in it:
  then **Check again** is the way on. Both buttons are neutral: nobody has to press them. An agent that stops
  the removal of the worktree or the continuation of a Close is shown the same way, with **Try again**.
- **Blocked by the repository:** one problem is the status, with a line that says what to do. With several
  the status is "Cannot close yet" and each problem is a row; the line and the files the refusal names (then
  "and N more") are behind it.
  - **Uncommitted files:** "There are uncommitted changes" and "Commit or discard them.", or the same about
    the folder the branch merges into. Behind Show files is also the checkout's folder in monospace with
    **Copy path**. The refusal names the checkout by its registered workspace (`workspaceId`), never by a
    filesystem path: the folder is read from the registered workspaces (`GET /api/workspaces`,
    `workspace.view`). Without that read there is no path to copy. The dialog never offers to discard.
  - **What the branch changes or needs:** it changes another Specification, it changes
    `.nevo/config.yaml`, it conflicts with the integration branch, it and the integration branch were
    merged into each other, or the local integration branch is behind its upstream. The texts name the
    integration branch when it is known. While the branch has conflicts, or it and the integration
    branch were merged into each other, the primary action is **Update branch**, which opens Repository,
    and **Check again** is the secondary one. For the project's integration branch that is behind
    (`can.pullIntegration`) the primary action is **Pull**, which then checks again. With other problems
    beside it, **Pull** is at the end of its row. A pull that moved nothing says why under the problem.
    Without the action the status keeps "Pull the changes before closing."
  - **An update of the branch that is not finished:** "The branch update is not finished" with **Open
    repository** (primary) and **Check again**.
  - **The Specification folder cannot be archived:** the archive already has the folder, Git ignores one
    of its files, it has a link or a special file, too many files, or one that is too large.
  - **No integration branch configured:** the branch must be set as `git.integrationTargetBranch` in
    `.nevo/config.yaml`. Under **Integration branch** the Runtime's candidates are radio rows with
    the facts that make each one a candidate ("Remote default (origin)", "<title> started from it",
    "Checked out in the main folder"), and nothing is chosen, even with one candidate. **Another
    local branch…** reveals a select of the other local branches. Once a branch is chosen the setting that
    names it is shown as two lines of YAML with **Copy setting**. No branch (`main` included) is ever
    assumed. Without any local branch the line reads "Create it in the repository first." The choice is not
    saved: the person edits the file, then checks again. Beside other problems the choice is behind the row.
  - **A Git operation that is not finished:** on this branch, for example a branch update that waits in
    conflicts, the status names it ("Merge in progress") and has **Open branch** (primary) and **Check
    again**. In the folder the branch merges into it reads "A Git operation is not finished in the folder this
    branch merges into". Both say "Finish or abort it."
  - **Integration checkout on another branch**, **Not on a branch**: what holds the Close and what to do.

  "Abandon instead" is not offered while only repository problems remain (abandoning needs a Close, which
  meets the same checks). The footer has **Dismiss** (secondary) and **Check again** (primary, last in the
  footer, on top when stacked) unless a problem above says otherwise. It reads the preview anew (Checking,
  then the new outcome).

- **Not everything is integrated** (`notIntegrated`, a project that merges through pull requests): the status
  says why, for example "PR #82 is not merged" or "7 commits are not in main", and when it can be closed. The
  one button is [the next action](specification-overview.md#actions-of-finished-work) that Now has, so the two
  never name different ones. The missing commits are behind **Show**.
- **Agent work whose commit failed:** a row with **Retry commit** (see [Close: agent work whose commit
  failed](#close-agent-work-whose-commit-failed)).
- **Held by uncommitted files SpecFlow wrote** (`DOCUMENT_COMMITS_PENDING`, `commit-uncommitted`, from
  the preview or the Close): a blocking state, never a failed check. The status is "Some files are not
  committed" with one line on how to resolve it (commit from that Specification's Documents or with Git, or
  finish its step in progress), then a row for each owner with the count of its files. Behind it are the
  files, that they must not be discarded, and **Open Specification** for another Specification. The footer
  has **Dismiss** and **Check again** (primary).
- **Check failed:** the preview refused for a reason that is not a blocker list, or could not be read: a
  danger status "Could not check whether it can close" with what to do, **Dismiss** and **Check again**.
  A failed document commit is a refusal the check made: "A document commit failed", retry or resolve it
  in Documents.
- **Ready:** "Ready to close" ("Ready to remove" when only the worktree is left) with what the Close
  does, from the preview's `merge` fact: "The branch goes to <target>.", or that the branch is already
  there, that nothing is merged, or that Git is off. Then a row for each that applies: the local integration
  branch is behind its upstream (**Pull**, when `can.pullIntegration`; closing would make it diverge, but it
  does not hold the Close, and after the pull the dialog checks again), what happens to the worktree, the
  documents that still have only their initial content (never a blocker), the cancelled Tasks or that the
  Specification was abandoned (the reason and "Recorded as not delivered." behind it), and the discarded
  agent work the Close deletes. Last are the [files not in Git](#files-of-the-worktree), when there is
  something to decide. The footer has **Cancel** and **Close specification**.
- **Ready, through a pull request:** the status is "PR #82 is merged", or "All of the work is already in main"
  when it got there another way. Its line says that the archive goes into the integration branch through a pull
  request of its own, which SpecFlow merges when CI and the rules of the repository allow it; for a host that
  SpecFlow cannot ask, that a person merges it. The rows are the same, without the one of the
  local integration branch, which SpecFlow brings up to date itself. When a pull request of the branch is still
  open, the first one is "PR #82 will be closed" with **Open PR**.
- **It goes on** (through a pull request): the title is "Closing the specification", and the content is what
  [Now shows](specification-overview.md#a-close-that-goes-on), with its button when somebody has to act. **Dismiss**
  leaves it: SpecFlow goes on. While it does, a line under the parts says so: "You can dismiss this dialog.
  The closing goes on in the background." The dialog shows the parts from the confirmation, at the first part, with Dismiss off
  until the Runtime accepts the Close; a refusal is shown as below.
- **It is closed** (through a pull request, while the dialog is open): the title is "The Specification is closed"
  and the status "The archive is in main". When the pull request of the work did not close, a row says so, with
  **Open PR**: "PR #82 stays open: it has new commits" with the warning icon, or "PR #82 is not confirmed as
  closed".
- **Closing** (into the local branch): the ready content stays, read-only; the button reads **Closing…**, or **Removing…** when it only
  removes the worktree (`aria-busy`), and Cancel is off. Neither Escape nor the close button closes the dialog while a request runs. The answer shows at
  once, without waiting for the lists to be read again. A completed Close opens the archive list.
- **Not closed** ("Not merged" for a refused merge, "The worktree was not removed" when the branch is
  already merged): the reason by its `reason` code, with **Dismiss** and **Check again**. A refusal that
  names blockers shows them as Blocked instead. A Close that stopped part way has the command
  `specs close-inspect` with its operation id, and **Copy command**, behind **What to do**. An
  unfinished Close of another Specification and a missing permission (403) have sentences of their own.
- **Interrupted Close** (`CLOSE_OPERATION_PENDING`, or a lost answer): the dialog reads `GET
.../close/pending` and shows what the Runtime recorded: closed, or [what is
  left](#closed-and-something-is-left). Only when the Runtime cannot say it either, the status is "It is not
  known whether it closed", with **Check again**. When the interrupted Close already archived the Specification, leaving the dialog opens its
  archived Overview.

### Files of the worktree

The worktree has its own row: "The worktree will be removed", with **Show files** for what is deleted, what
is copied and the folder that keeps the agents' notes. In **Remove the worktree** the files are behind the
status instead. The contract gives no size for what is deleted, so the row has none. Build output in
`.nevo/local/scratch/` comes first in the list. When there is much of it, a line names a folder of the scratch
folder and says "bin, dist, obj in 13 places"; the rest of that folder is copied.

When the worktree has files that are not in Git and that SpecFlow does not know, **Files not in Git**
asks what to do with them:

- **Keep the selected files and remove the worktree** (the default) lists them with their sizes. All are
  selected. Under the option stands the folder they are copied to. Under the list a line always counts
  them, "2 to keep · 0 to delete", and has the warning icon once a file will be deleted. A size that was
  not counted to its end reads "at least". The list scrolls in itself, so the second choice stays near.
- **Keep the worktree** leaves it on disk; SpecFlow stops managing it.

Nothing is asked when only Keep the worktree is possible (too many or too large files, another Git
repository inside, a locked worktree). The row "The worktree stays on disk" has the attention icon, and a line
under it says why and what is left to do: "Too many files. Remove it by hand." For the files, **Why** has the
limit they are over, and the folder with the most of them when they are too many. When the files changed
since the list was read (`CLOSE_FILES_NEED_DECISION`), nothing was deleted; the new list replaces the old one
with "The files changed. Check the list."

### Closed, and something is left

A Close can stop on its way, or succeed and leave its worktree on disk. The operation status and its
`mergeState` say what is left (`pendingStateOf`), in the same words in the dialog and on the Overview of
the archived Specification:

| What the Runtime says                                                            | Message                                        | Action                  |
| -------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------- |
| `archived-not-merged`, `in-progress` or `recovery-required`, with `pending`      | The branch is waiting to be merged             | **Finish closing**      |
| the same with `done`, or `cleanup-pending`                                       | Only the worktree is left to remove            | **Remove the worktree** |
| `cleanup-pending`, reason `files-in-use`                                         | Another program is using the worktree          | **Try removing again**  |
| `cleanup-pending`, and the worktree changed after the merge or cannot be removed | The worktree is still on disk, with the reason | **Keep the worktree**   |
| no `mergeState` (nothing to merge, or not known)                                 | Closing was interrupted                        | **Finish closing**      |

- Beside **Remove the worktree** and **Try removing again** a `cleanup-pending` Close also has **Keep the
  worktree** (secondary). If the files need a decision, Remove the worktree asks the same question as
  before the Close.
- After a Close through a pull request SpecFlow removes the worktree by itself, and nothing is asked meanwhile.
  The dialog, Now and the archived Specification say "Removing the worktree" with a spinner and without buttons
  for it. The dialog shows the green tick only when nothing is left to do. The row of the list says nothing
  while the removal runs.
- When that removal stops, the same places and the row of the list say why with the same message, within 10 s
  and without a reload. A removal that was cut off, as when the Runtime stopped, reads "Only the worktree is
  left to remove". A removal that the CLI runs looks the same to the Runtime.
- SpecFlow tries again after a few minutes when a program used the worktree or the removal was cut off. Once
  that worked, the open dialog and the archived Specification follow within 10 s. The list and Now are not
  read by time then, and follow when the person returns to the window.
- After `archived-not-merged` the action plans a new Worktree Close, which reads its own preview and shows
  its own blockers. With `done` that Close merges nothing. Every other action resumes the operation.
- When the merge was refused, the dialog shows what stops it. A conflict reads "Merge conflict" and "The
  Specification is archived. The branch needs an update.", and offers **Update branch**, never another
  merge.
- A resume that cannot prove the merge (`CLOSE_RECOVERY_REQUIRED` with `unfinishedMerge`) replaces the
  message, and the action is **Try again**; the title stays. The line names the branch and, except for a changed
  folder, the short commit; a line with a commit is behind **What to do**, with **Copy commit id**:
  - `laterCommits`: "The branch is merged, but main has later commits". Keep them on another branch before
    main goes back to the commit.
  - `mergeState` is `done`: "The branch is merged, but the main folder has changed". Switch it to main and
    stash its changes.
  - `mergeState` is `pending`: "The merge is not finished". Finish it in Git.
  - no `mergeState`: "The merge cannot be confirmed".
- After a Close through a pull request the local integration branch can stay behind, for example "The local copy
  of main has 2 unpushed commits". The line under it says what to do, the files are behind **Show files**, and the
  action is **Check again**. SpecFlow also looks again by itself. For unpushed commits the line reads "Move them to
  another branch.", and **Open Repository** stands first: they are
  [moved there](project-repository.md#moving-unpushed-commits-to-a-new-branch). A user without `repository.view` has
  only **Check again**.
- On the Overview an agent that stopped the action is a note under the message. The note goes when the
  Overview's own read of its Sessions shows that the agent ended.

Leaving the dialog opens the Overview of the archived Specification. Its message is between the
description and the sections, read from `GET .../close/pending`, so it is there after a reload: an
attention bar, the status icon, the text, **What to do** when there is an instruction, closed at first as
in the dialog, and the action at the right edge of the column, vertically
centred. On a narrow screen the action goes under the text. A person who may not close the Specification
does not see it. It is never red: a Specification whose merge succeeded does not look like a failed Close
([ADR 0045](../../../architecture/decisions/0045-close-ends-before-its-worktree-is-removed.md)).

At 390 px the footer buttons are full width and stacked, the primary on top and **Cancel** or
**Dismiss** last without an outline (`DialogDismiss`), and long paths and branch names wrap.

## Abandon (close without realization)

**Abandon specification** is a danger item of the header overflow, shown only when the projection
allows it. **It is final**: there is no reopen.

- The dialog says it ends the Specification without delivering it and cannot be undone, and lists the
  consequences: the Specification workflow ends as abandoned at its step, every active attempt is
  listed and ends as abandoned with its work kept, every open Task is cancelled (listed by id), and
  documents, Tasks and history stay readable. It names the agents' stashed and discarded work that
  stays, by Task and files. While that list is read, or when it cannot be read, whole or in part, one
  line says so (beside the work that could be read): a missing answer never looks like "there is
  none". With Git off for the project nothing is listed. Cancel task and the Now block do the same with the Task's own list, except that Now shows
  nothing while it is read. A reason is required.
- **Blocked** says so in an attention note under the title, then lists the blockers in the same
  grouped layout, with only **Dismiss**, when something is still running
  (pending writes, broken Tasks, another operation).
- Afterwards the Now block reads **Abandoned** with the reason and offers **Close specification**; New
  task is gone, and Close lists every cancelled Task as not delivered.

## Responsive

Wide (1440) and Compact (900): the Primary and the Secondary (history or a document) side by side.
Narrow (390): one surface; history is the header toggle; a document is a pushed page with Back.
The Now block (Specification and Task) is a card from a 40rem page content container and a flush
band across the body padding below it (`AccentBlock bleed="narrow"`); the action row wraps, main
action first.
Dialogs keep one column. Blocker and Task rows keep id → title → state order.

## Run with agent

**Status: implemented.** Storybook (production stories): **SpecFlow/Screens/Run with agent** (`Entry`,
`NewSession`, `ContinuesSession`, `ReviewStep`, `ThreeSessionChoices`, `PreferredSessionBusy`,
`UncommittedChanges`, `NoAgentChosen`,
`ProviderNotReady`, `SessionUnavailable`, `RefusedOnSubmit`), **SpecFlow/Screens/Agent attempt**
(`Running`, `Stopping`, `ReturnRequested`, `ReturnStopFailed`, `TakeOver`, `OutcomeUnknown`,
`SessionMissing`, `EndedWithoutResult`, `ProposalRefused`, `ContinueRefusedFilesChanged`,
`SessionGone`, `ConfirmationPending`, `ConfirmationReject`, `TakenOverWithHistory`,
`FinishedCommitted`, `FinishedCommitFailed`, `HoldOutcomeUnknownOnOtherSubject`,
`HoldWorkingOnOtherSubject`) and **SpecFlow/Screens/Close specification**
(`BlockedByAgentWorkWhoseCommitFailed`, `BlockedRepositoryWithAgentWork`). It follows
[ADR 0026](../../../architecture/decisions/0026-agent-step-execution.md) and
[agent step execution](../../../architecture/runtime/agent-step-execution.md).

A person can let an agent do a step instead of doing it themselves. Run with agent adds no new
surface: it lives in the Now block, its dialogs, the Close dialog and the histories. The UI renders
the Engine's projection only (the step's agent option, the attempt, the position, the project hold);
it never decides from a step id which agent runs. User copy says "the agent stopped", never "turn",
"claim" or "invocation", and the explanations of states are plain Engine data, never written by an
AI.

### Naming the agent

Every screen names an agent the same way, **"Claude Code · Opus 5.5"**: the tool (the provider:
Claude Code, Codex, ...), then the model (owner, 2026-11-26). One formatter (`agentDisplayName`)
serves the Now block (Last hand-off and the result waiting for the owner; the executor row names
the provider alone, its model is in the Session), the
Activity history and the Task history, the Run with agent dialog, and the attempt's commit message
says it the same way ("by agent Claude Code · Opus 5.5"). Each part comes from one source order:
**what the attempt or its Session actually ran first, the catalogue after it, the id last.**

- The tool: the title the attempt recorded when it started, else its Session's, else the provider
  catalogue's, else the provider's id made readable (`claude` is "Claude").
- The model: the title the attempt recorded, else its Session's, else the catalogue's title of the
  model id the attempt recorded (the attempt's own record, else its actor's, so the history and the
  Now block name one attempt alike), else that id.

Where a line is too short for the whole name (the history's one-line agent line at 375 px or beside
Overview), the provider's mark stands for the tool and the line shows the model alone, "Opus 5.5";
the name is never cut, and the whole name stays the accessible name and the tooltip. The Sessions
screens follow the same rule: a row shows the mark and the model, the Session's header the whole
name.

The model carries its effort when the Session runs with one, "Claude Code · Opus 5.5 · high"
(dogfood 4b): the Session's effort, from the Sessions read. Run with agent preselects the effort
last run on the same provider and model for this Specification or Task (Create's choice included),
except after a repeated finding, where the recommended effort is higher on purpose.

The Run with agent dialog has no Session yet: it names the catalogue's choice, and the recorded ids
when the catalogue cannot be read.

### Start step and Run with agent

- One split button: the recommended way to run the step, with the other ways in its menu. An agent's
  step leads with **Run with agent…** or **Continue with agent…**; when the agent cannot start now
  and a person may do the step, **Execute manually** leads and the agent moves to the menu. An agent
  working in the checkout is no such case: the start only waits, so the agent's action stays the main
  one and its dialog waits (below). While nobody can tell whether that agent still runs, checking its
  outcome comes first and the agent's action does not lead. A step
  the agent does not do shows **Execute manually** alone. Run with agent only starts an attempt: it
  is never offered during a person's active attempt.
- Run with agent stays enabled when the agent is unavailable (no agent chosen, not ready, a dirty
  checkout): its dialog explains the precondition before anything is sent. It is omitted only when
  the step is not an agent's step.
- An ellipsis says that a dialog opens first: **Run with agent…**, **Continue with agent…**, **Start in
  a new session…**. The button in that dialog has none and starts the agent.
- The button keeps its name when an agent or model is still to be chosen; the line beside it says so.
  A preferred earlier Session names its own agent and model, so the button stays **Continue with
  agent…** even when a new Session would still need a choice, and also while that Session cannot be
  continued only for now (a Turn runs in it): the dialog says why and waits for it. The menu names at
  most the run's latest Session and the preferred one; the dialog lists all of them.

**Action placement rule.** In every Run with agent dialog and Now block state, an action that
resolves a blocker lives inside that blocker's alert or note (**Check again**, **Retry commit**). A
dialog footer holds only Cancel and the one primary action, disabled while blocked; a Now action row
holds the main action and at most one secondary. Never three buttons in one row.

### Run with agent dialog

Title "Run with agent: <step title>", with the Task's title under it; a Specification step has no
second line. The dialog checks
the start when it opens ("Checking whether an agent can run this step…"); a check that did not
finish says so ("SpecFlow could not check the agent. The check did not finish, so nothing was
started.") with **Check again** under it, in the same note.

On a short viewport the provider set scrolls inside the existing dialog body; it must not push the
footer outside the viewport. The compact Model/Effort menus remain reachable without clipping, and
Escape closes an open menu before the dialog. This changes neither admission nor the dialog's
action order. Then, in order:

1. **What blocks the start**, only when something does: one attention note under the title with
   what, why and what to do, and **Check again** under its text. The footer stays
   **Cancel** and **Run with agent** (primary, disabled while anything blocks; "Starting…" while it
   is sent; in the secondary look while it only waits, for the checkout or the selected session, below,
   and while no agent or model is chosen). A refusal of the start that names the agent or the dirty checkout is shown as the same
   blocker (announced as an alert); any other refusal is explained in its own words and code.
   Uncommitted files read as in the Close dialog: "Some files are not committed", one line and
   **Check again**; the explanation, the paths and the checkout's folder are behind **View 3 files**,
   closed at first. On a page the same blocker has its own title (below) and shows everything.
   - **Commit or undo these changes first** (uncommitted changes): the files changed outside
     SpecFlow and are not committed; the agent starts from a committed checkout so that everything
     that changes afterwards is its own work; documents and tasks SpecFlow saved itself do not
     block it. In the dialog the one line follows who has the files (`git.waits.runWithAgent`): the
     work of another agent's unfinished step says "SpecFlow commits them when the other agent’s step
     ends.", files of another specification "Commit them in the other specification, then check
     again." The paths as the Close dialog lists them (five, then "and N more"), the checkout's
     folder with **Copy path** where the workspace is registered, "Commit or undo them, then check
     again." There is no discard action.
   - **Commit the other workflow changes first** (`owner-state-uncommitted`): SpecFlow's workflow
     files of the specification hold changes that are not committed yet and are not this step's own
     (another task's take-over or edit, a change a commit held back). Before an agent starts, SpecFlow
     commits only the workflow state of this step, and the agent must not start on top of other
     uncommitted changes. The paths as above, then "Commit these files in Branch → Commit, then
     check again." Hand to agent shows the same blocker.
   - **No agent is chosen for <step>**: which agent role does the step and that the project names
     no agent and model for it yet; the fix is the project's agent settings (there is no link). The
     Session section then shows "Agent and model not chosen", never a preselected picker. A role that
     names its agent but no model for it is not this blocker: the picker preselects that agent and
     asks "Choose a model" (as for a model the agent does not offer), and **Run with agent** waits
     for the owner's choice. Neither is a role that names no agent at all: the picker preselects
     nothing, says "The <role> settings name no agent. Choose one and its model for this start."
     and never "Preselected from …", and **Run with agent** waits for a choice. When the settings name
     agents but none can be the default, one note says why instead (**The default**, below). A blocker of the
     start (a busy checkout, the agent limit) does not change that, and while the agents cannot be
     listed a role without an agent or a model says the start cannot be prepared and never offers
     **Run with agent**. The role's settings
     are a suggestion for the owner; only automatic continuation needs them.
   - **The agent is not ready**: the Runtime's own words about which agent and why. For a new
     session the picker marks it and choosing a ready agent enables **Run with agent**; a continued
     session has no picker: it is shown with the reason, and **New session** stays a valid choice.
   - **SpecFlow is still checking the agent**: the Runtime has just started and has not finished
     its first check of the provider (`checking`). It is not a fault: "Nothing needs fixing. It
     takes a few seconds, and this page checks again by itself." The dialog and the Now's Continue
     read again by themselves until the check ends; **Check again** stays.
   - **The session to continue cannot be continued** (gone, busy with another turn, or not one
     this role may continue): SpecFlow does not start another one in its place on its own. This is no
     alert: the session's card says why (below). A start the Runtime refused for it adds the alert
     "The agent did not start", and the list is read again.
   - **The checkout is busy**: no alert but one note for the whole dialog, the same whatever is
     selected, because an agent holds its whole checkout: "An agent is working in this checkout. You
     can start once it finishes." The card of the session that agent works in does not repeat it. The
     sessions, **New session** and its agent can be chosen meanwhile, and the start becomes available
     by itself for whatever is selected then. When nobody can tell whether that agent still runs, the
     note says so and points at **Check outcome** in its session, with a link to it when the session
     is known. There is no **Check again**, because the dialog follows the state itself; it stays
     where nothing does: Switch agent…, Resume agent and the progress page of Create. A start refused
     because an agent took the checkout first says "The agent did not start" with the same sentence,
     and waits the same way. Once the checkout is free it says that the start can run
     now; when something else blocks the start by then, only that is said.
   - **The project is busy**: another change is being saved; wait, then check again.
   - **Agents do not run in the demo**: do the step yourself with **Start step** (no Check again).
   - **An agent cannot run this step now**: the step changed since it was opened, or no agent does
     it; check again to read it once more.
2. **Session** (ADR 0030). The Runtime resolves which sessions may be chosen; the dialog shows
   them and never derives them from the workflow. A `SegmentedControl` labelled "Session" chooses
   **New session** or **Existing session**; with no session that could be continued, now or later,
   there is no choice at all, only the new session. The default of the start (below) is selected when
   the dialog opens; a notice action preselects its own.

   A session that cannot be continued **only for now** (an agent works in it, nobody can tell whether
   its last turn still runs, its agent is not ready) stays a choice and stays the default. While it
   is selected the start is disabled in the secondary look, and it becomes available by itself, with
   the choice kept and the change announced: the dialog follows the events of that session (of the
   one whose agent holds the checkout, when that is what it waits for and it is known) and reads the
   check when they are connected and again when its turn ends. It also reads the check when the owner comes back to the
   window and every 10 s while the window is visible, for what sends no event (an agent that became
   ready, the commit after an attempt's turn, a lost connection). The Runtime still judges the
   session at the start.

   A session the owner chose stays selected whatever the check says later; when it is archived, gone
   or no longer offered, its card says so, the start is disabled and another choice is one click
   away. One the check stops listing is shown as it was last seen, never with the new session's agent.
   - **New session**: the shared provider cards and separate compact Model/Effort triggers
     ([Starting a Session](full-session.md#starting-a-session)), with each agent's own account limits.
     The visual component is the same as New Session and Create; the default agent is
     selected with its model and effort. While the agents load it says so; when they cannot be listed it says the attempt starts with the preselected agent.
   - **Existing session**: the sessions the step may continue, newest first, on the agent picker's
     card (`ChoiceTile`): the provider's mark, the last work in the session ("Review the solution ·
     attempt 3") and its model, effort, age and how full its context is. The context is information
     only and is left out when the provider did not report it. The provider's name is said to
     assistive technology only. The selected card has the frame, with no radio mark; the list is one
     radio group with the arrow keys. A card says why its session cannot be continued: "An agent is
     working in this session.", and on the selected one also what to do: "Wait or choose another.".
     That is the case of a session busy in another checkout, where another choice can start now; one
     that holds this checkout is the note's (above). One that can never be continued (archived, gone) is
     greyed out and cannot be selected.
     The three newest and the selected one show first, then **Show N more** (the Runtime lists at most
     20, and the dialog says how many older ones it left out). The list scrolls inside the dialog
     with the footer in reach. **Open the selected session** is under the list.

     A new session names its mode on the selected agent's card ("Work mode: Auto"), for the agent and
     model chosen there; a session to continue keeps its own.

3. **The default** (ADR 0030 decision 9). The Runtime proposes one default: an existing session, or a new
   one with an agent, model and effort. The usual start has no text above the choice. What a choice is
   worth is said at the choice itself:
   - The recommended agent or session has the text line "Recommended" ("Rekomendacja") on its card,
     with a reason only when the card does not show it: "Another provider than the author of the
     changes." or "New session, because the same finding came back.". A default whose inputs are not all known is selected
     without a mark and without a message.
   - The agent that made the changes under review says "Author of the changes.".
   - An agent whose limit is used up says **Limit 100%** with an attention dot in place of the green
     **Available**, and a session's card has it in its line. It is never the recommended one and stays
     selectable.
   - An agent that its provider stopped on a limit with a known reset cannot start until then, also not
     by hand: its card is disabled with **Start blocked by limit** and "Limit resets at 6:04 PM.". A session of
     that provider is disabled the same way. Under the cards the limit can be checked at the provider
     ([check of a limit](full-session.md)). The check is read again by itself when the reset has
     passed. One that was already chosen stays chosen, and the start waits.
   - An agent that is not ready (not signed in, not installed) stays disabled with its own status.
   - An agent picked by hand starts with the model and effort the role names for it, when its provider
     offers them, else with the provider's first model; what the card shows is what runs.
   - Create preselects the first of the role's agents that can start, in the role's order, with the
     model and effort the role names for it; another agent only when none of them can. An agent picked
     by hand stays.
   - The start waits until the dialog has loaded the agents and shows which one will start. When they
     cannot be listed, it names the agent that will start, and the role's settings only when it comes from them.

   One note above the choice says only what the cards cannot:

   | When                                                     | Note                                                                                                                                       |
   | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
   | The selected agent or session has used its limit         | "This agent has used its limit. Starting may add cost or fail.", with the reset time when no limit bar shows it                            |
   | Only the author's provider can run                       | "Only the author's provider is available now. You can still choose it."; nothing is selected                                               |
   | The same, but an agent outside the role can be chosen    | "Of the preferred agents, only the author's provider is available now. You can choose it or another agent."; nothing is selected           |
   | The same, but a preferred agent only used its limit      | "Of the preferred agents, only the author's provider is within its limit. You can choose it or another agent."; nothing is selected        |
   | None of the role's agents can start, another one can     | "None of the preferred agents can start now. You can choose another one."; nothing is selected                                             |
   | Every agent has used its limit                           | "All agents have used their limits. You can still choose one, but it may add cost or fail. Earliest reset: 04:49 PM."; nothing is selected |
   | The same for the role's agents only                      | "All preferred agents have used their limits. You can choose another agent."; nothing is selected                                          |
   | Every agent that is ready was stopped by its limit       | "No agent can start now. Earliest reset: 04:49 PM."; nothing can be selected                                                               |
   | No agent is ready                                        | The alert "No agent can start now" with **Check again**                                                                                    |
   | A new session is the default instead of one with context | "The context of the earlier session is not carried over."                                                                                  |
   | The default changed while the dialog was open            | "The recommendation changed: earlier ‹default›, now ‹default›."                                                                            |

   The dialog opened from a page follows this default too; only a session the owner picks in the button's
   menu is a choice of theirs. The check is read again when the window gets the focus and when an agent's limit is used up or
   renewed. While the owner has changed nothing, the dialog follows the new default and says that it
   changed, also for the agent after only "New session" was chosen; a choice the owner made is never replaced. A start of the untouched default is refused
   when the default changed meanwhile: the alert "The agent did not start" names the earlier and the
   new default, the new one is selected, and nothing starts until the owner starts it. A start of the
   owner's own choice is not refused for that reason.

   The Task list row names an existing session, an agent still to choose or what blocks the start. It
   says nothing about a new session alone, and it does not name the agent: the list knows neither
   readiness nor limits, so the start may propose another one.

When the start goes through, the dialog closes and the agent's Session opens, as a new entry in the
browser history, so Back returns to the Specification or Task, whose Now block shows the agent's
attempt. A start whose answer was lost and that turned out to have started an attempt already
(nothing new is sent) opens nothing: the Now block shows that attempt with its Session. A start
answered after the owner left the screen, switched to another Task or Specification, or closed this
dialog while it was being sent opens nothing either (the attempt still starts; the Now block shows
it with its Session). The dialog disappearing because the start moved the step on is not such an
opt-out: the Session still opens.

### While the agent works

The Now block reads the attempt again every few seconds while the agent works, is stopping, may still
run, a return waits, its result is being applied, or Continue waits only for SpecFlow's first check
of the provider after a restart.

- **Working**: the agent-work row reads "Agent working" (blue, the spinner), "Claude Code ·
  6 min", with **Open session** (the primary) and **Stop agent** in the row's ⋯. Goal, "Done when"
  and the hand-off stay as for a person's attempt; the viewer has no Finish step and there is no
  other action. The header's ⋯ menu stays when it holds an operation.
  While the agent waits for you (a question or a permission), the row reads "Waiting for your
  answer" (yellow, "asked … ago") with the way to answer in the Session as its primary and Stop
  agent in its ⋯.
- **Asks to change its Task**: the same row, its line says so ("Claude Code · asks to change its Task ·
  2 min ago"; a permission reads "asks for permission"), with **Open session**, also once
  the agent's Turn ended: then nothing says that it stopped, there is no Resume agent, and no Stop
  agent. The answer continues it.
- **Stopping**: the row reads "Stopping the agent" (neutral, the spinner) with Open session, and an
  info note with a spinning icon: the step stays locked until SpecFlow sees the agent's process has
  ended; then you can continue or return. It never says stopped before that proof. The ⋯ menu is
  gone and Return in the Workflow inspector waits, saying why.
- **Return requested**: Return in the Workflow inspector during an agent attempt is a request. The Runtime stops the
  agent and the step goes back only once its process is proven ended. Until then the row reads
  "Stopping the agent" with **Returning…** (disabled) and an
  info note: the step goes back to <target step> only once the agent's process has ended, so nothing
  it still writes is lost or mixed into the next attempt. The ⋯ menu is gone and the inspector's
  Return says a return is already requested. If stopping failed, an
  attention note says the agent may still be working and the return waits, with **Stop again** in
  the row. Once the agent has stopped, the row reads "Stopped, needs your decision" and the
  note says the return applies when you next act on this step (choose Return… in Workflow).
  A refused return shows "The return to <target> was not applied: <reason> (<code>). The attempt
  stays as it is."
- **Outcome unknown** (the agent's process may still run): the row reads "Agent status
  unknown" with an (i) (attention tone, "started … ago"), **Check outcome** and Open session, and one
  line: "Check whether the agent has finished." No box and no second message (owner, 2026-12-25). The
  (i), a popover opened by mouse, keyboard or tap, says what SpecFlow waits for and what to do if
  checking does not help: end the agent's process on the computer running SpecFlow, then check again.
  Until the outcome is known no agent can start and nothing can be
  saved or committed in this checkout (this specification's steps, documents and tasks, those of other
  specifications in the same checkout, and changes to the project's workflow definitions;
  specifications in their own worktrees go on). **Check outcome** asks the machine running SpecFlow
  again. While nothing proves the outcome, the line on the page and on the Specification's row becomes
  "The agent may still be working. Check again in a moment." and is announced; a refused check or an
  answer that did not arrive says so in place of the line. Repository then says "Commit waits for the
  agent" with an (i), as [while it works](specification-overview.md#what-the-branch-block-says). Distinct from Stopping: nobody asked it to stop, and it
  blocks its whole checkout, not one step. The ⋯ menu is gone and the inspector's Return waits
  until the outcome is known. An agent SpecFlow stopped itself
  (it refused the agent's output) is shown here only when its process tree cannot be proven ended;
  once it is proven ended the attempt is **Stopped without a result**, with the reason in its
  Session. Without the agent's Session there is no Check outcome, and the line says why.
- **No record of the attempt** (`unrecorded`: started in another clone, or its record was removed, and
  nothing here says that its agent works): the same row with the line "Take the step over if no agent
  works on it in another clone.", an (i) with the rest, and **Take over…** as its command. Its dialog
  adds that an agent still running in another clone is not stopped and that its changes may
  conflict. Such an attempt holds nothing in this checkout.

### Other subjects while an agent holds the checkout

Every other subject in the same checkout shows one note above its own content in its Now block:

- **Outcome unknown**: one line, "First check whether the agent has finished: <subject>", the
  subject as a link to its page (a Session's own Turn: a link to the Session), with the same (i).
  The block offers none of its own actions. The Overview leaves the
  alert out while a Needs you row shows that Task: the row says it and offers Check outcome and the
  Session.
- **The agent works** (running normally): an info note, shown only where the block has an action
  the hold would refuse ("Another agent is working in this checkout. Until it stops, starting,
  finishing or returning a step here is refused; this page updates by itself when it stops. Agents
  in other specifications' worktrees do not block this page. It works on <subject>. Session:
  <title>").

### After the agent stops

While a Git operation is unfinished, [its line](#while-a-git-operation-is-unfinished) takes the place of
Resume agent, Retry start and Switch agent…; **Open session** stays in the `⋯`. A Switch agent dialog that is open waits as a whole
for the operation: every choice for the work would be refused. The Run with agent dialog waits the same way.
Both become ready by themselves when the operation ends.

- **The agent ended its Turn without a result** (`turn.end` is `no-result`, no proposal and no
  return, and Continue is not refused): nothing went wrong, the step goes on. It is the row of an
  agent that waits: "Waiting for your answer", `tool · time` with only when the Turn ended (the
  agent may not have asked), and one line, "The step is not finished yet. Read the agent's last
  message and reply." ("Czeka na Twoją odpowiedź", "Krok jeszcze trwa. Przeczytaj ostatnią wiadomość
  agenta i odpisz."). SpecFlow never reads the message to guess whether it holds a question: every
  such end is treated alike, in every step. The button is **Answer in the session**; the ⋯ holds
  **Resume without an answer** (at once, without the note dialog: a note would be the answer),
  **Switch agent…** and **Take over…**. The kept-work line below stays. Without a way to open the
  Session, or while resuming is refused, the block reads as for any other stop. When the agent has not
  got what the owner already wrote or answered (`ownerMessageWaits`), nobody waits for an answer: the
  row reads "Agent stopped", **Resume agent** leads, and the note says only "Resume the agent to pass on
  your message."
- **Stopped for another reason, without a proposal**: the row reads "Stopped, needs your decision" (yellow,
  "stopped … ago"); an attention note that leads with why the agent stopped, from the attempt's
  `turn.end` (the Session's structured record of the Turn, never its error text), in one short
  sentence that names the attempt's provider when it is known: "Stopped by you.", "Claude reached
  its usage limit." ("Codex reached its rate limit.", "… its spending limit.", "… a limit."; without
  a known provider "Usage limit reached."), "Claude required signing in again.", "Codex reported
  an error.", "Stopped when SpecFlow shut down.", "The agent's process stopped unexpectedly.",
  "Interrupted." (an interruption SpecFlow cannot attribute), or "The turn failed."
  (Polish: "Zatrzymano na Twoje żądanie.", "Osiągnięto limit użycia Claude.",
  "Osiągnięto limit częstotliwości żądań Codex.", "Przerwano."); with no cause recorded, "The
  agent stopped without proposing a result." After a limit, "Limit resets at 2:20 PM." ("…
  tomorrow at 10:00 AM.", "… on Wednesday at 10:00 AM."; "Limit odnowi się o 14:20.", "… jutro o
  10:00.", "… w środę o 10:00.") only when the provider reported the reset for that stop and it is
  still ahead. The note says what stopped the
  agent then; the row's one button follows what can run now (owner, 2026-12-15 round 4): Resume
  agent, unless Continue's own check (shown before the action) refuses it, or the provider limit
  that stopped it still reads 100% in the agent picker's limits reading; then
  Switch agent… leads ([Switch agent…](#switch-agent)). While a limit refuses it, the note has the
  picker's check of that limit in place of Check again; once the owner allowed starts, Resume agent
  leads. Then what Continue
  and Take over do; a quiet line "Kept so far: <documents as links> and N changed files. **See the
  attempt**", where a Task's documents are named with the Task's title ("Kept so far: Sign-in
  screen: task.md, screens.md; Audit log: task.md", since every Task has its own `task.md`; the
  titles come from the Specification's Tasks and the drafts the attempt produced, bare names only
  when a title is not known). The row's one button is **Resume agent**; its ⋯ holds **Switch
  agent…**, **Take over…** and, after a separator, Open session; Return stays
  in the Workflow inspector.
  **Continue** opens a small dialog "Continue <step>" whose description also names the session's
  work mode ("The agent works in the Auto mode.") when the provider lists it, with an optional
  **Note for the agent** (at most 4000 characters) and Cancel / **Continue** (**Continue with the note** once a note is
  written); Continue has the initial focus, so without a note it is one more press. The note goes
  into the attempt's own Turn after SpecFlow's continuation message, with the attempt's scope and
  permissions (never a separate chat Turn), and is recorded on that Turn in the attempt journal.
  The dialog closes when the Continue is answered. A Continue that went through opens the agent's
  Session as Run with agent does (Back returns to the Now block); a refusal is shown in the Now
  block as before and opens nothing. Closing the dialog while the Continue is sent, leaving the
  screen or switching to another subject opens nothing (the Continue itself still goes through).
  The Activity history lists each note under its attempt ("Your note for the agent: …").
  An answer to an artifact names the artifact by its title there, without the link; so do the messages
  the agent never got, under its result.
- **Did not start** (its Session could not be created): the row reads "Stopped, needs your
  decision"; an
  attention note says it has done nothing yet. The main action reads **Retry start** instead of
  Continue; a Retry start that went through opens the Session as Continue does, unless the owner left
  the screen or switched to another subject meanwhile.
- **Result refused when it was applied**: the row reads "Stopped, needs your decision"; a
  danger note
  (alert) "The agent proposed <result>, and SpecFlow did not accept it:" with one bullet per reason
  in plain words (a changed file the agent did not list; a file without a document type, "Give it a
  type or delete it"; a file SpecFlow wrote that was edited outside it; a Git repository inside the
  checkout; a condition not met; Tasks still open; otherwise the code), then what Continue and Take
  over do. Same actions.
- **Being applied**: the row reads "Agent working" with Open session, as the Specification's row
  says it; an info note with a spinning icon ("The agent proposed <result>. SpecFlow is applying
  it."); Resume agent is not offered meanwhile.
- **Continue refused, files changed since the agent stopped**: shown before the click: an attention
  note "The agent cannot continue: N files changed since it stopped." with the paths and "SpecFlow
  never counts someone else's edits as the agent's work. Undo these changes, or commit them
  yourself (they become your commit, not the agent's), then continue. Or take over and finish the
  step yourself." Resuming is refused, so **Switch agent…** is the row's one button; **Check
  again** and **Take over…** are in its ⋯ (Resume agent is not offered while the refusal stands).
  While the Runtime is still checking the provider, the refusal passes by itself: Resume agent
  stays the button, disabled, with Check again inside the note. There is no "keep as the agent's"
  action.
- **Continue refused, its session is gone**: "The agent cannot continue: its session no longer
  exists." SpecFlow does not start another in its place: take over, or return from Workflow. The
  Session title is struck through. Any other reason Continue is refused shows the same blocker
  alert as the dialog.
- **Kept work**: nothing is undone or discarded. The kept-work line links the Task's documents (the
  Specification's own documents are named, not linked) and counts the other changed files; **See the
  attempt** opens the Task or Specification history and does not scroll to the attempt.

### Continue from the agent's Session

The agent's Session is where the owner works with it, so a stopped attempt is continued there too
(#316), without going back to the Specification or Task. Above the Session's Composer, one compact
notice reads the subject's workflow projection (the Task's when the Session was made for a Task's
step, else the Specification's) and offers what the Now block offers, with the same command and
eligibility (`continuableAttemptOf`, shared with the Now block). It is a place for the action, not a
repeat of the conversation: no stop time and no "the agent stopped" sentence, which the transcript
already shows; only its state line names the cause in a few words. It is the step notice's card
(see "The step notice uses the record's rows" below): one row, the hand-off record's row 1, with its
mark, "<step> · <state>", quiet lines under it and ⋯; optional details folded away under the row;
then the notice's own actions, secondary first and the primary last, at most two. The ⋯ holds the
commands that do not lead (with their icon and, on a second line, why one waits), then, after a
separator, **Open the Specification** and **Open the Task** (only the first for a Specification's
attempt), which lead to the Now block, where the reasons, the kept work and Take over are. The
marks: `stopped` (pause, attention tone, the Now row's mark for a stopped agent) while the attempt
can be resumed; `blocking` when it did not start, its result was not accepted or the agent cannot
resume; `waiting` while a suspension the agent proposed waits for the owner's decision. The state
is a sentence when it names a stop cause, so it wraps rather than being cut.

**The agent asks to change its Task.** The card of a pending permission ("Response required") stands
in the place of this notice, in every work mode, whether or not a Turn runs: the agent's reason, the
difference of the Task's text, **Allow** and **Deny**. The difference scrolls; the buttons stay in
view. Allow appears once the difference is read; when it cannot be read, **Retry** is under the reason
and Deny still works. Without the right to answer the card says which permission that needs. A refused
or lost answer is one sentence above the buttons, and the Session is read again. The header says
"Response required". When the agent stopped before it heard the answer, the notice is back with
"Resume the agent to pass on your message." When the step ended before an answer, the attempt's record
says so and links the note left in its place. A change replaced by a newer one is not shown.

- **The agent waits for an answer** (it ended its Turn without a result, as in
  [After the agent stops](#after-the-agent-stops)): not the card but a light note on the same
  surface, the one that says another agent works in the checkout (`InlineNote`, info): "The step is
  not finished yet. The agent is waiting for your answer." ("Krok jeszcze trwa. Agent czeka na Twoją
  odpowiedź."; without `manage`, "… waiting for an answer."). It has no button: the answer in the
  Composer is the action. The Composer's empty field reads "Reply to the agent…" and its button is
  the ordinary **Send**; the message continues the same attempt. The note's ⋯ holds **Resume without
  an answer**, **Switch agent…** and the routes. While the answer is sent or a command runs, a second
  line says so and Resume without an answer waits. When the agent has not got a message of the owner
  or the answer to a change of its Task (`ownerMessageWaits`), the card below stays, since **Resume
  agent** passes it on.
- **The answer is refused** (files changed since the agent stopped, or another reason the agent cannot
  continue): the notice becomes the card of a refused Resume, with the same reason, details, Check
  again and Switch agent…, and the line "Your message was not sent." The Composer keeps the text and
  shows no alert of its own. After **Check again** the same answer can be sent.
- **The agent can be resumed** (the projection's active attempt works in this Session, no Turn runs
  in it, any other end): "Implementation · Attempt 2 · Interrupted" (or "· Result not accepted", or "· Did not
  start"), where the attempt's `turn.end` names why it stopped in a few words instead of
  "Interrupted" ("Attempt 2 · Claude reached its usage limit.", "· Stopped by you.", "· Codex
  reported an error."), followed by "Limit resets at <time>." while a reported reset is
  ahead (the conversation's outcome event says the cause in full); "You can also resume with a
  message." while a Composer message would continue the attempt; these lines are under row 1.
  **Resume agent** (or **Retry start**) is the one button. Resume agent continues the attempt the owner was shown (`expected` step and
  attempt) without a message; the Composer's send in that state is labelled **Resume with a
  message** and continues the same attempt with it. A Continue that went through stays in this
  Session; one whose answer names another Session opens that Session, unless the owner left
  meanwhile.
- **One continue at a time.** While Resume agent is being sent the Composer cannot send (the
  Session feed holds it until the answer); while the Composer's own send is in flight, kept for a
  retry, or its outcome is unknown, Resume agent is disabled.
- **The agent cannot resume** (Continue refused, before or after the click): "Implementation · The
  agent cannot resume", one line under it ("2 files changed since it stopped.", "Its session no
  longer exists.", or the Now block's one-line reason), **Blocker details** under that line, and
  **Check again** and **Switch agent…** as the actions. Blocker details folds only what the line above does not say: the changed files and how to resolve
  them ("…then resume the agent"; no repeated headline, no second icon). The details scroll inside
  a capped height (30% of the viewport), so a long file list never pushes the Composer off a short
  screen (a phone with its keyboard open, landscape). No Resume agent while a refusal is shown.
  Check again says "Checking…" (busy, disabled) while it reads the projection again, then drops a
  refusal a Continue answered with, as the Now block does: what still refuses is said again by the
  new read, or by the next Continue, which verifies it anew. Collapsed it stays a few lines on a
  phone, however many files changed.
- **Switch agent… in the notice** follows the Now row's rule ([Switch agent…](#switch-agent)): one
  primary and a ⋯. Resume agent leads, with Switch agent… in the ⋯; while the limit that stopped
  the attempt still reads 100%, Switch agent… leads and Resume agent stays in the ⋯ with the reason
  on the item's second line ("Usage limit · 14:20"), disabled only when the Runtime refuses it. While the agent cannot resume,
  Check again stays a visible button (left of it, none when the Session no longer exists), and
  Switch agent… is the primary. While a limit holds the agent, the check of that limit stands under the
  actions in place of Check again. The dialog opens over the Session.
- **A suspension the agent proposed** waits for the owner (#328): "Implementation · Suspension
  proposed" in the `waiting` mark, the proposed result as the workflow names it under it,
  **What Confirm and Reject do** folded under that, and the proposed Confirm (**Confirm and suspend**,
  or its stash or discard form) and **Reject** as the actions, the Now block's own.
- **The Composer while the agent cannot resume.** A message would try to resume the same attempt,
  so the Composer sends no new message then: typing stays possible (the draft is kept), Send is
  disabled, and the empty field reads "Resume is blocked — see above." instead of its usual
  placeholder, pointing at the notice that says why. A request kept from an earlier send (its answer
  was lost) is still retried: it was sent before, and its retry runs it at most once. Once the
  refusal is gone (Check again, or a new read), the Composer resumes with a message again.
- **The step goes on in another Session** (the active attempt of the same step works elsewhere):
  nothing to do here, so a flat entry in the conversation (below), not a notice above the Composer:
  the attempt's record, "This attempt goes on in another session." and **Open session** (a link,
  to the Session the attempt's own history record names). A message sent in this Session then starts an ordinary conversation Turn (with no open
  attempt here, the Runtime does not route it to the step), and the Composer's placeholder says so. It is not polled: the
  projection is read again when the owner comes back to the tab (below), so it gives way once the
  step ends or comes back here.
- **View-only** (the Session's `manage` capability is off): the row and its ⋯ with the two routes,
  and no actions row; no Resume agent, Check again, Switch agent… or "resume with a message" line. The Session's own
  view-only line explains why.
- **Nothing** while the agent works or waits for the owner (the Session's own question or
  permission prompt answers it), while it is stopping, while its outcome is unknown (the Session's
  unknown-outcome alert), while its result is being applied or a Return waits for it, while a Turn
  runs in the Session, and for a standalone or archived Session or an archived Specification (whose
  workflow is not read). The notice reads the projection again when a Turn starts or ends in the
  Session, and polls as the Now block does only for this Session's attempt while no Turn runs. A
  provider stop cause (for example a quota) is the Turn outcome's own message in the conversation;
  the notice does not repeat it.

**What comes next.** Once this Session's attempt is over, the notice says how it ended and what
comes next, from the projection alone (no model call, no sequence written into the UI); nothing
starts without the owner's click. One component picks the state, so the Session never shows two
notices for its latest attempt.

**Where the notice shows.** Above the Composer only while the owner has something to do there: the
agent can be resumed (or cannot, with Check again), its result waits for confirmation, its work is
being saved or was not saved, or the next step can be started from this Session (the owner manages
it and a start is available, or a commit holds the start). Everything else, which no click here
changes, is a flat entry in the conversation at the end of the Turn that finished the attempt (the
step goes on in another Session, the next step is the owner's own or the viewer cannot start it, or
the workflow moved on in any way): the attempt's hand-off record (below), never what the workflow is
doing now. The entry has the notice's lines without its surface and shadow; the conversation goes on
under it, and the Composer's space is the conversation's again. The Runtime names, for each agent
attempt that worked in the Session, the Turn that finished it (`stepAttempts`, from the attempt's
own journal: its last Turn once it ended; no new record). Only the Session read names them, not
its live changes: the Session reads them again when the workflow projection the notice reads shows
that the subject's execution changed (an attempt of the subject started, in this Session or another,
ended, was taken over, rejected or confirmed, or the next step started), so an attempt's end shows once the workflow wrote it, never
on the Turn's end alone, and text, tool or rename changes read nothing. The conversation window,
the scroll position and the Composer stay as they are. The entry needs that Turn's end
in the loaded conversation (the Turn's outcome, the last thing a settled Turn writes): when the
Turn is older history, or the loaded window stops inside it, the entry appears once its end is
read; it never shows mid-Turn, and nothing pages history to show it.
Once the owner continues the Session for another step (or the step again), the earlier attempt's
entry stays at the end of its Turn and only the latest attempt has the notice that acts (owner
decision 2026-12-09).

**The hand-off record.** Every entry in the conversation, for the Session's latest attempt and its
earlier ones alike, is one record of an event that happened (owner decision 2026-12-09, round 3),
rendered by one component. Every part comes from the subject's workflow history only, never from
the projection or the next attempt this Session ran, so it reads the same however far the workflow
moved since (the next step running, the workflow completed, later rework):

| Part                                                      | From                                                                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------- |
| What finished, with what result ("Implementation · Done") | the finished attempt's record                                          |
| The commit                                                | the attempt's `work.commit`                                            |
| Where the work went ("Handed off to Review")              | the transition it performed (`transitionTarget`)                       |
| Who took it and where it goes on                          | the actor of the target step's attempt right after it, once it started |
| "Task workflow completed"                                 | only an attempt whose transition ended the workflow                    |
| "Returned to Implementation"                              | the owner's Return, its own record                                     |

The history's attempt items carry `transitionTarget` (`{kind: 'step', step, stepTitle}` or
`{kind: 'terminal', outcome}`), resolved by the engine from the run's pinned definition the history
already loads, and only for a transition that was performed: a result still waiting for
confirmation, or rejected, hands nothing off. The recipient is the subject's next history record
(by sequence) when it is an attempt of the target step; nothing is stored for it.

The record shows nothing until the history answered: it never says less first and more later. It
has up to three rows on the shared navigation row geometry (icon, text with an optional secondary
line, trailing chevron or ⋯), separated by hairlines. A row with nothing to say is left out with
its divider; row 1 is always there.

1. **What happened:** a mark, the title "<step> · <result>" (the result as the definition names
   it; when both do not fit on one line, "· <result>" moves to a second line, and each is cut only
   when it alone is wider than the row, the full title in its tooltip), a secondary line saying
   where the work went only when row 3 does not name it, and ⋯ ("More actions") with **Open the
   Specification** and, for a Task's attempt, **Open the Task**, each landing on that subject's Now.
   A viewer gets the same menu. The marks are the Last hand-off's (`done` circle-check success,
   `blocking` circle-alert attention, `waiting` clock info, `answered` clock neutral) plus `ended` (a quiet circle-minus: the
   attempt ended without a result) and `continues` (circle-arrow-right, info: the attempt did not
   end). A result that returns the work is `blocking`, as everywhere a result appears.
2. **The commit**, only for a commit that is `committed` with a `sha`: the Commit icon, the short
   sha in mono and **View changes ›**, which opens the commit in the
   [Changes viewer](changes-viewer.md) (a root tab beside the conversation, the same tab again on a
   second press; pushed over the conversation without a split). The whole row is the action. A
   secondary line only for these variants: "Committed by you" (the owner's commit), "Work in
   progress, not verified" in the attention tone (a suspended or interrupted attempt that committed
   its work), "Only SpecFlow records" (a suspended or interrupted attempt that committed only
   SpecFlow's records). A commit pending, failed, without a sha or none has no row in the record:
   the Composer notice says what is saved, in this row's place. Where the viewer is not offered (the demo) the row only names the
   commit.
3. **What's next**, only when there is someone or somewhere to name: an icon for its kind (Session,
   person, return, Specification), the label, its executor as the secondary line (never a role),
   and a chevron only when the row opens something.

| History facts                                                       | Row 1: mark · title · secondary                                                                                                            | Row 3                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Handed off, the next step's agent ran in another Session            | done · "Implementation · Done"                                                                                                             | "Handed off to Review", the agent ("Claude · Opus 5.5"), opens that Session |
| Handed off, the next step ran in this Session                       | done · "Implementation · Done"                                                                                                             | "Handed off to Review", "In this session", opens nothing                    |
| Handed off, the next step not started                               | done · … · "Handed off to Review"                                                                                                          | none (the Composer notice offers the start when one is possible)            |
| Handed back to the owner (their own attempt of the next step)       | done · … · "Handed back to you: Review"                                                                                                    | none                                                                        |
| Handed off to another person                                        | done · …                                                                                                                                   | "Handed off to Review", their name, opens nothing                           |
| Handed off, then returned by the owner before the next step started | blocking · … · "Handed off to Review"                                                                                                      | "Returned to Implementation", opens nothing                                 |
| Returned by the owner during the attempt                            | blocking · "Implementation · Attempt 2 ended" · "Returned to Implementation"                                                               | none                                                                        |
| Result waiting for the owner's confirmation                         | waiting · "Implementation · Proposed: Done" · "Not confirmed yet"                                                                          | none (Confirm and Reject are the Composer notice's and Now's)               |
| Result rejected                                                     | blocking · "Implementation · Result rejected" · "Proposed: Done"                                                                           | none                                                                        |
| Completed or abandoned the workflow                                 | done (`ended` when abandoned) · … · "Task workflow completed" (or Specification, or abandoned)                                             | "Specification", opens it; ⋯ keeps only Open the Task                       |
| The attempt goes on in another Session                              | continues · "Implementation · attempt 2"                                                                                                   | "Goes on in another session", its agent, opens that Session; no commit row  |
| Ended without a result                                              | ended · "Implementation · Attempt 2 ended" · "Suspended before a result", "Interrupted before a result" or "Ended without a result"        | none                                                                        |
| History unreadable, attempt not in it, or archived Specification    | ended · "Implementation · Attempt 2 ended" · "History could not be read", "This attempt is not in the history" or "Specification archived" | none; no commit row                                                         |

When a long history leaves the attempt out, the line reads "This attempt is older than the history
shown".

The step is named once: in row 3 with "Handed off to" (muted) when the row names who took the work,
else in row 1's secondary line. The record never offers a start or a decision: those are the
Composer notice's (its states follow).

**The step notice uses the record's rows** (owner request 2026-12-17: every variant looks alike,
with few actions). The notice above the Composer is the same family: on the Composer's notice
surface, the record's row component, marks, icons, typography and ⋯, and nothing that repeats
another row:

1. **What happened**, as the record's row 1: the mark, "<step> · <result>" (or "<step> · The agent
   finished" in the `waiting` mark while its result is not the workflow's yet) and ⋯ with **Open the
   Specification** and **Open the Task**. No secondary line: row 3 says what comes next. A viewer
   gets the same ⋯.
2. **The commit**, as the record's row 2 (the attempt's `work.commit` from the subject's history:
   the short sha, **View changes ›**). Until it has a sha, the row in its place says "Saving the
   result" with the compact busy mark, or "The result was not saved" in the attention tone.
3. **What comes next**, on the record's row 3: "Next: Review" ("Next:" muted, the workflow step
   icon) with who does it, or why a start is held, as its secondary line; or "Result to confirm:
   Done" (the review icon) with where Confirm leads and what else it does. The row opens the next
   step's or the result's preview (its chevron); its accessible name is "Review – preview the next
   step" or "Done – preview the result".

Under the rows, only the notice's own actions, at their own width at the end edge where the
workspace splits, at equal widths in one row where it does not (a phone): the next step's starts
(at most two), **Confirm** and **Reject**, or, where the Retry commit is (the subject's Now
block), **Open the Task** (**Open the Specification** for a Specification's attempt) as the one
button, its route then left out of the ⋯. No links under the rows.

In Polish the UI
calls a workflow attempt "próba" everywhere (the brief's header "Review · próba 3" included). Four states are worded apart, and "done" or "completed" is never said before the
workflow took the result:

- **The agent finished, its work is being saved**: row 1 "Implementation · The agent finished",
  row 2 "Saving the result": no action. [While a Git operation is unfinished](#while-a-git-operation-is-unfinished)
  nothing is saved: row 2 is the Now block's "The commit of <step> waits for the Git operation to end.", without a
  spinner, and the operation's line takes the place of the actions. The same holds for another Task's commit under
  "Next:" and in the step's preview. If saving failed: row 2 "The result was not saved" and
  **Open the Task** (Retry commit is in its Now block).
- **The agent finished, its result waits for the owner's confirmation**: row 1 "Implementation ·
  The agent finished", row 2 the commit, row 3 "Result to confirm: Done" with the
  Now block's sentence about what Confirm applies ("After confirming, you will move on to Review."; the result's
  preview has the details). **Confirm** (primary) and **Reject** are the Now block's own actions with the same rules, Reject dialog, stale
  protection (Confirm names the step, the attempt and the digest of what it applies as shown) and
  disabled state while the attempt commit runs or failed. While the commit runs row 2 says "Saving
  the result", row 3 has no line and no decision is offered; once it failed, row 2 "The result was
  not saved" and **Open the Task** (Retry commit is in its Now block). Row 3 opens the result's
  preview (below), where the owner reads what Confirm applies before deciding; a viewer gets the
  rows and the ⋯. The Now block keeps Confirm and Reject too: the Session adds a path, it does not
  move it. Once the owner answered and the answer is [saved](#saved-answers), row 3 is "Confirmation saved: Done"
  (or "Rejection saved: Done") with what it waits for and **Withdraw**; an answer that could not be applied is
  "Decide again: Done" with the reason above the usual lines. The result's preview says the same under the step's
  name, with Withdraw in place of "Your decision" and the two buttons.
- **The step is done and the workflow moved on**: row 1 "Implementation · Done" (the step and the
  result as the workflow definition names them; a result that returns the work has the `blocking` mark), row 2 the
  commit, row 3 "Next: Review" (it opens the step's preview, below) and who does it: the role
  ("Reviewer"), "Reviewer or manually" when the owner may do the step too, "You do this step." Role,
  step and result names come from the project's configuration and are not translated. At most two
  starts (ADR 0030), the workflow's preferred one primary and last: **Run in a new session** when
  only a new session can start; otherwise **New session** and **Continue here** (this session) or
  **Earlier** (another session of the run; the tooltip says "Run the step in the earlier session",
  and the accessible name is the visible label). Every button that starts or resumes an agent's
  work (these four, in the notice and the preview, **Resume agent** in the notice and the Now block,
  the Now block's **Run with agent** and **Hand to agent**, and the start and continue dialogs'
  submit) leads with the start mark, a circled play (`circle-play`): the agent starts or resumes the
  work. The owner's own **Start <step>** has no icon, so it reads apart from Run with agent beside
  it; what only opens something (Open the Task, Open session), Confirm and Reject have no icon
  either. The start dialog's Session choice keeps its own labels. The preferred
  session stays primary while it cannot be continued only for now: the dialog says why and waits
  for it; the other starts offered are ones available now. When it can never be continued, **New
  session** is primary; when no new session may start either, the notice continues the session that
  can be continued. "A new session may start" is the definitions' answer, not the preselected
  agent's readiness: a down agent is the dialog's to explain, where another agent can be picked.
  Each opens the start dialog with its own choice selected; a third choice is only in the dialog.
  Two actions share one row (secondary left, primary right) and stack only when their labels do not
  fit (320 px, long names). Confirm and Reject keep their own order (Confirm first). It opens the same start dialog as
  the Now block whenever the step's executors include an agent: an agent that cannot start yet (none
  chosen for the role, a dirty checkout…) is explained by the dialog before anything is sent, and
  where the owner may choose one the dialog lets them. A step only the owner does gets no button:
  its preview leads to the step. A start held by an agent's commit in the Specification says why as
  row 3's line: "Waiting for another agent's work to be saved" while it runs (no action; it comes
  back by itself), "Another agent's work was not saved – retry it from its step" with **Open the
  Task** when it failed; "Waiting for your decision on an agent's suspension" (no action). Once the
  next step started, ran or the workflow ended, nothing here acts: the attempt's hand-off record
  (above) says where its work went.

**Long names.** Long configured names stay bounded: the step and its result each keep to their own
line, cut with an ellipsis (both in full on hover, and in the preview's **Previous step**, where
nothing hovers), the next step's name wraps beside "Next:" in full, and the who line keeps to two
lines. A name without spaces
(an identifier) breaks anywhere and never widens the notice.

**The next step's preview.** The step's name in the notice opens the step in the existing secondary
tabs, the way "Show what the agent received" opens the brief: a "Next step" tab beside the Session
from the split width (one per Session and step: opening it again shows the same tab), a screen over
the Session below it (Back returns to the conversation where the owner was reading, with the
draft). It reads, without repeating itself: the step's name, who does it ("Reviewer or
manually"), **Purpose** in full, **How it runs** (the preferred way, "By default…", since the
owner may still choose another session: what the agent sees and receives: a new Session does not see this conversation and gets the step's brief, with the step's
purpose, the Task, the previous step's hand-off with its result and files, and the Task's context;
for a Specification's step, the purpose, the hand-off and the Specification's documents; a reused
Session keeps its conversation; "You can also do it yourself from the step." when the owner
may), **Previous step** ("Implementation – result: Done", in full), **Open the Task** (or **Open
the Specification**, no chevron), and the notice's starts with its own dialog, availability and
following of the start (the started Session opens). The preview keeps the step it was opened for:
once the workflow moved on, it says "Review is no longer the workflow's next step." with where the
workflow is now, and offers no start. While a commit holds starts, it says so instead of the starts;
a viewer gets none. It reads nothing of its own: the Session's notice under it reads the
same projection again, and the preview shows it from the shared cache.

**A message continues the conversation.** Once the step's attempt is over, the Composer keeps its
simple message placeholder. A message is a conversation with this Session's agent. The notice itself
does not repeat workflow mechanics.

**The notice stays current without a global poll** (owner decision 2026-12-09). It reads only the
subject's projection (the Now block's read), and only:

- when the owner comes back: the tab becomes visible again, or its window takes the focus back
  (a second window beside this one), however fresh the last read. A start another tab or window
  already used turns into "Next: Review is in progress". Both arriving together read once; a hidden
  tab or a window losing focus reads nothing;
- when a Turn starts or ends in the Session, and after any command of the tab;
- by polling only what finishes by itself, as the Now block polls (every 4 seconds): this attempt's
  own commit, the commit of its result waiting for confirmation, the owner's saved answer to it, and a
  commit a next step's start waits for. No poll runs while the tab is hidden, and nothing else is polled.

| State                                                                                  | Read again                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The result is being saved, or the owner's answer to it waits to be applied             | every 4 s, and when the owner comes back                     |
| This Session's agent stopped                                                           | when the owner comes back, on a Turn or a command of the tab |
| A result waits for Confirm, or the next step waits to be started                       | when the owner comes back, on a Turn or a command of the tab |
| The step goes on in another Session, the workflow moved past this Session, or it ended | when the owner comes back, never on a timer                  |
| The tab is hidden                                                                      | nothing                                                      |

What runs in another Session (the step goes on there, or the next step runs there) is history here:
it is read again only on the owner's return. A read that shows the same execution never reads the
Session again.

**A start belongs to where it is offered, not to the outcome shown.** The dialog keeps the
step it was opened for; if the projection changes while it is open or its start is sent, the dialog
stays on that step (the Runtime refuses a start that is no longer valid, with its reason) and the
answer of a start that went through still opens the new Session. Closing the dialog or leaving the
Session (or the preview) withdraws that.

**An older Session never offers a step that is not its own next.** The notice briefs the next step
only when the projection proves the current position came from this Session's attempt: its result
waits for confirmation, its commit waits, or the latest hand-off is its finish and no later attempt
of that step started since. "This Session's attempt" is the one whose agent record names this
Session (so a Session reused by a later attempt or step still counts), else the attempt the Session
was made for. The attempt commit hold covers the whole Specification and Tasks share workflows, so
a hold counts only when it names this Session's subject (the Specification, and the Task for a
Task's Session) and this Session's attempt (the hand-off from it names this Session, else the
Session was made for it): another Task's commit never shows "Saving" or "not saved" here. After a
Return or a rejected result (the hand-off is then a return), once a later attempt of the step
started, or when the record names another Session, the notice is one quiet line with Open the Task
and no other action. It says where the workflow is: "A later attempt of Implementation is in
progress (attempt 3).", "Implementation was returned and runs again.", "Implementation runs again in
a new attempt.", or "The workflow moved on — next: Review.". When the projection cannot prove it,
the line is the stale one too: it never guesses.

**The result's preview.** The result's name in the notice opens it in the existing secondary tabs,
as the next step's preview opens (a "Result" tab beside the Session from the split width, one per
Session and attempt; a screen over the Session below it). It holds what the owner reads before
deciding, with the Now block's own parts: the step's name and "The agent finished", the agent's
result (Last hand-off: the result, the agent, the time, the work commit, and **View feedback**,
which opens the [Feedback view](#feedback) of that attempt), the files the result hands over (as
the history's changed files: a Task's registered documents open over the preview to read, a picture
as a picture, and Back returns to the result; other files and a Specification's are names only, as in
its Now block), **Your decision**: what Confirm applies (the
Now block's sentence, then the Tasks it is about as they are now, each leading to its page: "Tasks to
approve", each with its documents, which open over the preview to read, and "The agent's decisions on tasks", the latter with the status and the reason) and where
Reject leads ("If you reject, Implementation goes back to the start with your feedback.", adding "The
agent's draft tasks and documents stay." when Confirm would approve drafts), the owner's messages the agent never got, and **Open the
Task**. The decision stays in the notice (and the Now block). Once the
result no longer waits, the preview says so ("This result no longer waits for your
confirmation.") with only Open the Task. It reads nothing of its own.

**Open the Task (or Open the Specification, never a chevron) lands on the Now
block** (its heading, by the page's section
anchor): the route scrolls it into view and moves focus to it once it rendered, waiting a few
seconds for the page's data. Navigating on (or leaving) before then drops the wait, so focus never
jumps afterwards. A view-only Session gets them only in the notice's ⋯: Open the Specification and, for a
Task's Session, Open the Task.

### The attempt commit

When an agent attempt finishes, SpecFlow commits its work as one commit on the specification's
branch, also when the result then waits for confirmation: confirmation decides only the transition,
never whether the work is committed. Changes of others are never in it. The Now block of the step
that follows reports it, read from the workflow history (nothing is said while the commit is still
being made; the block reads it again until it settles):

- **Committed**: an info note with the commit icon, "The agent finished <step>. Committed `<short
id>` on `<branch>`: N documents and N files." Without an id (every path already equalled HEAD) it
  says "Its work is committed on `<branch>`". There is no "Show commit" action. Now moves on and the
  hand-off is the agent's (result, feedback, "<provider> · <model>").
- **Commit failed**: the step is finished, so Now moves on. An attention note (alert) says what
  failed ("Committing the work of <step> failed."), the cause on its own line (Git's own message
  when there is one, "Git said: could not open 'src/a.ts': Filename too long"; else "the branch is
  protected", "Git cannot do this in the checkout now", "the checkout is on another branch", "the agent’s files
  or their version in the repository changed" or "Git could not complete it"), and what
  waits with the way on ("The workflow waits for this commit. Fix the cause, then Retry commit."). When the
  files or their version changed a retry refuses them again, so the way on is the owner's own commit instead
  ("Review and commit the files · Open branch"); it ends the wait. Retry commit stays for files that are all in
  HEAD already or are again as the agent left them.
  "N files wait for the commit" opens the details: the branch, the code, the rest of Git's message
  and the files (five, then "and N more"). **Retry commit** is inside the note (a dedicated owner
  action; the same button in Close and in the history). A refused retry shows its reason under the
  note. [While a Git operation is unfinished](#while-a-git-operation-is-unfinished) its line stands in place of
  **Retry commit** here, in Close, in the history and in Documents. Retry stash and Retry discard stay: they
  keep the files in a snapshot, which such an operation does not refuse. The next step's line says "Step blocked · Waits for the commit of <step>", never that its
  agent is unavailable.
- **Commit waits for a Git operation**: "The commit of <step> waits for the Git operation to end."
  ("Commit pracy z kroku <step> czeka na koniec operacji Git.") with
  [the line of the operation](#while-a-git-operation-is-unfinished) under it. SpecFlow makes the commit by itself
  within about a minute after it.
- **Commit still being made**: an info note "SpecFlow is committing the work of <step>…"
  ("SpecFlow robi commit pracy z kroku <step>…"); when it stays pending for 75 seconds it adds
  "The commit has not finished. If it does not finish by itself, Retry commit makes it now." and
  **Retry commit**. The time counts from the end of a Git operation, after which SpecFlow needs up to a minute.
- This is **one notice for the whole workflow block** of every subject of the specification while
  the commit waits (the projection's `attemptCommit`): on another subject it names the step with its
  task ("Implementation of task t-04"), and its Retry commit retries that attempt. Start, Finish
  step, Return (menu) and Run with agent are disabled meanwhile, and the task actions and New task
  are not offered. A change refused for it after all ("The agent’s work in this specification is not
  committed yet, so nothing in its workflow can change. Retry its commit (shown above), then try
  again.") and a finish whose own commit waits for it ("The change is saved, but its commit waits
  for the agent’s work in this specification to be committed first…") use their own words, never
  the generic failure.

### The attempt's changes

A committed attempt (a commit that is `committed` with a `sha`) offers **View changes ›**, which
opens its commit in the [Changes viewer](changes-viewer.md). Only the project Runtime offers it (the
demo has no checkout), and nothing offers it without a sha.

- **Task Now:** Last completed (each result whose attempt committed, read from the Task's history),
  the Last hand-off's commit line and the commit line of the agent's result waiting for
  confirmation.
- **Specification Now:** the Last hand-off's commit line, the commit line of the agent's result
  waiting for confirmation, and Last completed for the Specification's own results and its Tasks'.
  The commit comes with the workspace's recent results, so no history is read for it; a Task's
  result opens the viewer with the Task's title in its identity ("Task: ‹title›"). A result whose
  commit could not be read offers no View changes.
- From Now the viewer replaces the Secondary, as the [Feedback view](#feedback) does; Back or Close
  returns to Now.
- **Task history and Activity history:** the attempt's "Committed · 05f9d80" row has **View changes
  ›** at the end of the line, as the hand-off record's commit row. The viewer is pushed onto the history's stack, opened wide;
  Back returns to the history. In the same attempt's "N changed files" row, each file that is not
  a registered document opens the viewer at that file (its name is the link); a document still
  opens the document. The attempt's change rows stay open or closed for the visit, so Back returns
  focus to the file or document that opened the screen, or to "N changed files" when it is no
  longer listed.
- **Session:** the hand-off record's commit row (above, [Continue from the agent's
  Session](#continue-from-the-agents-session)), Session Context's Changes section
  ([Full Session](full-session.md#context)) and the Result preview's commit line open the commit's
  root tab beside the conversation. The notice above the Composer (a result to confirm, a next step
  to start) has the record's commit row, **View changes** ("Pokaż zmiany") included, while the
  hand-off record is not shown yet.

### Pending owner confirmation

The attempt is finished and committed before the owner decides. The agent's Session offers the same
Confirm and Reject in its notice, with a preview of the result
([Continue from the agent's Session](#continue-from-the-agents-session)); this block keeps them.

- The agent-work row reads "Ready for your confirmation" (yellow, "Claude Code", no time: one line on a phone)
  with **Confirm** (main) and **Reject**, in this order in every place that offers them (one component
  places both), the Session in its ⋯; under the step's purpose
  the agent's result in the Last hand-off component, labelled "The agent's result" (its result,
  the agent and the time on their own lines, what its commit holds, in the info tone, with **View
  changes ›** at the end of that line, and View feedback, which opens the [Feedback view](#feedback) of that attempt), the handed-over files list (`ResultArtifactsList`, expandable when more than three) with a **Review full result ›** link to the standalone Review result panel (its decision stays at the bottom edge while the result scrolls, on a phone too), then an info note with what Confirm applies, as one sentence ("You will approve 5 tasks and move on
  to <next>.", **See Tasks**; "After confirming, you will move on to <next>." when that is all; "record the agent's decisions on N tasks" when it proposes decisions on
  Tasks; "complete the workflow" or "end the workflow as abandoned" when it ends the run). When the owner wrote to the agent and it finished before getting some of
  it (`notDelivered`, ADR 0026 D23), an attention note lists those messages ("Not delivered to the
  agent before it finished:") with **Send back to the agent with Reject**, which opens Reject with
  them as its feedback.
- **Confirm** applies the transition and its effects as the owner, an ordinary owner write. While the
  attempt commit is pending or has failed, **Confirm and Reject are both disabled** (a Reject would
  write the run into the agent's uncommitted work) and one note explains why for both in plain
  words: confirming or rejecting waits until the agent's work is committed; when the commit failed
  the note holds the failure with **Retry commit** (the same wording and button as above) and says
  "Confirm and Reject wait for this commit.", also when the way on is the owner's own commit. Both
  become available once the commit is made. The same note shows the commit when it is made
  ("Committed <short id> on <branch>: N documents and N files") and, while it runs, "SpecFlow is
  committing the work of <step>…" (the block reads again until it settles); when it stays pending for
  75 seconds (an interruption left it so), the note adds "The commit has not finished…" with **Retry
  commit**, the same button as after a failure. A Confirm refused because the commit is not made yet
  reads the block again instead of showing an error; any other refused Confirm shows its reason.
- **Reject** opens "Reject the agent's result": the step goes back to ready to start with the owner's
  feedback as its hand-off; the proposal is not applied; the drafts and documents it wrote stay. The
  description is one line, "<step> goes back to the start with your feedback.", and says that the drafts
  and documents stay when it wrote drafts. The attempt's work is already committed, so Reject
  leaves no uncommitted agent work. A required field **What should change (required)**. **Cancel** and
  **Reject** (disabled until the field has text). While it is sent the button says "Rejecting…", the text
  cannot be changed, and the dialog cannot be closed or sent again. When it fails, the dialog shows why, with the text
  ready to edit; the dialog of a suspension does the same.
- <a id="saved-answers"></a>**While another agent works in the checkout** both are taken as usual, without a
  warning before the click, and saved; they are applied after that agent
  ([ADR 0049](../../../architecture/decisions/0049-saved-answer-to-an-agents-result.md)). The row then reads
  **Confirmation saved** or **Rejection saved** with the Waiting clock in the neutral tone (the eye asks the owner
  to look, so it is not used here), with one line in place of its facts and one button, **Withdraw** (secondary).
  What Confirm applies is not shown, and the result is not under "Needs you". The agent's result keeps its clock, in
  the neutral tone too: it does not wait for the owner now.
  - The line says what happens to the answer: "It will be applied automatically when the other agent finishes.",
    "… when the Git operation ends." with **Open branch**, "… after the other agent's commit.", or "… in a
    moment.". When Git took no commit at the last try, it is "It will be applied when Git can commit. Check
    .git/index.lock." and the (i), named
    "Why", says that another Git program may hold the repository, or left the file.
  - **Your comment**: what a saved Reject says, under the row (three lines, the rest behind "Show more") and whole
    in the result's panel, which the Session's row opens.
  - The note about the commit of another attempt shows once that commit failed, or has not finished for 75 seconds,
    so **Retry commit** stays reachable while the answer waits for it.
  - **Withdraw** ("Withdrawing…" until the block has been read again) returns Confirm and Reject. What a withdrawn
    Reject said is in the Reject dialog again, wherever it is opened during the visit; a reload of the page forgets
    it. When the answer was applied a moment before, a toast says so: "Too late to withdraw. The result is already
    confirmed." (or "rejected"). During an unfinished Git operation nothing is withdrawn and the toast says what to
    do: "Not withdrawn. Finish or abort the Git operation first." When the state of the step cannot be read, a note at
    the result says "Not withdrawn. SpecFlow cannot read the state of this step.", and its **Details** hold the
    Engine's message, which names what does not read. Withdraw stays while the outcome of the other agent is unknown. The focus of the
    button goes to the block's heading, the Session's row or the panel's heading.
  - When an answer is saved elsewhere (another device) while the Reject dialog is open, the dialog keeps its text,
    says "An answer to this result is already saved. Withdraw it to send this one; your text is kept.", and Reject
    waits. Closed, it opens again only by Reject, with that text. The dialog closes when the saved answer is the
    Reject it sent, also when the response was lost, unless the text was changed since. A refusal of an earlier
    Confirm or Reject is not shown once the answer it speaks about is withdrawn or comes back.
  - An answer that could not be applied comes back: **Decide again** in the attention tone with the reason, Confirm
    and Reject (with the feedback of the Reject already written). When what Confirm applies changed (the drafts it
    approves, their content, or the decisions on Tasks), the reason is "What you confirmed has changed."; SpecFlow
    does not say what changed, because it keeps only a digest. Otherwise it is "The confirmation could not be applied" (or "The
    rejection") with the cause behind the (i) ("Why"), and **Open branch** when Git takes no commit or a commit
    of documents has to be finished. Beside the reason, **See the current content ›** opens the result's panel (in
    place of "Review full result ›" under the result). There **Your decision** then comes first, with the Tasks as
    they are now: a draft's documents open there to read, and Back returns to the decision. When what Confirm approves changed, the
    drafts' documents read before are dropped before Confirm carries the new digest, so no place shows their earlier
    text as the current one; a document open in the editor stays open, with the unsaved text. "Decide again" has the attention tone also in the Session's row and in the
    panel; every other state there stays muted.
  - The findings list says what the result changes "once your confirmation is applied" while a Confirm is saved, and
    nothing of it while a Reject is.
  - The block, the Session's notice and the result's panel read again every 4 seconds while an answer is saved.

### Suspension waiting for the owner

An agent that suspends a Task's step (an escalating result such as "The Specification needs a
change") with unfinished work does not end its attempt: the suspension waits for the owner
([ADR 0035](../../../architecture/decisions/0035-held-suspension-of-an-agent-attempt.md)). Without
unfinished work it takes effect at once, as any finish.

- The agent-work row reads "Ready for your confirmation" with **Confirm and suspend** (main) and
  **Reject**, the Session in its ⋯. Under it an attention note: "The agent proposes to suspend this
  step: <result>." and what both do ("Confirm commits its unfinished work (N files) as work in
  progress and suspends the step. Reject sends your reason to the agent and the same attempt
  continues. Nothing else starts in this checkout until you decide."), the agent's reason, then a
  quiet line with the first files of the work and **See the attempt**.
- **Confirm and suspend** commits the work as work in progress and puts the Task on hold. A Confirm
  refused because files changed since the agent stopped names them; nothing is committed.
- **Reject** opens "Reject the suspension" ("Nothing is committed: the agent continues this attempt
  with your reason."), a required reason field, **Cancel**, **Reject** and **Reject and continue**
  (main; Enter sends it). Reject and continue starts the same attempt's next Turn once the Reject
  went through; when that start is refused, the block shows why and the attempt can be continued
  later.
- From the CLI, `workflow actions` shows the held suspension and `workflow confirm` and
  `workflow reject` decide it. The CLI cannot stop a running agent Turn (`workflow stop`); that is a
  known limitation, followed up in #377.
- The agent's Session shows the same decision in its notice: the step, the proposal, **Confirm and
  suspend** and **Reject**, with "What Confirm and Reject do" as its details. The Composer waits.
- Elsewhere in the checkout a start waits with "Waiting for your decision on an agent's suspension";
  the Run with agent blocker names it, and a document of the held work cannot be edited (its note
  says to confirm or reject the suspension in that step).
- The attempt history lists "Suspension proposed", "Suspension confirmed – work in progress
  committed" or "Suspension rejected – the attempt continues", and the commit row of a suspended
  attempt reads "Committed as work in progress (unfinished, not verified)".
- The Specifications list row of the Specification shows it as **Needs you**, the same item as a
  result waiting for confirmation ("Review result · <Task>") (#378). Attempt items lead the row,
  so a held suspension leads over an earlier Task's result waiting for confirmation; the Overview
  orders both by Task.

### Feedback

One view presents a hand-off's feedback whole, wherever it is reached from (owner review, PR 169):
Now's Last hand-off (a Specification's and a Task's), the agent's result waiting for the owner, and
every Activity history and Task history entry that has feedback, each through **View feedback ›**.
It is a Secondary screen (`feedbackStack`): opened from Now it replaces the Secondary (on a phone,
the Overview), and Back or Close returns to Now; opened from a history entry it is pushed onto the
history, and Back returns to the history. It is not a route.

- The header: "Feedback", with **Copy** (an icon action, its words as tooltip, "Copied" for a
  moment) that copies the original Markdown.
- The step's title, how it ended (the history's mark and outcome line: "Breakdown approved",
  "Changes requested", "Result rejected", "Returned to <step>"), "Attempt N · <when>" (an owner's
  attempt adds "you"), the agent with its mark and **Open session**, and the owner's decision line
  ("Confirmed by you · <when>").
- Under a divider, the full original Markdown in the shared renderer (as messages and
  documentation). A rejected result shows the agent's feedback, then the owner's, each under its own
  label ("Result", "Why the result was rejected").
- A return between attempts names no attempt and no agent: its step, "Returned to <step>" and when.
  A return hand-off is found in the history by its time (a return record, a Reject, or an attempt
  that returned).
- A feedback the history no longer holds (cut off as older) says so instead of showing anything
  stale.

### Review findings

The findings of one run ([workflow-findings](../../../architecture/workflow/workflow-findings.md)), a
Task's or the Specification's own, on one Secondary screen (`findingsStack`), as the Feedback view. On Wide it takes half of the workspace, on
the Overview and on the Task page (`useSecondarySplit`); its width cannot be dragged.
It opens from Now's **View findings ›** and from the Needs you row about findings that repeat.

- **Introduction**: whose turn it is and what the owner has to do, only where the action projection
  states it for certain (`findingsTurnOf`): an agent works, waits for an answer or stopped without a
  result; a person or the reader works on the step; a result waits for confirmation; the next step
  can be started or is blocked; Tasks run; the workflow ended; every finding is closed. In any other
  state it gives the reason why a decision has to wait (`decisionHoldOf`, the same text as the row's
  menu: a failed or waiting commit, Stash or Discard is named as what it is), or what the list is. It names the step by its title, never by its id.
- **What repeats, in the introduction.** While findings repeat, the introduction never says that the
  owner has nothing to do (`repeatsOf`). After whose turn it is it adds "Some findings keep coming
  back" and what is possible now: accept the risk or reject them from their menu, or let the work
  continue; or, while an agent works, that they can decide once it stops. That is a state of the
  whole screen, so no finding repeats it. When the work was sent back as often as its workflow allows
  and nobody works on it, the introduction is that sentence alone (`returnedTooOften`), as on the
  Overview: "This task was sent back 3 times. 2 findings are still unresolved despite reported fixes."
- **The way there.** The sentence says only what is going on. While something is expected of the
  owner, a text action under it leads there (`introWayOf`, `useFindingsWay`): "Go to the step" and
  "See why" (Now of the Task or Specification), "Go to the commit" (its Retry; a Stash or Discard is led to by "Go to the step"), or "Open the agent's
  session". A target on the same screen is scrolled to and focused; findings that cover the screen
  close first. Without a known target only the sentence stays. No action means nothing to do.
- **Your answers to findings** (`FindingAnswerActions`, `answersModel`). In the reader's own started step,
  every open finding of another step has **Mark as fixed** and **Dispute** under its row. Mark as fixed
  saves at once and asks for nothing; Dispute opens a dialog with a required reason. An answered finding
  has one **Change answer** menu instead: add or edit the note, edit the reason, give the other answer,
  or Remove your answer (only an answer of this attempt; an earlier one stays in the history and is
  answered again). When an agent disputed the reader's fix, both direct actions are offered again.
  Before the step is started the introduction says to start it first and there are no actions; in an
  agent's step there are none either. An answer closes nothing: the finding stays open for the review.
- **What still needs an answer** (`AnswerSummaryBar`), in the same step only: "Need an answer 3 · 2
  blocking" and "Saved answers 4", with the filter **Need an answer** / **All**. A finding needs one
  while it waits for an answer or the latest check kept it open. It is a reading of the findings for this
  step, not a state of its own. The screen opens on Need an answer, or on All when nothing needs one or
  the finding it was opened for is answered. Once its answer is saved, a finding leaves Need an answer
  and the focus goes to the next one; All still has it, with Change answer. A finding whose answer is
  being saved, or was not saved, stays.
- **An answer that is not saved** says why at the finding, or in the dialog with the typed text kept: it
  changed elsewhere in the meantime (the newer answer is shown, saving again replaces it), the step ended
  (the text can be copied), the finding was closed, or SpecFlow did not respond (saving again is safe).
  After a lost response the next read tells what is stored: when it is that answer, the message goes and
  the dialog closes.
- **Groups**, with the shared group header: "Blocking", "Non-blocking", "New, not confirmed yet" and
  "Closed". The blocking and the unconfirmed ones are open; without a blocking one, the first group
  that has any is. An empty group is not shown. Once the workflow ended, the open ones are one
  group, "Open": nothing can be solved any more.
- **A row** is compact: the problem in at most two lines, what repeats with it, its state with
  the newest answer or check in at most two lines, then the id, the title of the step that raised it (only that step verifies it) and the file with
  its line or anchor ("refresh.ts:48"). That is one line with Details at its end; a long name is cut
  before its line number. The whole path is in the details and for assistive technology. A place that
  is not a path stays as written. The states are "Not fixed yet"
  (the latest check kept it open), "Disputed by the agent" (or by you, or the person who answered), "To
  be verified" (a fix is reported, with who reported it and when) and "Waiting for an answer"; "Verified" is only said of a closed one.
  Both texts show their first paragraph as plain inline text (`briefTextOf`): no code block, table or image, and a link as its text. A text with nothing but a code block or a table shows its words on one line.
  When the latest check answered a dispute, "Disputed by the agent" stays under "Not fixed yet: …" (`answeredDisputeOf`),
  so a disagreement is visible without the details. The Finish dialog shows the same rows.
  Once the workflow ended, every open finding says "Left open when the workflow ended" and nothing else; the last word is then in the details, as for a closed one.
- **Details** opens in place: the whole problem, what repeats, the state with the last answer or check in
  full, the earlier answers with their author and time, then, apart and muted, the attempts that raised, answered and checked it and the whole place.
  Text is Markdown.
- **What repeats** (the projection's `signals`) is said on each finding it names, however the screen
  was opened: "Still open after 3 reported fixes", "src/session.ts got blocking findings in 3 rounds"
  or "No progress in the last 2 rounds". Opened from the Needs you row, the screen opens the
  group and the details of the one finding the row's sentence names and focuses it, scrolling only as
  far as needed; for a sentence about a place, that is the first open finding there, or a closed one
  when none is open.
- **A result that waits for confirmation** changes nothing yet: a finding it raises is in "New, not
  confirmed yet", and a finding it changes stays in its group with "If you confirm the result, it is
  closed as verified" (or what else the result says about it). A held suspension shows what its
  Confirm changes (`heldSuspension.findings`) in the same way, here and in Now's row, also when the
  run has no other finding.
- **The row's menu**: Accept the risk and Reject as unfounded, each in a dialog with a required
  reason. While the Engine would refuse the decision (an agent works in the checkout, its outcome is
  unknown, its work is not committed) both are unavailable, the menu says why and offers the way
  there as an item. An ended workflow offers no menu. A refusal stays in the dialog with the typed
  reason. Cancel and Escape return the focus to the menu's button, a decision moves it to the
  introduction. When the commit of the decision failed or held files back, a note under the
  introduction says so (`CommitResultNote`, as for notes).
- **Closed findings** are read when the screen opens (`GET .../workflow/findings`); the projection
  only counts them. Each says Verified, Unfounded or Risk accepted; its details give the reason,
  when it was closed and by which attempt or "Closed by the owner", then everything that was said about
  it before, newest first: every answer and every reason a review kept it open. The details of an open
  finding hold the same history. A failed read leaves the open findings in
  place and offers Retry in the group.
- **History**: every answer names its author and time itself. The titles of the steps come from the
  workflow history, read again when the polled projection shows a newer attempt, a newer or changed
  answer, or a closed finding.
- A run that cannot be read (a changed workflow, a broken Task) says that its findings cannot be
  shown, never that there are none, and leads to the reason in Now.

### Switch agent…

Switch agent… (ADR 0036) ends the stopped attempt as `interrupted`, commits its work as work in
progress and starts the step's next attempt with another agent in a new Session, which continues
it. It is one dialog, opened in place from the Task's Now row, a stopped row on the
Specification's NOW and the Session's workflow notice (no navigation through the Task).

- **Which button leads** (owner, 2026-12-15 round 4): exactly one per stopped attempt, following
  what can run now, never only why it stopped. The one exception is an agent that ended its Turn without
  a result and can be resumed: the answer leads there ([After the agent stops](#after-the-agent-stops)).
  Otherwise Resume agent leads; **Switch agent…** leads while
  resuming is blocked: the Runtime starts no agent of the attempt's provider because the
  provider stopped a Turn on its limit (ADR 0030 decision 9), whatever stopped this attempt, or
  Continue was refused for another reason. Only the Runtime's answer disables Resume agent; the
  Specification's NOW rows read it from the provider catalogue. A limit that stopped the attempt and
  still reads 100% (a fresh, non-model window of that provider in the agent picker's limits reading)
  refuses nothing: Switch agent… leads while it can run, and Resume agent stays available in the ⋯
  with the limit on its second line. Once the limit resets, Resume agent leads again. After
  a **refused resume** (the provider refused to resume the conversation at the last Turn, ADR
  0036: "Antigravity refused to resume the conversation." / "Antigravity odmówił wznowienia
  rozmowy."), Switch agent… leads on the Task's Now, the Specification's NOW row and the
  Session's notice (owner, #218 PR 2 option a). Resume agent stays available in the ⋯, its muted
  second line "Provider refused to resume" / "Dostawca odmówił wznowienia": the provider may
  honour a later resume, and the refusal never says the conversation is gone. A refusal prefers
  Switch agent… only while it can run: when the interrupt cannot run (its work's commit failed,
  the facts are unreadable…), Resume agent leads on the Task's Now and the Session's notice. The
  Specification's NOW row cannot know that before it reads the Task: its Switch agent… then opens
  the Task's Now, where Resume agent leads and the note says why Switch agent… waits. The dialog
  keeps the same agent preselectable: the provider itself can run, only its conversation was not
  resumed. When
  neither can run, neither is a button: the note says why, and what removes the blocker (Retry
  commit, Check outcome) is the action.
- **The row's ⋯** is the Session header's shared menu (`Menu` of the design system): an icon per
  item matching the button's icon (Resume agent's play, Switch agent…'s two arrows, Check again's
  refresh, Take over…'s person, Open session's Session), the attempt's decisions first, then a
  separator and Open session; no heading; only destructive items are red. A disabled item stays in
  view with its reason on a short second line, quieter than the label (regular weight, muted, as a
  row's meta line): Resume agent "Usage limit · 14:20" (the limit kind, "Rate limit" for a rate
  limit, and when it resets: the reset recorded at the stop while it is still ahead, else the live
  reading's, so the screen never shows two reset times), "Unavailable now" for a person who may not
  see the provider's limits, Switch agent… "Waits: retry the failed
  commit first." and the other interrupt reasons.
- **The dialog** "Switch agent · ‹step› · Attempt 2 → Attempt 3", its description the stopped
  agent and why it stopped, in the shared stop-cause sentence ("Claude Code · Claude reached its
  usage limit."). It reads the interrupt's check when it opens ("Reading attempt 2's work…"), then,
  in this order: what happens to the work ("Commit 5 files" and "Unfinished, not verified. ‹agent›
  stays the author.", with the files and the notes attempt 2 resolved behind **View 5 files · 2
  resolved notes**, at most 50 files named; without work "Attempt 2 left no changed files." and
  nothing about a commit), without an icon when the dialog shows a status; the agent for the next attempt, the agent
  start picker of Run with agent, in a new Session only (Session reuse is not offered to a
  continuation), with the same default, marks and notes as there: an agent its provider stopped on
  a limit is disabled until the reset; a line that the new Session
  gets a brief of attempt 2. The resolved notes stay resolved and are marked in Notes. The footer: Cancel, **Commit without starting** (**End
  attempt 2 without starting** without work) and the primary **Switch to ‹agent›**. A check that
  answers unavailable says why (its reason, with Check again and, on request, the files that cannot
  be attributed); a next agent that cannot start says so ("The new agent will not start:" and each gate
  that blocks it, before anything is sent), **Switch to ‹agent›** is disabled, Commit without
  starting stays available, and Check again reads the interrupt's check once more.
- **Two operations.** The dialog interrupts attempt 2 (committing its work), then starts the next
  agent; the progress names both ("Ending attempt 2 and committing its work in progress", "Starting
  ‹agent› in a new session"). Cancel waits while the interrupt runs and says why. The interrupt
  succeeding is not the work being secured: when its commit of the work failed or still runs, no
  agent starts and the dialog says so (failed: with its code, pointing to Retry commit and Commit as
  owner… on the step). A start that
  fails afterwards leaves the work committed: the dialog says so ("Attempt 2 ended and its work is
  committed, but the next agent did not start…") with the start's refusal, and its button becomes
  **Run with agent**, the retry; closing it leaves the step ready to continue. A refused interrupt
  (files changed since the check, the attempt moved on) commits nothing and says what to do; any
  other refusal, an unknown outcome included, shows the refusal with Check again: the interrupt is
  read again, never sent again.
- **Ready to continue.** After the interrupt the Session header stays "Ready" and the Task's Now
  says "You interrupted attempt 2 by ‹agent›; it ended without a result." with "Its work in
  progress is committed as `3f9a1c7` (5 files): unfinished, not verified." (or "It left no work to
  commit.") and "Run with agent continues the step in a new session.", Run with agent being the
  Now's primary. While that commit runs, a loader note says SpecFlow is committing it; when it
  failed, a danger note names the code, Run with agent waits, **Retry commit** is the action, and
  **Commit as owner…** in its ⋯ opens the Commit panel (the owner's commit of the files, ADR 0029's
  recovery exception; the history then says "You committed its work yourself"). While a Git operation in
  the checkout is unfinished, Retry commit gives way to [its line](#while-a-git-operation-is-unfinished), and
  Commit as owner… and Finish's **Commit first** are not offered: Git refuses that commit.
- **Elsewhere.** The attempt history marks the attempt "Interrupted by you" with what became of its
  work ("Work in progress committed: unfinished, not verified", "No work to commit"), how many of
  the owner's messages had not reached the agent, and "Continued in attempt 3"; attempt 3 reads
  "Continues attempt 2". A note the interrupted attempt decided is marked in Notes, on its row and
  in its details ([Notes](specification-notes.md)). While the work-in-progress commit is pending,
  the Repository **Commit** is disabled with [the reason above it](specification-overview.md#what-the-branch-block-says)
  (O5); once it failed, Commit is open again, as the recovery.
- **Known gaps.** The dialog does not list the owner messages the stopped agent had not read (the
  history does). The Specification's NOW sees a refused resume (the row's `stop` cause), but not a
  Continue refused for another reason (files changed since the stop, a missing Session): it reads
  the run, not Continue's check, so its stopped row offers Resume agent until the Task's Now shows
  that refusal. Notes previews on the Overview and the Task page show no mark;
  the Notes page does.

### Take over and the attempt's history

- **Take over** is offered once the agent's process is proven ended. Its dialog "Take over <step>":
  "The agent's attempt ends as taken over, and your own attempt N starts. You then finish the step
  yourself." **The agent's work stays: N files** has a disclosure, closed at first, with what that
  means (nothing is undone; the agent's files stay uncommitted until you commit them, and finishing
  the step does not commit them) and the paths (the first five, then "and N more")
  ("The agent left no uncommitted files." when there are none). The list is the attempt's work as
  the checkout's Git state names it now (ADR 0029), the files the Branch block counts as "by the
  agent", never SpecFlow's own records. Opening the dialog reads that state again; until a read
  made since it opened answers (or when it cannot be read, or Git is off) the dialog names no files
  and does not say there are none. The Session stays open to read but no longer works on the step (or, when it is gone, "no
  longer exists").
- Then Now is a person's attempt: "Attempt 3 · in progress since <time> · started by you · taken
  over from the agent", with Finish step.
- In the Activity history the owner's latest ended attempt says what is left of their work: "N
  changed files are not committed yet: commit them on the Branch page." or "Nothing is left
  uncommitted." This reads the checkout as it is now, so older attempts say nothing. **Known gap**
  (dogfood 4b): the history records no commit of an owner's attempt, so it cannot name that
  attempt's own commit (sha) the way an agent attempt's "Committed · sha" does.

### Hand to agent

- On the owner's own attempt of a step whose executors include an agent (after Start step or Take
  over), the action row holds **Finish step** (main) and **Hand to agent** (Polish "Przekaż
  agentowi", the one secondary, `bot` icon). When the row already has another secondary (an unmet
  gate's fix beside Finish step), Hand to agent is in the ⋯ menu instead: never three buttons. A step
  the agent does not do never offers it.
- On the Specification's Now the who-acts line says it: "You are doing this step: do the work and
  finish it, or hand it to the agent to go on." (after Take over: "… do the rest yourself and finish
  it, or hand it back to the agent in a new attempt."). The compact Task Now has no who-acts line:
  its two actions say it. When the agent cannot run now, both say why before the click, in one line
  ("Hand to agent cannot run now: No agent is chosen for …").
- It opens the Run with agent dialog with its own words: "Hand to agent: <step>", "Your attempt N of
  this step ends here, and the agent goes on with the step in a new attempt: …", the primary **Hand
  to agent** ("Handing over…"). Everything else is Run with agent's: the check when it opens, the
  blockers, the Session and the commit note. No reason is asked. When findings have answers of the
  owner, it says that the agent gets them, how many are marked as fixed and disputed, and how many are
  left for the agent.
- **Some files are not committed**: the checkout has uncommitted changes besides SpecFlow's own
  workflow state (the owner's work in the step, a document not committed yet). The agent's attempt
  would count them as its own work, so the dialog says "Commit or undo them, then check again." with
  **Check again** before anything is sent, and the primary is disabled. Behind **View 3 files**, closed
  at first, are why, the paths (five, then "and N more"), the checkout's folder with **Copy path**, and
  "The agent then goes on from what you committed. Repository may count more files: SpecFlow commits
  the step's own workflow files itself when it hands the step over."
- After the hand, the agent's Session opens and Now is the agent's attempt, as for Run with agent.
  The Task history shows the owner's attempt with the line "Handed to the agent"; the agent's attempt lists "Handed to the
  agent" as its first event instead of "Started".
- **What an attempt changed** reads the same in the Task history and the Activity history. The
  Engine groups everything the attempt itself changed, committed or not (the files SpecFlow wrote
  for its Turns and the files its result declared, never the rest of the checkout), by what it is:
  the **registered documents** of the Specification and its Tasks, the **Tasks** it produced (by
  title), **other files**, and SpecFlow's own records (the manifest, `.execution/**`,
  `tasks/index.yaml`, each Task's `task.yaml`). A Task's documents and content are the agent's
  work, the new Tasks' of a planning attempt too: they are listed among the changed files, beside
  the Tasks row (the Tasks it created and the files it changed are two separate facts; both rows
  stay collapsed by default). The counts of its commit follow the
  same groups, so "3 documents" is three registered documents, never execution state.
- The history shows what an attempt achieved, not every event the Engine recorded: the ordinary
  lifecycle (started, working, stopped, finished, committed) stays in the attempt's data for
  diagnosis and recovery and is never listed. Only exceptions get a line: a result the Engine did
  not accept ("Result not accepted · <time>"); an interruption, a take over, a failed commit and a
  result waiting for the owner are the outcome line and the commit note.
- An attempt reads, in order: its time, "Today, 12:35 – 12:40 PM · Attempt 1" (in the Activity
  history the day is the group heading instead): the elapsed range only, never a duration, because
  the range holds interruptions and waits (a rate limit, the owner's reply) the data cannot tell
  from working time; the agent with its provider's mark, "Claude Code · Opus 5.5" (the same formatter and
  source order as Now's Last hand-off, see "Naming the agent"; the model alone beside the mark where
  the line is too short), on one
  line that never wraps, with **Open session** at the end of the same line (the Session is not named by its title: a Session
  continued from an earlier step keeps that step's title, "Gather requirements · attempt 1", which
  would misname this step); on a quiet line below it "Model used: claude-opus-5-5" ("Użyty model:
  …") when the provider reported another model id than the configured one, as for an alias like
  `opus`, whose version changes over time; what it changed as compact rows, collapsed by default, each only when it
  has any: "N changed files" (the registered documents first, as links where they open, then the
  other files, as links to the commit's changes at that file where **View changes** is offered;
  each by file name with its folder relative to the Specification, never the repeated
  `specs/active/<slug>/` prefix) and "N tasks" (Task titles as links, the first four, then "N more
  tasks"); then its commit as one row, "Committed · cac3c46", with **View changes ›** at its end
  ([The attempt's changes](#the-attempts-changes)). A failed commit shows the Now block's
  note with **Retry commit**; work an attempt that ended without its own result left in the
  checkout reads "Kept in the checkout, not committed". The owner's Confirm or Reject of its result
  is a line of the attempt, after the agent ("[person-check] Confirmed by you · 5:09 PM", "Rejected
  by you · 5:09 PM"; the Owner confirmed and Owner rejected icons). **View feedback ›** opens the shared
  [Feedback view](#feedback) when its result, its return or its Reject left feedback; the history
  never expands feedback in place, however long it is (the Task history's entries too). SpecFlow's own records (execution state, the Task index
  and manifests, the Specification manifest) are never listed. In the Task history the attempt sits inside the ordinary
  entry (step, result line) and says how it ended when the entry's result does not ("Taken over by
  <person>", "Returned to <step>", "Abandoned", "The agent is working on it"; "The agent stopped
  without a result at <time>" when it never proposed one).
- The Specification's own steps (Breakdown and the like) appear in the Activity history (beside
  Overview, and as its stacked screen on a phone) in its one chronological timeline with the
  Specification's events (see
  [Specification Overview](specification-overview.md#activity-history)), newest first and grouped
  by day (**Today**, **Yesterday**, then the date). The owner's entries use the same grammar: the
  owner's own attempt (the step, its result line, "1:12 – 1:13 PM · you · Attempt 2", View feedback)
  and a return ("Returned to <step>", View feedback). The owner's Confirm or Reject is not an entry
  of its own: it is the "Confirmed by you · <time>" or "Rejected by you · <time>" line of the
  attempt it decided, so one attempt is one entry with the agent's result and the owner's decision
  (the decision stays its own record in the data; only the presentation joins them). A rejected
  attempt is marked "Result rejected" (circle-alert, attention). Each agent entry is
  marked by how the attempt ended, with the marks of the Now block's Last hand-off: completed
  (circle-check, success; the line names the result, "Breakdown approved", or "Completed"),
  not confirmed yet (clock, info; the history does not say whether an answer is saved), changes requested (a result that returns the work), result rejected and a commit that
  failed ("Finished, but not committed") (circle-alert, attention), running (spinner), taken over
  or returned (undo, neutral), abandoned (close, neutral). Then the step as its title, the outcome
  line and the lines above. Three levels: the entry by default; the rows open to the files and
  Tasks; the full feedback (the Feedback view) and, through Open session, the Session's transcript on request. When
  older attempts are cut off it says "Older attempts are not shown."
- What an attempt changed is listed on every entry that changed anything, from the paths its commit
  recorded. A commit that did not record its paths lists none: the checkout's dirty set holds the
  owner's and other attempts' files too, so it is never taken for the commit, and nothing is listed
  rather than a guess. The history read starts no Git process, so it never reads a commit back from
  Git.

### Close: agent work whose commit failed

An attempt whose commit failed holds the Close until it is committed. The Close dialog shows it as
one row, "Agent work" (with its step and Task when there are several), above the other uncommitted
files, alone or beside another specification's files or the repository's own problems. **Retry
commit** is at the right edge of the row; a successful retry checks the Close again. Behind its name
are which step of which Task (or "of this specification") and which attempt, why in plain words with
its code, and its files (five, then "and N more"). The footer keeps only
Dismiss and Check again; the dialog never offers to discard.
