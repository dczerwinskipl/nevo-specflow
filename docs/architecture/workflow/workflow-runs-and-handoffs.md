---
id: architecture.workflow.workflow-runs-and-handoffs
type: architecture
title: Workflow attempts, returns and wait states
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - reviewing position and attempt transitions or handoffs
  - implementing owner return, wait or replay refusal
summary: >-
  Pinned Runs, step/attempt positions, handoff sequence, owner return and wait-step guard rules.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-tasks
  - architecture.workflow.workflow-continuation-and-attention
---

# Workflow Runs, returns and wait states

## Positions, attempts and the handoff

A run stores only `workflow` (the pin), `position`, `attempts[]` and `returns[]`. The position is one
of:

- `not-started`;
- `active {step, attempt}`;
- `ready {step}`: a checkpoint after a finish or a return; the next start activates `step`;
- `awaiting-confirmation {step, attempt}`: the attempt ended with a transition the host holds for a
  confirmation; a `confirm` takes it, a `reject` returns the run to `step`, ready (see
  [owner confirmation](workflow-agent-attempts.md#owner-confirmation));
- `terminal {outcome}`.

Readiness, Task facts and statuses are derived from these, never stored.

### Attempts and ordering

- **Attempt:** each step activation receives the next number for that step. Finish must name the current attempt or refuse `WORKFLOW_ATTEMPT_MISMATCH`.
- **Order:** attempts and returns share increasing `sequence` values; handoff uses the highest sequence, never timestamps.
- **Replay:** from `not-started`, the first attempt enters the entry step; every later attempt follows the previous transition/return, including Engine-entered wait steps. The replayed final position must match stored position.
- **Active:** only the last record may be an open attempt. Work steps record an allowed `actor` (`executors`); wait steps, entered by Engine, record none. Session resume/finish checks the original actor.
- **Finish:** store transition's declared result (or none) and required nonempty feedback; target must follow the pinned definition. Return records have a valid `from`, a declared `returns[]` target previously attempted, and required feedback.
- **Corruption:** impossible position/history (unreachable steps, undeclared or premature return, missing attempt) yields `WORKFLOW_STATE_CORRUPT` for Specifications and a broken Task.
- **Pinned definition:** a run is replayed only with the definition it started with. While that is not available, inspect marks `definitionChanged:true` and the next mutation refuses `WORKFLOW_DEFINITION_CHANGED`.

### Pinned definition and handoff

- **Pin.** A run is pinned to `{id, version, revision}`, where `revision` is the sha256 of the canonical
  JSON of the compiled definition (annotations included).
- **The run carries its definition** ([ADR 0041](../decisions/0041-a-run-carries-its-workflow-definition.md)).
  Its first start stores the compiled definition [with its history](workflow-storage-and-recovery.md#storage-layout-and-revisions),
  and the run is executed, read and shown with it. Changing, installing, merging or deleting definitions
  does not affect it. A Task started for the first time takes the current workflow of its type. One
  function answers which definition a run has: `definitionOfRun` (`state/pinned-definition.ts`).
- **A run from before that** carries none. It is read with the loaded definition while that has the
  pinned revision, and its next change stores it. When the loaded one is missing or has another revision,
  the run stops with `WORKFLOW_DEFINITION_CHANGED` and the attention item `definition-changed`. Restoring
  the definition file helps only if this SpecFlow version compiles it to the pinned revision.
- **Moving a run** to another definition is not supported.
- **What a run reads from the current definitions.** The workflow refers to other definitions by id.
  None of them changes its steps, transitions, results or gates:

  | Reference                                          | Effect of a change on a started run                                                                              | When it was deleted                                                                                                                           |
  | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
  | agent archetype of a step                          | the next attempt uses its current agent, instructions, permissions and session policy                            | no agent can start the step (`archetype-missing`); a person can, when the step allows one                                                     |
  | document type of a gate                            | none: the gate holds the type id and the sections                                                                | the gate still asks for a document of that id, and one can still be added with `specs documents add --type <id>`; a refusal names the command |
  | type of a started Task                             | its title and instructions in the step context                                                                   | the context lacks them                                                                                                                        |
  | types and workflows of Tasks that have not started | the Task starts on the current ones; a Specification may create only the types that were allowed when it started | creating or starting such a Task is refused with the type's name                                                                              |
  | Specification archetype                            | none for the workflow                                                                                            | none for the workflow                                                                                                                         |

- **Handoff.** The step context carries what the previous attempt handed over: its transition, result,
  feedback and artifacts, or the owner's feedback after a return.

### Handoffs across a person's step, a return or a rejection

The handoff is the last record's (`handoffOf`). Some records pass on what they received rather than
replace it, and the step context then also carries the earlier handoff (`handoffTrail`,
`operations/prior-work.ts`). A record **passes through** when it is:

- the owner's return (a return record, or an attempt ended `returned`);
- an attempt whose held result the owner rejected;
- a person's finished attempt, whatever its feedback: the person's decision is the handoff itself
  and is shown as such, and what they decided on still applies;
- a wait step's attempt with no feedback.

An agent's attempt (with any feedback) and a wait step's attempt with feedback (the Engine's account
of escalated Tasks) **supersede**: the handoff before them is not carried. The trail is built from
the record the handoff comes from (the active attempt left out): while that record passes through,
the handoff it itself received (the last handoff among the records with a lower sequence) becomes
the next entry, labelled `person`, `wait`, `return` or `rejection`, and the walk continues from that
entry's record. It stops at the first record that supersedes (it is the last entry) and at the start
of the run. An attempt of the active attempt's own step follows the same rule: a rejected or
returned one passes through, so repeated rejections keep the review they all answered, and one that
supersedes ends the walk, so a retry never receives remarks a newer review replaced. The only entry
left out is the transition handoff of the step's previous attempt itself, which the step context
shows on its own (`previousAttempt`); leaving it out never ends the walk early. The trail in the step
context is complete; the agent brief shows its first 3 entries and says how many more there are,
which `workflow context` prints.

So the feedback that reaches a retry is the one that belongs to it: after review 1 fails,
implement 2 and review 2 fails, implement 3 gets review 2 and no trail, because review 2 superseded
review 1. After a review passes and a person's gate approves (with or without feedback), the next
step gets the gate's decision as its handoff and the review behind it. After the owner rejects a held result, the step gets the
rejection, the review that result was answering and, as its previous attempt, the rejected result.
After review 1 fails and the owner rejects implement 2 and then implement 3, implement 4 gets the
last rejection as its handoff, the earlier rejection and review 1 as its trail, and implement 3 as
its previous attempt.

### Findings beside the handoff

The handoff is one result, so a newer review replaces an older one. What must not be lost with it is a
[finding](workflow-findings.md): the step context carries every open finding of the run
(`StepContext.findings`), whichever attempt raised it, until it is settled.

### Input and history bounds

- **Input limits.** Finish and return input must fit the stored records. Feedback has at most 16 384
  characters, and a finish names at most 100 artifacts of 1 to 1 000 characters each. Input that does
  not fit is rejected with `WORKFLOW_INPUT_INVALID` before anything changes. An artifact an agent hands
  over is recorded as the path of the document it became. The limits live in
  `workflow/limits.ts`, the single source for these checks and for the codec.
- **History size.** A run holds any number of attempts and return records; no operation is refused
  because of the length of the history. See
  [workflow storage budgets](workflow-storage-and-recovery.md#storage-budgets).

## Returns ("back to the table")

`returns[]` declares the steps the owner may move the run back to from any non-terminal position. This
includes a Specification that is waiting for its Tasks. A return is an owner action: `returnToStep`
requires the owner as executor (see [executor trust](workflow-definitions-and-gates.md#executors-and-actors)). A return goes only to a declared step the run
has already reached (it has an attempt of that step), never ahead; otherwise it fails with
`WORKFLOW_RETURN_NOT_ALLOWED`. When the owner returns:

- an active attempt ends with the outcome `returned`;
- the return's declared effects apply in the same change;
- the step that follows always waits for the owner.

**A return changes no Task status.** There are no automatic Task effects on a return. If Tasks should
be held or cancelled while the Specification is reworked, the spec writer step that follows decides it
with `taskDecisions` (its context lists every Task with its status), or the owner uses
`setTaskStatus`. Running Tasks are never interrupted by the Engine.

**Effects.** There is one, `approve-draft-tasks` (see "Status"). Only a Specification workflow
declares effects. Only a `ready` Task can return (`WORKFLOW_TASK_BLOCKED` otherwise).

**A decision with a return (#328 S2).** The owner's `decide` on a decision request with
`route: {kind: return, step}` is a return to that step (a checkpoint in `decisions.returns`) recorded
in the same Engine change as the note's `decide` event: both or neither. Its feedback is the
decision, `Owner decision on note <id> "<title>": <instruction>`, so the returned step's agent finds
it in its handoff, and the note's decision (with its instruction and decision id) in its brief. The
return keeps Task statuses as they are; it is refused while a result awaits confirmation, while the
active attempt is an agent's, and while an agent Turn holds the checkout.

## Wait step

A wait step has no work and no executor, so entering it is part of the transition that leads to it.

### Wait admission

- **Draft and escalation guard.** A wait step is never entered while a Task is `draft` or on hold by its own escalation (`statusChange.source: escalation`): every Task must be approved or cancelled, and every escalation resolved (the Task resumed or cancelled), before implementation is handed over.
- The guard is checked on the state the change would produce, after the finish's `tasks`, its `taskDecisions` and the transition's effects (so `approve-draft-tasks` on the seed's `breakdown-review` `pass` satisfies it in the same change).
- A change that would enter a wait step with a draft or escalated Task is refused with `WORKFLOW_TASKS_UNDECIDED` naming them (`Cannot enter the wait step "implementation": Tasks still draft: a; Tasks escalated: b.`) before anything is written, so the attempt stays active and can finish again with other decisions.
- `details.undecidedTasks` lists each one with its `cause` (`draft` or `escalated`) and `settledBy`: what decides it (`approve`, `resume`, `cancel`, or `leave-out` for a draft of the finished step), empty while a change of its documents is pending.
- The action projection judges the same state: the transition reads `unavailable: tasks-undecided`, and so does Confirm of a result that enters a wait step ([action projections](workflow-action-projections.md#tasks-undecided-at-a-wait-step)).
- The rule belongs to the kernel (`advance` in `operations/advance.ts`), so every workflow gets it.
- Only a Specification finish enters a wait step: the entry step is not a wait step, a return never targets one, and no wait-step transition leads to another.

### Wait outcomes

The Engine completes the wait step itself, with the transition of the Task event (`on`):

- **`tasks-finished`** when every Task is **closed** (its run is terminal, or it is `cancelled`), in
  the same change as the finish of the last Task or the `setTaskStatus` that cancels the last open
  Task. An `on-hold` or `ready` Task that has not finished, and a broken Task, keep it waiting. With
  zero Tasks, the wait step completes as soon as it is entered.
- **`task-escalated`** when a Task is escalated (on hold by its own escalation), in the same change
  as the escalating finish (the guard keeps escalated Tasks out of the wait step's entry). The next
  step's handoff feedback is a bounded Engine text naming the escalated Tasks in id order:
  `Escalated Tasks: <ids, comma-separated>. Each Task's escalation feedback is in its status change.`
  Each reason stays on its Task (`statusChange.reason`), which the next step's context lists in
  `existingTasks`, so no escalation feedback is joined or truncated.

`FinishStepResult.specification` then says what the Specification does next. Nobody starts or
resumes a wait step: a start whose next step is a wait step is refused with
`WORKFLOW_POSITION_INVALID` before anything changes, so its attention (for example `tasks-stuck`)
still shows.

### Wait settlement and recovery

Settling the wait runs inside a Task's finish or a Task status change and never makes it fail:

- A Specification that is not active is left alone. So is one whose
  [definition](#pinned-definition-and-handoff) is not available: the Task finish succeeds, and the next Specification operation fails with
  `WORKFLOW_DEFINITION_CHANGED`.
- Otherwise the Engine settles only when the active step is a wait step. A Specification active on
  another step (for example a new breakdown after a return while a running Task finishes) is left
  alone.
- If a Task is escalated and the workflow declares no `task-escalated` transition, the wait step
  stays active and the Specification gets `task-escalated` listing every escalated Task
  (`taskIds`, in id order; also in `FinishStepResult.specification`). There is at most one item per
  subject, and the escalation wins over `tasks-stuck` because it names the cause. The owner resolves
  it with a decision or a return; the item goes once no Task is escalated any more.
- Otherwise, if Tasks are still open but none can progress (none is running, and none is `ready` with
  its dependencies completed; a broken Task never progresses), the Specification gets `tasks-stuck`.
  The dependency graph is acyclic (checked on every read and write), so this is exactly the case when
  every open Task is a draft, on hold, or waits, directly or through other open Tasks, for such a
  Task, a broken one, or an abandoned or cancelled one. The owner resolves it with a decision
  (`setTaskStatus`), a return (for example to the breakdown) or by restoring a broken Task's file.
