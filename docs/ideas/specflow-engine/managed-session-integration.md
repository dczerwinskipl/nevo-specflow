---
id: ideas.specflow-engine.managed-session-integration
type: architecture
title: Managed Sessions and workflow execution integration
status: draft
scope: specflow
areas: [ai, runtime, workflow, security, testing]
tags: [sessions, turns, admission, handover, crash-recovery]
read_when:
  - driving workflow steps from managed Sessions
  - binding a Session or Turn to a workflow attempt
  - designing batch, handover, rebind or multi-instance behaviour for managed execution
  - letting the owner choose or remember the agent of a workflow step
summary: >
  Open proposals for connecting managed Sessions to the workflow kernel beyond agent step execution:
  unattended continuation, batch and handover, native resume after rebind (S07), multi-instance
  runs, and an owner-chosen agent per step. The attempt association, readiness before dispatch and
  the finish from a Session are implemented (ADR 0026).
related:
  - adr.0026-agent-step-execution
  - architecture.runtime.agent-step-execution
  - ideas.specflow-engine
  - ideas.specflow-engine.execution-scopes
  - ideas.specflow-engine.workspace-binding-lifecycle
  - ideas.specflow-engine.local-actors
  - ideas.specflow-engine.plan-06
  - architecture.ai.canonical-session-turn-work
  - architecture.ai.session-storage-and-lifecycle
  - architecture.runtime.workspace-execution-claims
---

# Managed Sessions ↔ workflow integration

## What exists

Runtime Sessions owns canonical Session/Turn/Work lifecycle, provider invocation, transport,
interactions, streaming and cancellation
([Session/Turn/Work](../../architecture/ai/canonical-session-turn-work.md),
[storage and lifecycle](../../architecture/ai/session-storage-and-lifecycle.md)). Every native agent
process is admitted through an Engine
[workspace execution claim](../../architecture/runtime/workspace-execution-claims.md), scoped to the
checkout it runs in ([ADR 0028](../../architecture/decisions/0028-agent-executions-scoped-to-their-checkout.md)).

Agent step execution (PR #169, [ADR 0026](../../architecture/decisions/0026-agent-step-execution.md))
implemented what this document used to propose for a single step: the attempt association (the agent
actor with its `sessionId` on the attempt, the attempt binding and the Turn binding in its journal),
readiness before dispatch (the Engine start, the ordinary start's rules plus an expected position,
refuses before any provider process runs), the finish from a Session (a proposal through
the Runtime broker, finalized with the claim settlement when the Turn ends), and a return that stops
the Turn and refuses its late finish (plan 06 F13). The authoritative descriptions are
[agent step execution](../../architecture/runtime/agent-step-execution.md) and
[workflow agent attempts](../../architecture/workflow/workflow-agent-attempts.md).

Still open, below: the unattended continuation orchestrator (plan 06 F01), the MCP completion
transport (F02), batches and handover, native resume after a workspace rebind (S07), multi-instance
runs and an owner-chosen agent per step.

## Continuation after a finish

- After a finish, the continuation decision may start the next step in the same or a new Session
  (ADR 0019); the Runtime would record a durable launch intent per `(subject, step, attempt+1)`.
  Today the owner starts the next step (Run with agent); nothing starts it unattended.
- The agent's completion signal also as a product MCP tool (plan 06 F02), with executor identity
  from the Runtime binding, never from tool arguments.

## Batch and handover

- **Batch:** one Session/Turn may own an explicit ordered set of Task attempts, but each Task keeps
  its own workflow identity, gates and evidence. The Engine controls per-Task admission and
  progression and never guesses a 'primary' Task from Session history (plan 06 F12).
- **Handover:** Runtime may create a new Session with predecessor/handoff context on explicit
  request or a declared `session: fresh` continuation. The new Session does not inherit a claim.
- **Cancellation:** cancelling a managed Turn is not proof that every tool side effect stopped; the
  claim stays unsettled while the outcome is ambiguous.

## Workspace rebind and native resume (S07)

Every new Turn resolves the current `workspaceId -> verified root` through the Engine. If the
workspace moved, disappeared or was rebound, the Turn must check provider-native resume
compatibility; never silently reuse the previous native session just because the provider
reference still exists. Today a registry change while a claim is held is already
`EXECUTION_RECOVERY_REQUIRED`.

## Multi-instance runs

The future association is `workflowAttempt -> instance slots -> execution runs -> optional Runtime
Session/Turn`; Sessions are not canonical workflow owners. Slots keep identity across retries, while
invocations have distinct fencing and recovery identity. A terminal Turn does not count as a
contribution. See [multi-instance execution](multi-instance-execution.md).

## Agent per step, chosen by the owner

**Today.** The agent of a step is the `archetype` of that step in the workflow the run is pinned to.
A Task's workflow comes from its task type (`implementation` runs `task-standard`, whose implement
step names `implementer`; `ui-implementation` runs `task-ui`, which names `implementer-ui`). The type
is chosen when the Task is created and does not change, and a Specification's run keeps the task
types its archetype allowed when the run started. In Run with agent the owner can change the
provider, model and effort for one attempt only. The agent itself cannot be changed, and nothing the
owner picks is saved. The Engine can already write a model into an agent archetype file
(`rememberArchetypeModel`), but no Runtime route or UI uses it.

**Gap (dogfood #189).** An Architecture Specification allowed only `implementation`, so its UI Tasks
ran as `implementer` without the frontend rules. The shipped Architecture archetype now also allows
`ui-implementation`. Runs that already started keep their task types, and their Tasks keep their
type.

**Minimal design (not decided).**

1. Run with agent shows the agent as a choice, preselected from the step. The list is the agent
   archetypes the step allows (the step's own `archetype` plus an optional `alternatives` list in the
   workflow step). The start request carries the chosen `archetype`, and the Engine checks it against
   that list.
2. "Remember this choice" in the dialog calls `rememberArchetypeModel` through a Runtime route. The
   provider and model are saved into the agent archetype file, which is project data committed with
   the next definitions commit.
3. A per-step override for the project goes in the workflow definition (the step's `archetype`), not
   in local settings, so every workstation runs the same agent.
4. Changing a Task's type, or a running Specification's allowed task types, is a separate decision.

## Tests

S03 terminal Turn without workflow finish; S04 multi-Task execution scope; S05 handover without
step advance; S07 moved/missing workspace before a new Turn; S08 scoped reads. See the
[test plan](test-plan.md).
