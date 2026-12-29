---
id: reference.api.specification-workflow
type: reference
title: Specification and Task workflow action HTTP API
status: current
scope: specflow
areas: [runtime, server, workflow, security]
tags: [workflow, tasks, openapi]
read_when:
  - implementing a client of the manual Specification or Task workflow actions
  - changing the workflow action projection, a workflow command or its refusal codes
  - rendering Close blockers or the Abandon action
summary: >
  The workflow action projection of a Specification and of a Task, the owner commands start, finish,
  return and abandon, agent step execution (run with agent, check, stop, take over), Confirm and
  Reject of an agent's result, Retry commit, the workflow history, the stable refusal codes with
  their HTTP status, and the blockers of a refused exit.
related:
  - reference.api.openapi
  - reference.api.specflow-specification-operations
  - reference.api.authorization
  - reference.cli.specflow-specification-commands
  - architecture.runtime.agent-step-execution
  - adr.0026-agent-step-execution
---

# Specification and Task workflow API

The `Workflow` group in [OpenAPI](openapi.md) contains action projections and
commands for Specification-level and Task-level workflows.

| Scope                | Operations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Specification        | `GET /api/specs/{specId}/workflow/actions`, `.../history`; `POST .../start`, `.../finish`, `.../return`, `.../reevaluate-wait`, `.../abandon`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Task                 | `GET /api/specs/{specId}/tasks/{taskId}/workflow/actions`, `.../history`; `POST .../start`, `.../finish`, `.../return`                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Agent step execution | Specification and Task: `POST .../workflow/agent-execution`, `GET .../agent-execution/check`, `POST .../agent-execution/stop`, `POST .../agent-execution/take-over`, `GET .../agent-execution/interrupt/check`, `POST .../agent-execution/interrupt`, `GET .../agent-execution/secure/check`, `GET .../agent-execution/secured-work`, `POST .../secured-work/restore`, `.../secured-work/drop`; project: `GET /api/agent-execution/check` (whether a new agent could start now, before Create with an agent; project-wide `spec.create`, as Create's own routes) |
| Agent results        | Specification and Task: `POST .../workflow/confirmation/confirm`, `.../confirmation/reject`, `.../attempt-commit/retry`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Findings             | Specification and Task: `GET .../workflow/findings` (every finding of the run, the closed ones included); `POST .../workflow/findings/decision` (the owner rejects an open finding or accepts its risk); `POST .../workflow/findings/answer` (a person saves or removes their answer in the step they work on)                                                                                                                                                                                                                                                   |

The action projection reports what the caller can do, with current blockers and transition
requirements. Clients must not infer available actions from raw Task state or the workflow
definition. Commands recheck authorization and the current workflow position.

`GET .../workflow/history?configuration=true` adds to each agent attempt what it worked with, as its
start recorded it: `archetype`, `instructions` (hash and text), `profile` (path, hash and text), `sessionPolicy`,
`permissions` (the tool rules and whether they are the archetype's or the default ones), `workMode` and
`effort`. A text that was not committed when the Turn started is not in the record: `textLeftOut: true`
stands in its place. A profile with neither has lost its file. An attempt started before this was recorded has none. `tasks list|inspect --json` prints the
same record, without the profile text, as `hostData.configuration` of the attempt. `changes` lists what
later Turns of the attempt were started with instead (`hostData.configurationChanges` in the CLI).

The Specification projection's `outline` carries `stepCount`, `current`, `next`, `tasksStep` and
`steps`: every declared step in declared order as `{step, title, kind, position}`, where `kind` is
`work` or `wait` and `position` is 1-based in declared order. It has no phase: grouping the steps
(for example around the one wait step) is the client's presentation. The Task projection has no
outline.

Every route is an **owner** action. An agent attempt is started, continued, stopped and taken over
by the owner through the `agent-execution` routes (`features/agent-execution/step-execution/endpoint.ts`),
but the agent's own writes and its finish proposal never use HTTP: they go through the Runtime's
agent broker with the Turn's capability
([agent step execution](../../architecture/runtime/agent-step-execution.md)). The routes are
protected by the configured authentication mode only; with `runtime.authentication.mode: none`
any local process can call them, by the host's choice
([ADR 0026](../../architecture/decisions/0026-agent-step-execution.md#trust-model-and-its-limits)).

For gate evaluation, Task dependencies, replay and refusal semantics, see
[Workflow action projections](../../architecture/workflow/workflow-action-projections.md)
and the [workflow kernel](../../architecture/workflow/workflow-kernel.md); for agent attempts,
confirmation and the attempt commit, [agent attempts](../../architecture/workflow/workflow-agent-attempts.md).
The [workflow UI contract](../../product/specflow/ui/workflow-execution.md)
describes presentation and owner interactions.

Refusal codes and their HTTP status are part of the [OpenAPI](openapi.md) contract. `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` (409) refuses Confirm and Reject of an agent's result while, with Git on, the attempt's own commit has not run or failed (`actions.confirm` and `actions.reject` `unavailable` say which); Retry commit runs it.
