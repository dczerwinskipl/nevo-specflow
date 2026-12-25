---
id: adr.0019-workflow-kernel-and-automatic-continuation
type: adr
title: One workflow kernel for Specifications and Tasks, per-Task types, agent archetypes and automatic continuation
status: current
date: 2026-11-05
summary: >
  Specifications and Tasks run through one deterministic workflow core and differ only in their entry
  points. Every Task has its own type and workflow, and the Specification archetype only restricts the
  types. Each step names a preferred agent archetype, which holds a preferred provider and a model per
  provider. A transition may continue automatically. When the Engine cannot resolve the next launch, the
  owner gets an attention item, derived from the state and never stored, instead of asking the agent.
  Canonical execution state belongs in Git in the Specification's .execution/ folder and is committed;
  only the change journal is local. Amended by ADR 0024 (Tasks are resources) and ADR 0023 (neutral
  coordinator, executors and actors, attention with actions).
related:
  - adr.0024-tasks-are-resources
  - adr.0023-neutral-workflow-coordinator-and-manual-execution
  - adr.0041-a-run-carries-its-workflow-definition
  - adr.0042-automation-of-a-specification
  - architecture.workflow.workflow-kernel
  - architecture.workflow.deterministic-workflow
  - adr.0017-definitions-as-project-data
  - adr.0015-specification-manifest-as-document-registry
  - ideas.specflow-engine.plan-05
  - ideas.specflow-engine.plan-06
---

# 0019 — Workflow kernel and automatic continuation

## Status

Current. The decisions below were taken by the product owner on 2026-11-05.

**Amended.** Attention is a projection: it is derived from the runs,
the pinned definitions and the current archetypes on every inspection and is never stored, so no
local attention file exists. The reasons were extended (the full list is in
`architecture.workflow.workflow-kernel`). Decisions 8 and 9 below are written in their amended form.

**Amended by [ADR 0023](0023-neutral-workflow-coordinator-and-manual-execution.md) and
[ADR 0024](0024-tasks-are-resources.md) (2026-11-14).** ADR 0023 amends decision 1 (the one core is the
neutral `@nevo/workflow` coordinator with a SpecFlow adapter; a step declares the executor classes it
allows and every attempt records its actor) and decision 8 (attention items carry an actor and actions
and also cover broken Tasks and start blockers; grouping is the Runtime's presentation). ADR 0024
amends decision 9 (a Task is a resource under `tasks/`, its run record is created at its first start,
and the execution state is committed); decision 9 below is written in its amended form.

**Amended by [ADR 0041](0041-a-run-carries-its-workflow-definition.md) (2026-12-24).** A run carries the
definition it started with and is finished on it. It amends the last point of decision 9 and the
consequence about editing a workflow, which are written in their amended form.

**Implemented by [ADR 0042](0042-automation-of-a-specification.md) (2026-12-24).** Decision 7 and the run of
selected Tasks take place only while the owner has automation switched on for the Specification. A usage
limit, an interruption and an uncertain outcome are left to the owner.

## Context

- **The legacy engine (`nevo`, `tools/specs/workflow`) drove only Tasks.** Every Task of a change shared
  one workflow, which `change.yaml` selected, so a Specification of type X had only Tasks of type X.
  Provider and model came from a per-spec execution policy keyed by role.
- **This product has an architecture for deterministic workflow but no kernel.** The rules exist in
  `architecture.workflow.deterministic-workflow`, but nothing implements them. `SpecificationManifest.tasks`
  is a placeholder.
- **Plan 05 limits its first slice.** Its scenario (managed execution) says that handover "never spawns
  the next Session automatically", and the migration note repeats this. The limit was set to keep the
  first managed-execution slice small. It was never a product decision against automation.

## Decision

1. **One core, two entry points.** The workflow core is subject-neutral. The entry points
   `startSpecificationExecution` and `startTaskExecution` select the subject (the Specification, or one
   of its Tasks). Start, finish, return, continuation and attention behave the same for both.
2. **Each Task has its own type.** A task type (definition kind `task-type`) names the workflow its
   Tasks run. The planner gives each Task a type when it breaks the Specification down. The
   Specification archetype's `execution.taskTypes` only restricts the allowed types. The default is
   `['*']`, meaning every type is allowed. The owner defines the task types and agent archetypes of
   their project.
3. **Workflows are their own definitions.** Kind `workflow`, separate from Specification archetypes. A
   Specification archetype refers to its Specification workflow through `execution.workflow`.
4. **Every step names a preferred agent archetype.** Kind `agent-archetype` holds an optional agent
   profile, instructions, a `preferredProvider`, and per provider an optional `model` and `effort`. The
   model can be missing for a provider: the provider is known, but no model has been chosen yet.
5. **Review is an ordinary step.** It can appear anywhere, even after every step, and is selected by
   its results (`pass` / `fail`).
6. **The owner can always go back.** `returns[]` declares steps the owner may return to from any
   non-terminal position, including while the Specification waits for its Tasks. A return changes no
   Task by itself: the automatic effects that blocked and unblocked Tasks on a return were removed.
   Each Task has a preparation status (`draft`, `ready`, `on-hold`, `cancelled`), and only explicit
   decisions change it: the spec writer's `taskDecisions` in the finish of a Specification step, the
   owner's `setTaskStatus`, the declared effect `approve-draft-tasks`, and the Task's own escalation.
   Running Tasks are never interrupted by the Engine. (Amended on 2026-11-05 by the owner, from the
   recommendations of `ideas.specflow-engine.task-resource-and-context`.)
7. **Transitions may continue automatically.** A transition with `continuation: auto` lets the Runtime
   start the next step without the owner, but only when the Engine resolves a complete launch:
   - a continued Session runs its own provider and model;
   - a new Session uses the archetype's preferred provider and its model.

   Which Session it is (the newest one of the step's role, or a new one) is ADR 0030's; it replaced the
   transition's `session: fresh | reuse` on 2026-12-08.

   This supersedes the "never spawn the next Session automatically" limit of Plan 05 and of the
   migration note.

8. **An unresolved launch becomes an attention item, never a question to the agent.** The agent's
   finish succeeds. The owner sees an attention item for the subject, for example model missing,
   provider not chosen, no Session to continue, archetype missing, owner action, human step, or, for
   a Specification waiting for its Tasks, Tasks stuck or escalated. The item is derived from the
   current position on every inspection, never stored, so every start of that subject removes it and
   a quick screen, a manual start and an automatic continuation behave the same. A "remember" choice
   writes the model into the agent archetype file.
9. **Canonical state belongs in Git next to the Specification.**
   - `.execution/specification.yaml` holds the Specification run, and
     `.execution/tasks/<taskId>.yaml` holds the run of one Task, created at its first start. What a Task
     is lives in its resource, `tasks/<taskId>/task.yaml` ([ADR 0024](0024-tasks-are-resources.md)).
   - (Amended 2026-12-23: these two files hold the current state only, with the attempt in progress. Each
     ended attempt and each return is a file of its own below `.execution/history/`, so a change no
     longer rewrites the whole history. See
     [workflow storage](../workflow/workflow-storage-and-recovery.md#storage-layout-and-revisions).)
   - These files store only position, attempts and returns. They are not named `change.yaml`, and they
     are not a change log.
   - They are committed like the Specification's documents (ADR 0024, decision 11).
   - Only the change journal is local state
     (`<stateRoot>/engine/operations/workflow/<specId>.json`). Attention is derived, not stored.
   - A run is pinned to its definition revision and carries that definition
     ([ADR 0041](0041-a-run-carries-its-workflow-definition.md)).

## Consequences

- **Plan 05 and the migration note are corrected** to point here. The Runtime gains a continuation
  orchestrator ([ADR 0042](0042-automation-of-a-specification.md)).
- **Tasks are started by the owner.** A Task never starts, and gets no attention item, just because
  it is ready. The owner selects Tasks and the Runtime orchestrator runs them with agents in
  dependency order, recording attention only when the run cannot proceed
  ([ADR 0042](0042-automation-of-a-specification.md)).
- **Specification archetypes now refer to workflows and task types.** Installing an archetype also
  installs its workflow and that workflow's agent archetypes. The shipped catalogue revision changed.
- **Editing a workflow affects only new runs.** A started run is finished on the definition it carries
  (ADR 0041).

## Rejected

- **A per-Specification workflow for every Task**, as in the legacy engine. It couples Task types to the
  Specification type.
- **Asking the agent which model to use next.** The decision belongs to deterministic configuration
  and the owner, not to model output.
- **One state file for all Tasks.** Parallel Task worktrees would conflict on every change.
- **Storing derived status, readiness or lanes.** They are projections of position and definition.
