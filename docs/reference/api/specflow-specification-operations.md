---
id: reference.api.specflow-specification-operations
type: reference
title: Specification Create and Close HTTP reference
status: current
scope: specflow
areas: [runtime, server, security]
read_when:
  - integrating the production Create Specification screen
  - changing HTTP Create, Close and Workspace Close schemas
summary: >
  Create and Close operations for Specifications, linked worktrees and workspaces,
  including previews, admission and durable operation inspection.
related:
  - reference.api.specification-documents
  - architecture.runtime.specflow-lifecycle
  - product.specflow.specification-creation
  - reference.configuration.specflow-git-worktrees
  - reference.api.operation-progress
---

# Specification Create and Close API

The HTTP requests, response schemas, error codes and admission headers are defined in
[OpenAPI](openapi.md), tags `Specifications`, `Workspaces` and `Operations`.

## Create

| Operation                                        | Purpose                                                    |
| ------------------------------------------------ | ---------------------------------------------------------- |
| `GET /api/specs/archetypes`                      | Read available Specification archetypes                    |
| `GET /api/specs/create-options`                  | Inspect workspace, branch and Git creation options         |
| `POST /api/specs`                                | Create a Specification or accept an asynchronous operation |
| `GET /api/specs/create/operations/{operationId}` | Inspect the Create outcome                                 |

Create options are advisory; the Engine validates the selected target and permissions again
when creating. See [Create options and admission](../../architecture/runtime/specification-create-options.md),
[Specification lifecycle](../../architecture/runtime/specification-lifecycle.md) and
[Create UI](../../product/specflow/specification-creation.md).
Live progress is available through [SSE](operation-progress.md).

**Create with an agent.** `POST /api/specs` may carry `firstStep` (`run: 'agent'`, `provider`,
optional `model` and `effort`): once the Specification exists the Runtime starts the archetype's
first workflow step with that agent, as the caller (it also needs project-wide `spec.manage`). The
first step comes from `GET /api/specs/archetypes` (`archetypes[].firstStep`: `id`, `title`, `agent`);
a step only the owner can do is refused with 400 `CREATE_OPERATION_INVALID`. The operation stays
`in-progress` (step `starting-agent`) until the start is settled; the completed result then carries
`firstStep` (`started` with `sessionId` and `attemptId`, or `not-started` with `code`, `detail` (the reason in words), `at` and, for a refusal about the agent or the checkout, `agent`).
The intent is stored with the operation and resumed after a Runtime restart; a retry must carry the
same intent (409 `CREATE_CONFLICT`). The agents to choose from are read before Create with
`GET /api/session-providers` without a context (authorized as a standalone Session start, not as
Manage of the new Specification). See [ADR 0026, D22](../../architecture/decisions/0026-agent-step-execution.md#d22--create-can-start-the-first-step-with-an-agent-supersedes-dogfood-d5).

## Close

Specification, worktree and workspace closure have distinct effects and authorization.

| Operation family                      | Scope                                                          |
| ------------------------------------- | -------------------------------------------------------------- |
| `/api/specs/{specId}/close`           | Archive one Specification, optionally integrate its branch     |
| `/api/specs/{specId}/worktree/close`  | Close the linked worktree                                      |
| `/api/workspaces/{workspaceId}/close` | Close a complete workspace, including its bound Specifications |

Each family has a `/preview` read and an operation-inspection route.
A Specification Close preview names the agents' set-aside work that blocks it (`setAsideWork`, ADR
0037): a Close never deletes set-aside work, and while any exists (or a set-aside ref no attempt
record names) the Close refuses `CLOSE_SET_ASIDE_WORK` (409, with `setAsideWork`) and changes
nothing; restore or drop it first. The preview also names the discarded work the Close deletes
(`securedWork`); the Close body confirms it (`securedWork`: each `ref` with its `sha`), and the Engine
refuses `CLOSE_SECURED_WORK_CHANGED` and deletes nothing unless the work is exactly that.
While the Close is in progress, Drop and Restore of that work are refused
(`WORKFLOW_SPECIFICATION_BUSY`); a deletion that fails keeps the Close in progress
(`CLOSE_SECURED_WORK_DELETION_FAILED`, 503) instead of completing it.
Specification Close also exposes `/occupancy`.

`GET /api/specs/{specId}/close/pending` names the unfinished Close of a Specification, and
`POST .../close/operations/{operationId}/resume` of each family continues one. `cleanup-pending` is a
successful Close (200) whose worktree is still on disk. A Close with `reason: "archived-not-merged"` is
continued with a new Worktree Close instead, after a branch update when the merge conflicts
([continuing a Close](../../architecture/runtime/specification-close-admission.md#continuing-a-close)).

In a project that merges its branches through pull requests, a Specification Close first needs the branch
merged on the remote. Until then it is refused with `CLOSE_PREFLIGHT` (422), and `notIntegrated` names the
one thing to do. Its `changeRequest`, like `mergedRequest` in the preview, is there only for a caller with
`repository.view`. Then SpecFlow opens a pull request with nothing but the archive, waits for the checks and
rules of the repository, merges it, brings the merge into the local integration branch and removes the
worktree. The preview says so with `via: "pull-request"`.

- `worktree.remove` of the preview lists what is deleted with the worktree. An entry with `buildOutput` is a
  folder in `.nevo/local/scratch/` of which only build output is deleted: `count` files and folders that match `names`
  ([files of the worktree](../../architecture/runtime/specification-close-admission.md#files-of-the-worktree)).
- The Close answers 202 while it waits, and the Runtime that has the project goes on with it: it looks
  about once a minute, also after a restart, and never before `standing.retryAt`. While the pull request has
  no check, `firstCheckUntil` says until when it waits for the first one, and it looks again exactly then.
  Before each write it checks that the person who started the Close still may.
- `closing` says how it stands: its `step`, what it waits for (`standing`), and `closedAt` once the
  integration branch has the archive. It is in the answers of Close, in the Specifications list, in the
  workspace view and in `GET /api/specs/{specId}/closing`, which needs only `spec.view`. The pull request
  is there only for a caller with `repository.view`. File names and the output of a refused push are in
  `obstacle` of the answers that need the permission to close.
- A pull request of the branch that is still open although all of its work is merged is closed after the
  archive. The preview names it as `openChangeRequest`. `branchChangeRequest` has its `outcome`
  ([values](../../architecture/runtime/specification-close-through-pull-request.md#the-open-pull-request-of-the-branch)):
  in `closing`, then in the result of the Close and in the workspace view. All of them need
  `repository.view`.
- From `closedAt` on the Specification is closed: the list has it in `archive`, and the Close answers 200
  with `main-pending` or `cleanup-pending` while the last steps go on.
- `POST .../close/operations/{operationId}/resume` looks now. Whoever calls it becomes the person the
  Close is for. `files` of that request is used only when the worktree is removed next; otherwise the
  answer has `filesNotUsed`.
- `POST .../close/operations/{operationId}/cancel` closes the pull request and leaves the Specification
  open: 200 `cancelled`, or 202 while the host has not confirmed it. Once the merge was asked for it is
  refused with `CLOSE_ALREADY_MERGING` (409).

See [Close admission and refusals](../../architecture/runtime/specification-close-admission.md)
for blockers and required confirmation,
[Close through a pull request](../../architecture/runtime/specification-close-through-pull-request.md)
for its stages and what each `standing` waits for, and
[Specification lifecycle](../../architecture/runtime/specification-lifecycle.md)
for Git effects, journal recovery and rebind guarantees.
