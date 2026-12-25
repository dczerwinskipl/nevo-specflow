---
id: architecture.workflow.workflow-continuation-and-attention
type: architecture
title: Workflow continuation and owner attention
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - changing automatic continuation and agent launch selection
  - reviewing Tasks-stuck, escalation, owner attention or no-continuation outcomes
summary: >-
  Pure continuation decisions, session reuse/fresh launch, Task attention and human handoff outcomes.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.workflow.workflow-tasks
---

# Workflow continuation and attention

## Continuation and attention

After every finish or return, `resolveContinuation` (a pure function) decides one of:

- `continue {step, launch}`, where `launch` is `{archetype, provider, model, effort?, session: {kind:
fresh} | {kind: reuse, sessionId}}`;
- `attention {step, reason, …}`;
- `none` (the run is terminal, waiting for Tasks, or the Task is not `ready` after its finish:
  `on-hold`).

How a launch is resolved:

- **The role's Session** (`sessionChoices`, ADR 0030): once an agent attempt of the next step's
  archetype, or of a step in its `sessionGroup`, started in the run, the launch continues the
  newest such Session that the archetype's `sessionPolicy` allows, with the provider and
  model its latest attempt recorded. One whose latest attempt ended `interrupted` does not count, and
  the Runtime passes over one that is archived or gone, with the same rule. When it allows none of the role's Sessions, nothing continues
  on its own and nothing falls back to a fresh Session.
- **A new Session** otherwise (the role has no such Session in the run): the archetype's
  `preferredProvider`, with its model.

Only an `auto` transition whose launch resolves gives `continue`. Otherwise the result is attention.
An unresolved launch is reported under its own reason (`model-missing`, …) only when an agent
finished the previous attempt; after a person's attempt (always the case while agent Sessions are
off) agent configuration is not the owner's problem, so it is `owner-action` with that reason as its
`blocker`. The reasons are:

| Reason                | When                                                                          |
| --------------------- | ----------------------------------------------------------------------------- |
| `owner-action`        | The transition is `owner-action`. Also adds `suggestion` and/or `blocker`.    |
| `human-step`          | The next step is done by a person.                                            |
| `model-missing`       | The provider to use has no model in the archetype.                            |
| `provider-not-chosen` | A fresh Session is needed and the archetype has no preferred provider.        |
| `session-unavailable` | The step's archetype may continue none of its role's Sessions (ADR 0030).     |
| `archetype-missing`   | The step's archetype is not defined, or its file is invalid.                  |
| `tasks-stuck`         | The Specification waits, but no open Task can progress without the owner.     |
| `task-escalated`      | Tasks escalated, no declared transition (`taskIds`). Wins over `tasks-stuck`. |

The archetype's provider and model are a suggestion for a person and the decision for automatic
continuation. `provider-not-chosen` (no preferred provider) and `model-missing` for a fresh Session
whose provider the archetype lists without a model ("model not chosen yet") never continue on their
own, but they do not stop a person from starting the agent: the decision carries `unassigned`, the
fresh launch with what the archetype leaves empty (`provider` and `model`, or only `model`), and the
step's agent option is `available` with `modelRequired: true` (and `providerRequired: true` without
a provider), so the owner chooses them for that start. The attention item says so. A `fresh` archetype
always gets a new Session.

`tasks-stuck` always names the Tasks to resolve (`taskIds`, with `blocking: [{taskId, cause}]`,
`blockingTasks` in `tasks/tasks.ts`): each draft, each Task on hold, each broken Task, and each
`ready` Task with a direct dependency that was cancelled or ended without completing. A Task that
only waits for other open Tasks is not named, nor one whose only unsatisfiable dependencies are
broken (the broken Task is named). Reads derive the list from the current state. When every Task is
closed and the wait is still active, inspection offers `reevaluate-wait` for the current attempt.

Attention is never a question to the agent. The agent's finish succeeds, and the finish (or return)
returns its `ContinuationDecision`.

**Attention items.** Besides the continuation reasons, an attention item (`AttentionItem`,
`attention/model.ts`) can come from the state of a subject:

| Reason                     | When                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `task-broken`              | A broken Task (see "The Task set").                                                                                                                                                                          |
| `definition-changed`       | A run that has not ended (a Task's only while `ready`) does not carry its definition, and the loaded one is missing or another revision.                                                                     |
| `on-hold-blocking`         | A Task on hold (not escalated) that an open Task waits on, or that keeps the step from finishing.                                                                                                            |
| `task-escalated` (Task)    | An escalated Task the owner has to resume or cancel themselves (see "Held Tasks").                                                                                                                           |
| `context-unresolved`       | An approved Task that has not started has a required entry that is stale.                                                                                                                                    |
| `dependency-unsatisfiable` | It depends on a Task that was cancelled, ended otherwise or is broken.                                                                                                                                       |
| `type-not-allowed`         | Its task type is not allowed by the effective policy any more.                                                                                                                                               |
| `definition-missing`       | Its task type or that type's workflow is not defined.                                                                                                                                                        |
| `entry-gate-unsatisfied`   | An entry gate of its first step does not hold, and no dependency it waits for can still complete.                                                                                                            |
| `decision-required`        | A decision request of the Specification waits for the owner (ADR 0034); `notes` names them.                                                                                                                  |
| `decision-unexecuted`      | A decision is in force, nothing waits for the owner, and carrying it out is left to the owner (`carrier` of the request is `owner`), except while the step the run is at waits for confirmation or a person. |
| `notes-open`               | The step the Specification is at completes it, and open notes nobody accounted for hold that; `notes` names them.                                                                                            |
| `notes-unreadable`         | Files of the agent notes do not read back, at any step; `noteFiles` names each with why.                                                                                                                     |
| `findings-repeat`          | The findings of a run that has not ended repeat (ADR 0040); `findingSignals` says what.                                                                                                                      |

Every item carries the required `actor` (`owner`: neither the steps nor the gates the Engine
derives items from name another actor; `agent` is reserved), the primary `action` it offers and an
optional `secondaryAction` (`start-step`, `return-to-step`, `configure-archetype`, `review-tasks`,
`restore-task`, `confirm-definition`, `edit-context`, `edit-dependencies`,
`open-project-settings`, `cancel-task`, `resume-task`, `satisfy-gate`, `reevaluate-wait`), the step and its title where one
resolves, and a display-only English `message`. A type no longer allowed or not defined offers
`open-project-settings` or `cancel-task`; an unsatisfiable dependency `edit-dependencies` or
`cancel-task`, and `restore-task` (or `edit-dependencies`) when a dependency is broken. An unmet
entry gate is attention only once no dependency the Task waits for can still complete, since a
dependency may deliver the document. The start blockers that are **not** attention : a draft or a
Task on hold (`status`; the Specification's `tasks-stuck` covers them when nothing else can
progress, and a hold that holds up progress has its own item, see "Held Tasks"), dependencies that
can all still complete, an awaited process artifact (`context-awaited`), and a Task that can start.
Attention is never inferred from a status name.

**Held Tasks.** Requires attention means the user must act; being on
hold alone is never enough. A Task on hold gets an item only while the user has to resume or
cancel it, decided by `heldTaskAttention` (`operations/attention.ts`), at most one per Task, in this
order:

1. A Specification item already names it (`task-escalated` on the wait step, or `tasks-stuck` where
   it is the bottleneck), or an agent's result that waits for the owner decides it (its Task
   decisions, `awaiting-confirmation`): no Task item. A decision the Task no longer allows, or one
   about an earlier hold of a Task that was put on hold again since, does not count.
2. It escalated (`statusChange.source: escalation`): no Task item while the Specification is at a
   work step (`ready` or `active`). That step decides it: its context lists every Task
   (`existingTasks`) and its finish takes `taskDecisions`, as after the seed's `task-escalated`
   transition back to `breakdown` (the Specification's own item then asks the owner to start it).
   Someone else acts there, and a Task item would invite a race between a Resume and the step's
   decision. **Exception:** once the owner has answered the decision request of this escalation, the Task gets `task-escalated` at a work step too, because the answer does not resume
   the Task; not while an agent's attempt of that step is active, whose finish may still propose the
   Task decision. The requests of an escalation are those the escalating attempt itself wrote (the
   note's `decision.heldTasks`, matched by attempt and never by time); a request the owner wrote, or
   one of an earlier attempt, never counts, and the step decides the Task as without a request. An
   answer is a decision, a rejection or a resolution by the owner, and none counts while another
   request of the escalation still waits for the owner. In every other
   case (the Specification has not started, or its definition is not available) the escalated Task gets
   `task-escalated`; the escalation feedback is its hold reason.
3. Otherwise `on-hold-blocking` with `blocks` (never empty: `taskIds` with at least one id, or
   `finish`, or both): `taskIds`, the open Tasks that wait
   on it directly (their readiness names it in `waitingFor`, the `dependencyWait` fact), in id
   order; `finish`, the Specification's active work step whose transition to `terminal completed`
   it refuses (`tasksOpenAtCompletion`, the projection's `unavailable: tasks-open` with cause
   `on-hold`), with that step as the item's `step` and `stepTitle`. Close needs the completed
   outcome, so this also covers Close.
4. Otherwise, a hold that nothing waits on and that blocks no finish while other work can move: no
   item (the Now wait line still counts it as on hold).

On a wait step an escalation wins (`waitDecision` in `operations/advance.ts`): while any Task is
escalated the Specification's item is `task-escalated` naming only the escalated Tasks, never
`tasks-stuck`. So a person's hold that is the bottleneck but has no dependents gets no item (rule 1
needs `tasks-stuck` to name it, rule 3 finds nothing it holds up) until the escalation is resolved;
then `tasks-stuck` names it again.

Each of these items offers `resume-task` (`on-hold → ready`) and `cancel-task` as the alternative.
The surfaces render the item; they never decide from the status whether a hold is attention.

**Decision items (#328 S2).** A Specification has at most one decision item, besides its own
workflow item (with `notes-open`, `notes-unreadable` and `findings-repeat` below, the exceptions to one item per subject): `decision-required` while any decision
request waits for the owner (action `open-decision`; `return-to-step` as its alternative when the run
has a legal return), else `decision-unexecuted` when a decision is in force and its `carrier` is the
owner (action `carry-out-decision`: start an agent for it): automation is off or paused, its agent did not carry
it out or could not start, or none can. While the step the run is at waits for confirmation or for a person,
that step has its own item and the decision raises none. Both carry `notes` (`noteId`, `title`,
waiting-for-the-owner first, oldest first); the workspace item is `specification-decision`, titled by
the first request. A decision in force that a step, automation or an agent at work carries out raises nothing. They are excluded
from the subject's own `attention` in the action projection. Placement: a Needs you row that does not
hide the Next row (`isNonBlockingAttentionCode`); a Specifications list row leads with a blocking item
before it. Nothing is derived once the run ended. While decision requests are open, a wait that would
settle to `completed` is not `wait-ready-to-settle` (it stays in place; see
[workflow-tasks](workflow-tasks.md#decision-requests-and-the-completion-guard)).

**Open notes.** A Specification has at most one `notes-open` item beside its workflow item, for all the
open notes nobody accounted for (`notes`, oldest first; decision requests are not among them). It is
derived only while the step the run is at has a transition to `completed` that no open Task holds, and not when the workflow allows open notes at completion. Its action is `review-notes`. It is
excluded from the subject's own `attention` and placed like a decision item. A wait these notes hold is
not `wait-ready-to-settle` meanwhile. Every note it names needs attention in the note reads too: a note
postponed for later is due exactly while the item is raised. Nothing is derived once the run ended, so an ended Specification
never asks about its notes
([workflow-tasks](workflow-tasks.md#open-notes-and-the-completion-guard)).

**Note files that cannot be read.** A Specification has at most one `notes-unreadable` item beside its
workflow item, for all the files (`noteFiles`: `noteId`, `path` in the repository, `reason`). It is
derived whenever such a file exists, also before the first start, because it is a defect of its own and
not only at the end; nothing is derived once the run ended. Its action is `review-notes`. The workspace
item is `specification-note-files`. The files stop no Task, but they hold the completion
([workflow-tasks](workflow-tasks.md#open-notes-and-the-completion-guard)). It is excluded from the
subject's own `attention` and placed like a decision item.

**Findings that repeat (ADR 0040).** A run that has not ended has at most one `findings-repeat` item
beside its workflow item, whatever the run is doing, since the next round may start on its own. It
carries `findingSignals`, all [signals](workflow-findings.md#signals-about-findings-that-repeat) of the
run. Its step is the one whose findings repeat or, when one step sent the work back too often
(`returned-repeatedly`, then the first signal), the one the run waits at. Its action `review-findings` opens the run's findings in the UI, `view-result` stands in for it when the run has none; `return-to-step` is the alternative when the run
has a legal return. The workspace item is `task-findings.<id>` or `specification-findings`. It is
excluded from the subject's own `attention` and placed like a decision item. It goes away when the
findings no longer repeat, not with a start.

**Attention is derived, never stored.** `inspectExecution` computes the attention items
(`deriveAttention` in `operations/attention.ts`) from the canonical runs, the pinned definitions and
the current archetypes, with the same functions the operations use for their results
(`continuationOf`, `waitDecision` in `operations/advance.ts`):

- a broken Task gets `task-broken` (broken Tasks come first, then the Specification, then its
  Tasks in id order);
- a subject `ready` on a step gets what its latest event decides: after a finished attempt, the
  recorded transition (from that attempt's step) with the executor that finished it (`finishedBy`,
  the Session a `reuse` continues); after an owner return, an owner action;
- a Specification active on its wait step gets `task-escalated` or `tasks-stuck` when Tasks block it.
  When all Tasks are closed, it gets `wait-ready-to-settle` with its wait attempt (unless decision
  requests or open notes hold a wait that would complete), or `wait-transition-missing` if the workflow has no `tasks-finished` transition;
- a Task on hold that the user has to resume or cancel gets `task-escalated` or `on-hold-blocking`
  (see "Held Tasks");
- a subject whose agent attempt holds a suspension for the owner (`held-suspension`, ADR 0035)
  gets `awaiting-confirmation` with that attempt, its run still active. The hold is in the attempt
  journals, not the runs: `inspectExecution` and `inspectActions` read the Specification's checkout
  holds (`holds.heldSuspensions`). The Specifications list's own listing
  (`readSpecificationListings`) reads no journal; the Runtime adds the item to the row from its
  per-row reading of the open attempts (see
  [workspace composition](../runtime/specification-workspace-composition.md));
- a run that has not ended whose [definition](workflow-runs-and-handoffs.md#pinned-definition-and-handoff)
  is not available gets `definition-changed` (its inspection entry carries `definitionChanged: true`).
  Only a run that started before runs carried their definition can get it;
- nothing is derived for a subject that is active (being worked on), not started or terminal, or
  for a Task that is neither `ready` nor such a hold.

The start blockers of a Task that has not started are read with the documents (context, gates), so
the action projection classifies them (`startBlockerAttention`). There is one list:
`inspectExecution` (and `readExecution`'s inspection, whichever Tasks it projects) projects every
approved Task that has not started and returns the derived items with those start-blocker items as
`attention`; `inspectActions` carries the subject's own item as `attention`.

**Neutral Task facts.** `readExecution` also returns the `TaskFacts` of each projected Task:
`preparation`, `escalated`, the run `position`, `startable` (the projection finds no start
blocker), `startBlockers`, `dependencyWait` (`waitingFor`, `unsatisfiable`), `definitionChanged`
and `attention`. They hold no presentation concept (no group, label, order or lane): a dashboard
grouping is a presentation of these facts owned by a surface (the Runtime's is described in
[Task reads](../runtime/task-read-pagination-and-grouping.md#task-list-and-runtime-grouping)), and the CLI and MCP read them
without any grouping. A broken Task has `BrokenTaskFacts` (`broken`: its id, its manifest's title
when readable, the broken reason). `TaskProgress` counts `completed` of `total` (cancelled Tasks
and those ended without completing left out; broken and on hold ones counted) and names
`cancelled`, `ended` (abandoned by its own workflow, not cancelled) and `onHold` apart.

So there is at most one workflow item per subject, and **any start removes it** by construction, whether the
start comes from a quick screen, a manual start or an automatic continuation. Whatever changes the
runs (an operation, a branch switch, a pull), inspection shows the attention of the current
position, and a model chosen in an archetype afterwards changes it too. `inspectExecution` runs
inside the same serialization as the mutations, so it never sees a change half-applied.

"Remember my choice" is `rememberArchetypeModel`: it writes the model, and optionally the preferred
provider, into the agent archetype file, keeping its comments. Its read-edit-write runs under the
project control lock. `openWorkflow` returns a snapshot of the
definition catalogue: after a definition edit, including `rememberArchetypeModel`, call `openWorkflow`
again to see it.

The Engine only decides. Starting a Session from a `continue` decision is the Runtime's job, and it does so
only for the chosen Tasks of a Specification whose [automation](../runtime/automation.md) is on. Otherwise a
`continue` decision is the default of the start dialog.

### Tasks are started by the owner

A Task has no previous step, so no transition decides how it continues. A Task never starts and never
gets attention just because it is ready: a continuation is derived for a Task only once one of its
own steps finished or returned, and before its first start only a start blocker a person has to fix
is attention (above). The owner starts Tasks, one by one or by choosing them for
[automation](../runtime/automation.md), which starts them with agents in dependency order and leaves to the
owner only what it may not start.
