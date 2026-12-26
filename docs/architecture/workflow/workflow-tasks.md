---
id: architecture.workflow.workflow-tasks
type: architecture
title: Task resources, preparation and completion
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - changing Task authoring, status, preparation, dependency or escalations
  - reviewing Task completion and Specification Task-set settlement
summary: >-
  Task index and manifests, creation, manual editing, start blockers, escalations and completion requirements.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-continuation-and-attention
  - adr.0024-tasks-are-resources
---

# Workflow Task resources and preparation

## Tasks

A Task is a resource of its Specification ([ADR 0024](../decisions/0024-tasks-are-resources.md)):
what it is lives in its folder, how far it got in its run record.

| File                                 | Holds                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `tasks/index.yaml`                   | The Task ids in order: the only authority for which Tasks exist.                                                                            |
| `tasks/<id>/task.yaml`               | The manifest: `title`, `summary?`, `type` (immutable), `status`, `statusChange?`, `holds?`, `dependsOn`, `origin`, `documents`, `context?`. |
| `tasks/<id>/task.md` and other files | The required `task` document and the Task's other registered documents.                                                                     |
| `.execution/tasks/<id>.yaml`         | The state of the run, created at the first start.                                                                                           |
| `.execution/history/tasks/<id>/`     | One file per ended attempt or return of the run.                                                                                            |

The formats are `@nevo/specflow-contracts/documents` (`task-resource-files.ts`), parsed strictly by
`tasks/resource/codec.ts`. `tasks/` is reserved: the Specification's document tree and registry exclude
it. A Task needs no Specification run: it can be created, edited, approved and started before the
Specification workflow starts, or in a Specification whose archetype binds no workflow.

### The Task set

`tasks/index.yaml` is the Task set. Every read and every change checks it against the folders, the
manifests and the run records (`tasks/resource/validate.ts`, `state/validate.ts`); a change may keep the
issues the state already has but never adds one (`WORKFLOW_STATE_CORRUPT`). The issues are isolated to
one Task:

- **dangling:** an index entry without its folder or its `task.yaml`;
- **unregistered:** a folder below `tasks/` that the index does not list; it is reported and never
  executed;
- **broken:** a run record of an unregistered Task, a run record of a draft, or of a Task cancelled while
  it was active; and (`executionTasks` in `operations/loaded-execution.ts`) a Task whose stored position
  does not follow from its history under its pinned definition.

- A dangling or broken Task is **broken** for every decision.
- A Task whose definition is not available (its run carries none and the loaded one is missing or changed) is not broken: it is trusted as stored, and its next operation fails with `WORKFLOW_DEFINITION_CHANGED`.
- Only that Task breaks, and every decision sees the same list (`executionTasks` leaves broken Tasks out of the Tasks the operations, `deriveAttention` and `inspectExecution` decide on): `inspectExecution` lists it in `brokenTasks`; starting, finishing, returning or deciding it with `setTaskStatus` is refused with `WORKFLOW_STATE_CORRUPT` naming it, before anything is written; it counts as open, so the wait step never completes over it; a Task that depends on it never becomes startable (`dependencies {waitingFor}`); and when nothing else can progress, the Specification gets `tasks-stuck`.
- The Engine never repairs it: restoring the files from Git makes the Task usable again.
- If the restored Task is already closed and no Task is open any more, no Task event will complete the wait.
- The owner can re-evaluate the active wait attempt to deliver the `tasks-finished` event.
- A broken Task is open, so a Specification never completes over it (see "Completion requires closed Tasks").
- A Specification step's context lists the broken Tasks by id in `broken`, not in `existingTasks`; a `taskDecisions` entry naming one is refused with `WORKFLOW_INPUT_INVALID` (`Unknown Task`).

Every `dependsOn` names a registered Task, and the dependencies form no cycle; a stored state that
breaks this is `WORKFLOW_STATE_CORRUPT`.

### Authoring Tasks by hand

The owner's Task use cases (`operations/task-resource.ts`, each with an `OwnerActor`; HTTP in
[Task reads, Task commands](../../reference/api/task-reads.md#edit-tasks), CLI in
[Specification commands](../../reference/cli/specflow-specification-commands.md)):

- **`createTask`** writes the index entry, `task.yaml` (status `draft`, origin `{kind: manual,
actorId}`) and the initial `task.md` in one change. Its type must be defined and allowed by the
  effective policy (below); its dependencies registered, not cancelled and acyclic; its context valid.
- **`editTask`** changes title, summary, context and, until the first start, dependencies
  (`WORKFLOW_INPUT_INVALID` after it). The type never changes.
- **`removeTask`** removes a Task that never started, has no dependents and no pending document change,
  with its folder; a started Task is cancelled instead.
- **`setTaskStatus`** decides its status (see "Status").

An edit or a removal names the revision of `task.yaml` it was made against (`expectedRevision`); a
different stored revision refuses it.
Once the Specification run ended (completed or abandoned), `createTask`, `editTask` and `removeTask`
refuse with `WORKFLOW_SPECIFICATION_ENDED`: the Tasks stay as they are, readable for audit. The projection
reports the same (`createTask` and the Task's edit and `remove` actions `unavailable` with reason
`specification-ended`). `setTaskStatus` does not consult the Specification run.

#### Task type admission

**Effective policy.** The task types a Specification allows now are its run's `taskTypes` snapshot once
it started, otherwise the live execution binding of its archetype (`effectiveTaskTypesOf`); without a
binding every type is allowed.

### First start

A Task's first start (`startTaskExecution` without a run record) validates the live definitions and pins
them; nothing was bound when the Task was created:

- the live task type exists and its workflow is a defined Task workflow (`WORKFLOW_DEFINITION_MISSING`),
  and the effective policy allows the type (`WORKFLOW_TASK_TYPE_NOT_ALLOWED`);
- with `expectedWorkflowRevision` (the revision a pin preview showed), the live revision must equal it
  (`WORKFLOW_DEFINITION_CHANGED`, nothing starts);
- the run record is created pinned to that workflow, in the same change as the first attempt.

The action projection's pin preview (`not-started`) names the workflow, its revision and its steps, so a
surface can confirm what will be pinned and name what changed after a refusal.

### Producing steps and the Breakdown

A step with `produces: tasks` finishes with `input.tasks[]`. Each entry is `{id, title, summary?, type,
dependsOn?}`. Every Task:

- gets its own type, which the effective policy must allow; its workflow is pinned at its first start;
- must not create a dependency cycle, and must not depend on a cancelled Task;
- has an id of lowercase letters, digits and dashes (at most 64 characters). The id is a file name, so
  the id pattern excludes Windows device names (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to
  `lpt9`);
- has a title of at most 200 characters, a summary of at most 4 000 and at most 100 dependencies.

#### Draft replacement semantics

The list is the complete set of **the drafts this producing step owns** after the finish
(`materializeTasks`): the drafts whose origin is `produced` by the same step, from any of its attempts.
Drafts created by hand or by another step are never touched:

- an entry with a new id creates a Task folder, index entry and `task.yaml` with status `draft`, without
  a run record;
- an entry with the id of a draft the step owns replaces its definition (a draft never ran);
- an entry with the id of any other Task (one that is no longer a draft, a manual draft, another step's
  draft) rejects the whole finish;
- a draft the step owns that is not listed becomes `cancelled` (reason "Left out of the breakdown.").
  Keeping a draft that depends on a draft the same finish cancels is refused (`WORKFLOW_INPUT_INVALID`,
  `details.draftConflicts [{kept, dependsOnCancelled}]`). A Task outside the list that depends on it is
  not refused: it can no longer start, and the wait reports `tasks-stuck` (see "Wait step").

The finish action of a producing step lists the drafts it owns as unchanged proposals
(`actions.finish.drafts`), so a person finishing the step keeps them by sending them back. One finish
lists at most 100 Tasks, and a Specification has at most 200. A list that breaks a rule rejects the
whole finish with `WORKFLOW_INPUT_INVALID`, and nothing is stored. Before anything is planned, the
Engine checks the shape of the finish input (`result`, `feedback`, `artifacts`, `tasks`,
`taskDecisions`) and of a `setTaskStatus` decision (`input-schema.ts`): a value of the wrong type is
`WORKFLOW_INPUT_INVALID`. A breakdown may also draft no Task at all.

#### Draft scope readiness

A Task the list creates gets a `task.md` that SpecFlow generates from its title and summary; its
registry entry records that text as the initial content (content state `baseline`). The summary is a
one-line label, not the scope. A producing step may require each draft's scope to be past that first
text with an exit gate `type: document`, `documentType: task`, `scope: drafts`,
`content: non-baseline` ([gates](workflow-definitions-and-gates.md#document-and-section-gates),
issue 361). The `specification-standard` Breakdown declares it, in this repository's definitions
and in the Engine's shipped seed (installed projects are not migrated). Its drafts then need a
`task.md` that was written (the draft created with `tasks create --content-file`, or saved with
`specs documents save <spec-id> task --task <task-id>`) or whose initial content was accepted as it
is (`specs documents accept-initial <spec-id> task --task <task-id>`). The gate is judged on the
state the finish would leave and refuses it whole (nothing of it is applied).

The gate judges only the drafts the step itself produced: the Tasks its attempts create and the
Tasks its finish's list creates. A manual Task (created by hand, New task or `tasks create` by the
owner) is never judged, also when it is created while the Breakdown runs, so in practice the gate
applies to the drafts the step's attempts make. A finish whose list creates a new Task can
therefore not pass that gate, and the fix depends on who finishes:

- An agent planner creates the draft first, with its scope (`tasks create --content-file`, or writes
  or accepts its `task.md` afterwards), then lists it in the `--tasks-file`.
- An owner adds the Task by hand (New task, or `tasks create`, optionally with `--content-file`) and
  leaves it out of the `--tasks-file` list: a list entry naming a Task created by hand is refused
  (a breakdown cannot revise it), and Tasks created by hand are not judged.

### Status

Each Task has a preparation status, separate from its run position (`TaskRecord.status`, with the
last explicit change in `statusChange {source: decision | escalation, at, reason?}`):

| Status      | Meaning                                                                        |
| ----------- | ------------------------------------------------------------------------------ |
| `draft`     | Created by a producing step and not approved yet. It never ran.                |
| `ready`     | Approved. It starts once its dependencies completed.                           |
| `on-hold`   | Kept, but no step of it starts until a decision makes it `ready` again.        |
| `cancelled` | Will not be done. Final: a cancelled Task is replaced by a new Task if needed. |

`holds` counts how often the Task was put on hold, by a decision or an escalation. While the Task is
on hold it is the number of that hold, so a Task decision of an agent's result that waits for the
owner is told apart from a later hold: the result records the number with the decision (`hold`), and
Confirm refuses a decision about an earlier hold
([undecided Tasks and conflicts](workflow-action-projections.md#tasks-undecided-at-a-wait-step)).

#### Task status versus completion

For Task completion and step-finish refusals, read the
[exit-gate and executor contract](workflow-definitions-and-gates.md#gate-projection-and-evaluation)
and the [active attempt and finish-input contract](workflow-runs-and-handoffs.md#positions-attempts-and-the-handoff).
The Specification's separate completion guard is described under [Completion requires closed Tasks](#completion-requires-closed-tasks).

There is no `completed` status: completion is the run reaching `terminal {completed}`. The status
changes only by:

- the declared effect **`approve-draft-tasks`** on a Specification transition or return: every
  `draft` becomes `ready`. The seed declares it on the `pass` of `breakdown-review`;
- **explicit decisions** `{taskId, status, reason?}`: `input.taskDecisions[]` in the finish of any
  Specification work step (the spec writer), applied after `tasks` and before the transition's
  effects, and the owner operation `setTaskStatus(dependencies, {specId, taskId, status, reason?,
executor})`, which requires a human executor (`WORKFLOW_EXECUTOR_NOT_ALLOWED` otherwise) and runs
  under the same serialization. Allowed: `draft → ready | cancelled`, `ready → on-hold | cancelled`,
  `on-hold → ready | cancelled`. A Task whose run ended keeps its status. A Task with an active
  attempt is neither put on hold nor cancelled (`WORKFLOW_TASK_BLOCKED`, reason `active-attempt`):
  its current step is finished or returned first. The status is preparation and completion is the
  run. Anything else is `WORKFLOW_INPUT_INVALID`; in a finish, one refused decision rejects the whole
  finish;
- the Task's own **escalation** (below).

No attention is derived for a Task that is not `ready`, except for a Task on hold the user has to
resume or cancel (see "Held Tasks" under "Continuation and attention"). After a status change,
`setTaskStatus` settles the Specification in the same change (see "Wait step").

### Readiness and the step context

Readiness of a Task is derived from the Task and its direct dependencies only: `status {status}` (not
`ready`), `dependencies {waitingFor}` (a direct dependency has not completed) or `ready`. Starting a
step of a Task that is not ready fails with `WORKFLOW_TASK_BLOCKED` naming the status, and starting a
Task whose direct dependency ended `abandoned` or was cancelled fails with
`WORKFLOW_DEPENDENCY_UNSATISFIED` naming that dependency (also a broken one). Only a `ready` Task can
be returned. A Task that is not `ready` after its own finish gets the continuation `none {on-hold}`
and no attention.

#### Effective context

- The context a Task's steps read is its explicit list (`context` in `task.yaml`), else the default:
  `task.md`, the Task's other registered documents and the Specification overview when the
  Specification registers it, each required (`defaultContextOf`; `context: null` returns to it).
- **`task.md` always first (#359).** `task.md` is the Task's scope (the summary is only its one-line
  label), so the effective list always holds the whole `task.md` exactly once, first and required
  (`withTaskDocumentFirst`): an explicit list without it gets it in front; one that names it
  elsewhere, optional or twice gets one required entry in front (a note it had is kept, an `artifact`
  mark dropped). Entries naming a section of `task.md` stay where they are.
- It is a rule of reading, not a migration: create and edit store the list as sent and never refuse
  one without `task.md`. Every start, gate, projection (`taskAuthoring.context`), `unresolvedContext`
  check and agent context reads the effective list, so the context digest always covers `task.md`.
- **Budget.** An explicit list holds at most `TASK_CONTEXT_ENTRIES_MAX` (50) entries besides the
  whole `task.md`, which is outside the budget because the effective list always holds it: a list
  may name it on top (at most 51 entries in all; a second one is a duplicate). A list at the budget
  without `task.md` therefore reads as 51 entries, and an edit that sends that effective list back
  (the UI context editor does) is stored as sent. Create, edit and the `task.yaml` read refuse more
  than 50 other entries (`taskManifestProblems`); nothing is dropped.
- Positions: start blockers, the authoring states and the agent context count in the effective list;
  a create or an edit names a refused entry by its position in the list it sent
  (`atListedPositions`).

#### Who changes the scope

The scope is the whole `task.md` (document id `task`), never a heading in it. The owner changes it
at any time. A Task's own agent attempt changes it only when its step declares `taskScope: edit`
(issue 360); without it `task.md` is read-only for the attempt and its results go to other Task
documents, new Task documents and agent notes, which stay writable. The Engine's Task document write
refuses the save itself (`DOCUMENT_PROTECTED`, cause `task-scope-read-only`; another Task's
`task.md` is never an agent attempt's to change, cause `task-scope-not-own`), the broker earlier, and
the brief says which applies ([agent step execution](../runtime/agent-step-execution.md#scope)). A
`produces: tasks` step keeps
writing its own drafts' `task.md`, and accepting their initial content: that right comes from
`produces: tasks`, not from `taskScope`. Accepting the initial content (`accept-initial`) is a change
of the scope and is judged by the same rule: a Task attempt without `taskScope: edit` cannot accept
its read-only `task.md`. The
repository's Task workflows (`task-standard`, `task-ui`) declare no `taskScope`, so their implement
and review attempts read the scope and never change it.

#### Context admission

- The entry gate of every Task step is its own context: a required context entry that does not resolve refuses the start (`WORKFLOW_TASK_CONTEXT_UNRESOLVED`).
- A reference entry may be marked as a **process artifact** (`artifact: true` in `task.yaml`; not for `instructions`): something another step or Task produces.
- While it is missing it is `awaited`, not stale: create and edit accept it, the projection reports it as the blocker `context-awaited` (apart from `context-unresolved`, so a surface shows no warning on Approve), and a required one still refuses the start, listed apart in the refusal (`awaited`).
- There is no producer link; the artifact simply has to exist when the step starts.

#### Context sections

A `task-document`, `specification-document` or `project-document` entry may name one section of its
document (`section` in `task.yaml`; `<kind>:<id>#<section>` on the CLI; never on `path`). Its identity
is `<kind>:<id>#<section>` (`contextKey`), so the whole document and each of its sections are separate
entries.

- **Outline.** Sections are those of `docs get <id>#<section>`: the semantic search chunker's
  `splitMarkdownSections` (`@nevo/ai-semantic-search/markdown-sections`, allowed to the Engine by
  [ADR 0012](../decisions/0012-product-package-topology-and-dependency-direction.md)). A section id is
  the heading slugs on its path joined by `/`, `~<n>` for a repeated sibling slug, `_top` for the text
  before the first heading; a leading frontmatter block is not a section, but lines count the whole file.
  The grammar and the length bound are in the contract (`TASK_CONTEXT_SECTION_PATTERN`).
- **Resolution** (`resolveSection`, `specs/documents/sections.ts`; one rule for context and
  `specs documents read`): the section whose full id equals the reference; else the only section whose
  last slug (without `~<n>`) equals it; none is `section-not-found`, several are `section-ambiguous`. Both
  name candidates (the document's sections, or the matching full ids; at most 50).
- **Where it is checked.** At the same three points as the document itself, and only when the document
  resolves: create and edit refuse with `WORKFLOW_TASK_CONTEXT_UNRESOLVED` (`details.unresolved[].reason`
  and `candidates`, also in the message); the start gate and the projection report the reasons in
  `context-unresolved` and the authoring states; the agent context refuses a required one and marks an
  optional one missing. A create checks a `task-document` section against the `task.md` it is about to
  write. The texts are read through `TaskReferences.documentText`: a project document needs the file the
  documentation names (`ProjectDocumentHit.path`, which the CLI and the Runtime supply). An awaited
  `artifact` entry behaves as before: while its document is missing it is awaited, not a section problem.
- **Brief.** The entry stays a reference: `ContextReference` carries `section` (the full id),
  `startLine`, `endLine`, and `bytes` and `sha256` of the section's bytes (subsections included). The
  context digest leaves the lines out, so an edit elsewhere in the file (even one that moves the section)
  does not change it; an edit of the section does.

#### Context and gates

**Context is input, gates are output.** A Task's context lists what the Task needs before it starts.
What the Task itself produces is expressed by gates: an exit gate on the step that produces the
document and an entry gate on the step that consumes it. So a create or an edit refuses a **required**
`task-document` entry marked `artifact` (one of the Task's own documents, which its own start could
never find) with `WORKFLOW_INPUT_INVALID` and `details.invalidContext [{index, key, reason:
required-own-artifact}]` (`TaskContextInvalidError`); an optional own-document artifact stays allowed.
An edit checks this only when it changes the context.

The step context of a producing step lists the allowed task types, so the planner chooses among
them. The step context of every Specification work step lists the existing Tasks (`existingTasks`:
id, title, summary, type, dependencies, status, last status change, position state and readiness
kind), so the spec writer sees drafts, holds and escalations and new Tasks can depend on existing
ones.

The step context also exposes the bound archetype (its profile path and instructions), the
Task's type instructions and the step instructions. Together these are the custom instructions per
step. For an agent attempt the Engine resolves the profile file in the attempt's checkout (path,
size, sha256); the brief names it in a "Your role" section the agent must read and follow, never
inlined (ADR 0026 D13).

### Escalation

A Task workflow transition may declare `escalate: true`. It needs `feedback: required` and a step
target (checked at load time). Finishing with it:

- is accepted like any finish; the run goes to `ready {step}`, so the handoff of that step keeps the
  feedback;
- sets the Task `on-hold` with `statusChange {source: escalation, reason: feedback}`. A Task already
  on hold (held while its step ran) gets the same: the escalation replaces its earlier
  `statusChange`;
- settles the Specification in the same change, only while it is active on its wait step: it
  takes the wait step's `task-escalated` transition, or, when the workflow declares none, needs the
  owner's attention `task-escalated` (see "Wait step"). A Specification at any other position (for
  example `ready` at its breakdown after a return, needing an `owner-action`, or active on a work
  step) is left alone; it cannot enter the wait step again until the escalation is resolved
  (see "Draft and escalation guard").

The seeds `task-standard` and `task-ui` declare the result `needs-spec-change` on `review`, with
escalation, back to `implement`. The seed `specification-standard` declares `task-escalated` on its
wait step `implementation`, to `breakdown` with `continuation: owner-action`, so the owner sees the
move before the planner runs; that step's context lists every Task with its status and last status
change; its brief names each Task on hold with the reason and the Task decision that resumes it, which
the agent proposes in its finish and the owner confirms. Resuming the Task (`on-hold → ready`) continues at `implement` with the escalation feedback in
the handoff.

### Completion requires closed Tasks

#### Completion guards

A Specification cannot reach `terminal {completed}` with **any open Task**, regardless of workflow or wait step ([ADR 0024](../decisions/0024-tasks-are-resources.md)). Open includes draft, approved-not-started, active, waiting, held and broken. Closed means cancelled or a terminal Task run (completed or abandoned). The Engine's `tasksOpenAtCompletion` checks Task state, not step names.

#### Finish refusal

- `advance` evaluates the **post-finish** Task set, after `tasks`, `taskDecisions` and transition effects, but before writing. If any remain open, return `WORKFLOW_TASKS_OPEN` (`TasksOpenError`) with ordered `openTasks: [{taskId, cause}]`; keep the attempt active.
- A finish that closes the final open Tasks may complete immediately. `tasks-finished` waits require all Tasks closed; `task-escalated` leads to a step.
- Idempotent successful finish replay (F16) uses the recorded result; Abandon is not subject to this guard.
- Check open Tasks **before** exit gates, so an operation blocked by both reports Tasks first.

#### Blocker classification

`BLOCKING_TASK_CAUSES` are `draft`, `on-hold`, `broken` and `dependency-unsatisfiable` (require human action). Other open causes: `active`, `waiting` (ready but blocked by dependencies), `ready`. `blockingTasks`/`tasks-stuck` is the blocking subset of `openTasks`, with the same vocabulary.

#### Projected refusals

- Action projections report `unavailable: tasks-open` and `openTasks` before `gate-unsatisfied`. They simulate the finish's post-state, not merely today's Task list.
- `resolvableByFinish:true` and `closableTasks [{taskId, by: left-out | decision}]` appear only if omitting owned drafts and permitted `taskDecisions` can close **all** remaining Tasks. `approve-draft-tasks` never closes Tasks.
- Active/broken Tasks or pending document changes (`WORKFLOW_TASK_BUSY`) cannot be silently resolved; pending ones appear in `documentChangePending`. Mutation still performs authoritative checks, using the same rules as projection.
- Normally open Tasks do **not** produce Specification attention: they are progress. Only a blocking on-hold Task produces `on-hold-blocking` with `blocks.finish`; see [Continuation and attention](workflow-continuation-and-attention.md) and [Now UI](../../product/specflow/ui/workflow-execution.md#dialogs).

### Decision requests and the completion guard

A decision request ([ADR 0034](../decisions/0034-decision-requests-are-escalated-agent-notes.md)) is
an agent note an agent escalated, or the owner created, because only the owner may decide it (#328
scenario 2: an implementing agent finds that the approved design cannot hold for two tenants). It is
always about the whole Specification. While **any** decision request is open, waiting for the owner
or decided and not carried out, no transition reaches `terminal {completed}`:

- **Where it applies.** The owner's finish, an agent's proposal at submit and again at finalize, and
  Confirm of an agent's result are refused `WORKFLOW_DECISIONS_OPEN` (`DecisionsOpenError`) with
  `openDecisions: [{noteId, title, phase}]`, waiting for the owner first, oldest first. The check runs
  after the open-Tasks check and before exit gates; it reads the decisions as the change would leave
  them, and fails closed when they were not loaded.
- **What it never blocks.** A Task's finish, an independent Task, Return, Abandon of the run (a
  never-started Specification included) and a step that does not complete the Specification.
- **A wait that would complete.** A wait step whose `tasks-finished` transition goes to
  `terminal completed` stays in place while decision requests are open: the last Task's finish
  succeeds, settling the wait answers `none: decisions-open`, `reevaluate-wait` is refused, and the
  wait settles once the last request is settled. The wait's `wait-ready-to-settle` item is not raised
  meanwhile.
- **Projection.** A finish transition to `completed` reads `unavailable: decisions-open` with the
  same `openDecisions`; `tasks-open` wins over it, and it wins over `gate-unsatisfied`.
- **Held Tasks.** Deciding a request does not resume a Task that escalated. `decision.heldTasks` of the
  note names the Task whose escalating attempt wrote the request, and the owner is asked to resume or cancel
  them ([Held Tasks](workflow-continuation-and-attention.md#continuation-and-attention)).
- **While an agent works.** The owner may decide in place, or change that decision, until an agent started on
  it (`state.decision.whileAgentWorks`). It is committed by itself once the Turn ended
  ([ADR 0034](../decisions/0034-decision-requests-are-escalated-agent-notes.md)). Every other change waits for
  the Turn.
- **Settling.** An agent of a Specification step or of a Specification Session carries out the owner's
  decision (`state.decision.carrier` says who does; [a Session started for it](../runtime/automation.md#an-agent-for-a-decision)
  when no step does) and resolves the note naming it, or gives it back to the owner with `notes escalate`, naming it, and the
  reason, and it waits for the owner again; the owner may resolve or reject it at any time. Decision
  requests are not counted by `notes` gates.
- **Resolved into a Task.** A request resolved `task-created` or `task-updated` waits again, and holds the
  completion, when that Task is cancelled, removed or ends without a statement about it. Only the owner
  and the agents of that Task may answer it, decided or not, with what was decided and why. An answer a later attempt of the Task takes back goes to the
  owner, not to the Task.

### Open notes and the completion guard

Unless the workflow allows open notes (below), every open note nobody accounted for, one postponed for
later (`until: later`) too, holds `terminal {completed}` as an open decision request does: `WORKFLOW_NOTES_OPEN` (`NotesOpenError`) with
`openNotes: [{noteId, title}]`, oldest first. The check runs after the decision requests and applies to
the same writes, so an agent whose result would complete the Specification is refused too. Each note is
resolved or rejected; the owner can also give it to a Task or postpone it outside the Specification, but
not for later, since it would come back at once. A
note planned in a Task that still works is not listed: that open Task holds the completion. Closed notes
and notes outside the Specification never hold it, and Abandon is never held.

A Specification workflow may allow open notes with
[`openNotesAtCompletion: allow`](workflow-definitions-and-gates.md#open-notes-at-completion). The notes
stay open, and the result of the finish and of `reevaluate-wait` carries their number (`openNotesLeft`).
Decision requests hold the completion whatever the workflow says.

**Files that cannot be read.** A note file that does not read back, or a change whose note file or
earlier change (`previous`, `supersedes`) is missing, holds the completion too, after the decision requests and before the open notes:
`WORKFLOW_STATE_CORRUPT` with each path in the repository and why. Nobody knows whether that note is
open, so this also holds for a note that was closed and when the workflow allows open notes. It stops
nothing else: the notes are read only when the change may complete the Specification (a completing
transition of its step, or of a wait step the change enters), and a Task's finish or status change goes
through. The attention item `notes-unreadable` names the files at every step.

A wait that would complete stays in place meanwhile, and its `wait-ready-to-settle` item is not raised.
The notes have their own item, `notes-open`
([attention](workflow-continuation-and-attention.md#continuation-and-attention)).

**Room for the owner's operations.** A decision with a return needs the Specification's checkout free
of agent Turns: while a Turn runs, the owner's write is refused BUSY with the Session that holds it,
and nothing is queued. [Automation](../runtime/automation.md) starts nothing while a result of the
Specification awaits confirmation, or while a request of the Specification or one that recommends its
return waits for the owner, or for the return they decided. For any other operation that needs the checkout free (a Return, a decision with a return
the request did not recommend) the owner pauses automation first: the working agent finishes and no other
one starts.
