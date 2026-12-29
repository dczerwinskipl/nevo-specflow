---
id: architecture.runtime.workspace-execution-claims
type: architecture
title: Workspace execution claims
status: current
scope: specflow
areas: [runtime, ai, security]
tags: [engine, claims, journal, recovery, sessions, admission, crash-safety]
read_when:
  - changing how a managed Turn is admitted, dispatched or settled against the Engine
  - adding an Engine operation that must exclude or wait for a running agent
  - diagnosing TURN_CONFLICT or SESSION_RECOVERY_REQUIRED from a Turn start or reconcile
  - designing writer admission for workflow steps or external CLI agents
summary: >
  The Engine journal that admits every native agent execution as a writer claim on the checkout it
  runs in: the intent, the phases admitted, dispatched, unknown and settled, settlement only on a
  proven not-dispatched or native-result receipt, the checkout resource that excludes a second
  agent, a Close and the Create, document, manual-commit and workflow writes of that checkout while
  agents in other checkouts run concurrently, the project's limit of agents at once, the owned-claim
  admission of an agent Turn's own writes and of its finalize, the archive move, the crash windows,
  and how Runtime maps the errors.
related:
  - architecture.runtime.specflow-engine
  - architecture.runtime.agent-step-execution
  - adr.0026-agent-step-execution
  - adr.0028-agent-executions-scoped-to-their-checkout
  - adr.0047-one-rule-for-an-unfinished-git-operation
  - architecture.ai.session-storage-and-lifecycle
  - architecture.runtime.specflow-lifecycle
  - engineering.shared.specflow-git-recovery
  - reference.api.sessions
---

# Workspace execution claims

A native agent process (Claude, Codex, Antigravity) runs CLI tools in one checkout of the
repository. The Engine cannot see those writes. Before Runtime starts such a process, the Engine
records a **workspace execution claim** on that checkout. The claim keeps every other Engine writer
out of the checkout until the process is proven stopped; agents in other checkouts (another
Specification's worktree) run at the same time
([ADR 0028](../decisions/0028-agent-executions-scoped-to-their-checkout.md)).

Code: `packages/specflow-engine/src/execution/` (`model.ts`, `journal.ts`, `operations.ts`,
`inspection.ts`). The Runtime adapter is
`packages/specflow-runtime/src/features/sessions/effects/engine.ts`, called by
`sessions/lifecycle/managed-invocation.ts`.

## The journal is the claim

There is no separate reservation store. One JSON record per execution is the claim:

| Field                                              | Meaning                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intent {operationId, ownerId, binding, attempt?}` | `operationId` is the Runtime invocation id (a UUID, also the file name); `ownerId` the Session id; `binding` a sha256 of the Session, request, provider selection and workspace identity; `attempt {attemptId}` the agent attempt the Turn belongs to (agent step execution), absent for any other Turn. |
| `projectId`, `gitInstanceId`                       | The Project Home the claim belongs to. A record of another project is corrupt.                                                                                                                                                                                                                           |
| `workspace {workspaceId, root, instanceId?}`       | The workspace incarnation the execution runs in: the Engine's own checkout, or a registered workspace named at admission (a Specification's worktree).                                                                                                                                                   |
| `registryRevision`                                 | The workspace registry revision at admission (informational: transitions check the claim's own workspace and binding, not the revision).                                                                                                                                                                 |
| `resources`                                        | Exactly one: `checkout:<workspaceId>` of the claimed workspace. A claim recorded before ADR 0028 holds `project-write:<projectId>` and is still honoured as project-wide until it settles.                                                                                                               |
| `phase`                                            | `admitted`, `dispatched`, `unknown` or `settled`.                                                                                                                                                                                                                                                        |
| `settlement`                                       | Present exactly when `settled`: `not-dispatched`, or `native-result` with a receipt.                                                                                                                                                                                                                     |

Location: `<stateRoot>/engine/operations/external-execution/<operationId>.json`; settled records move
to `external-execution/settled/`. The directories MUST be plain directories (no symlink or junction,
`realpath` equal to the path) and a record MUST be a regular file of at most 64 KiB. Every read
validates the record against its schema and the current Project Home; anything else fails with
`EXECUTION_CORRUPT`.

## Phases

```text
admit ─▶ admitted ──mark dispatched──▶ dispatched ──settle(native-result)──▶ settled
            │                              │                                   ▲
            │                              └──mark unknown──▶ unknown ─────────┘ settle(native-result)
            └──abandon──▶ settled(not-dispatched)
```

- **Admit** (`admitWorkspaceExecution`) runs under the project control lock. The claimed workspace
  is the Engine's own checkout, or the registered workspace named by `{workspaceId}` (a
  Specification's worktree, verified on disk and in Git first); every later transition names the same
  workspace. With `{specId}`, admission also requires that the Specification is still bound to the
  claimed workspace (its binding, else the primary checkout), so a rebind after the caller resolved
  the workspace is never claimed. Runtime compares the claimed root with the execution folder before
  any write driver starts, and abandons a mismatching claim as never dispatched. It checks, in the lock section, that the workspace incarnation in the registry is still the
  claimed one and the Specification still bound to it, and that no other claim conflicts (below),
  then publishes `admitted`. Other registry changes since the caller read it (a Create or Close in
  another checkout) do not refuse it. A
  retry with the same `operationId` returns the existing record when intent and workspace are equal,
  and fails with `EXECUTION_CONFLICT` otherwise.
- **Dispatched** (`markWorkspaceExecutionDispatched`) is allowed only from `admitted`. Runtime marks
  it right after the provider process's native-stop evidence is durable on the Turn (on Windows
  before any provider code runs) and MUST await it before any input crosses the dispatch barrier. A
  record that is still `admitted` therefore proves that no provider process of the invocation
  received input, and a `dispatched` claim always has a recorded process to prove stopped. A
  recorded process that may still run keeps even an `admitted` claim held.
- **Unknown** (`markWorkspaceExecutionUnknown`) records that the process or its outcome cannot be
  verified (lost process, forced stop, contradicting facts). It is allowed from any unsettled phase.
- **Abandon** (`abandonWorkspaceExecutionAdmission`) settles `admitted` as `not-dispatched`. From any
  other phase it fails with `EXECUTION_RECOVERY_REQUIRED`: a possibly dispatched execution needs a
  receipt.
- **Settle** (`settleWorkspaceExecution`) needs a receipt `{invocationId, process: 'stopped',
outcome}` whose `invocationId` is the claim's `operationId`, and is allowed from `dispatched` or
  `unknown`. Settling `admitted` with a native result, or settling again with a different receipt, is
  `EXECUTION_CONFLICT`. A repeat with the same receipt returns the record unchanged.

Every transition after admission re-reads the record under the control lock and requires the same
intent and workspace, the same incarnation of the claimed workspace in the registry and, for a claim
admitted for a Specification, the same binding of that Specification. A rebind or a new incarnation
of the claimed workspace while the claim is held is `EXECUTION_RECOVERY_REQUIRED`: it is never
silently accepted. Changes of the registry that do not touch the claimed workspace (a Create of a
new worktree, a Close of another checkout, both admitted while agents run elsewhere) do not concern
the claim.

**A claim settles only on proof.** The two receipts are the only ways out: the native-process
boundary was never crossed, or the process owner proved the process stopped with a result. Time,
process exit codes, a missing record or an operator assertion are not proof. There is no HTTP or CLI
operation that forces a claim to succeed or fail; `settleWorkspaceExecution` is a trusted Runtime
boundary. A claim neither receipt can settle (no recorded process evidence) is left to the
[administrative recovery procedure](../../engineering/shared/session-recovery.md#administrative-recovery).

## The checkout is the claim

The resource is `checkout:<workspaceId>`, the exclusive claim of the checkout the agent runs in (its
working tree, index and checked-out branch). Since
[ADR 0028](../decisions/0028-agent-executions-scoped-to-their-checkout.md) it is no longer
project-wide: a Specification in its own worktree is its own scope, so agents of different
Specifications run concurrently. Specifications that share a checkout (the primary checkout, or a
linked worktree with several occupants) share the scope, and the Tasks of one Specification always
share its checkout, so they stay serial.

`checkout:` overlaps `checkout-scoped:` of the same workspace (`specs/durable/claims.ts`), and the
shared admission check (`assertSharedResourcesAvailable` in `specs/coordination/resources.ts`)
checks unsettled execution claims by overlap like every other claim. While a claim on checkout W is
unsettled:

- a second agent execution in W, a Close of W or of a Specification bound to W, a Create, document
  change or manual commit into W, and every workflow write of a Specification bound to W are
  refused with `RESOURCE_CONFLICT` (wording below);
- the same writes in any other checkout, and Creates of new worktrees, are admitted;
- a project-wide write (the definitions install, an archetype model edit: no scope) is refused while
  any agent works anywhere;
- an execution in W is not admitted while an unfinished Create, Close, document change or manual
  commit holds W. When it is a document change, whose automatic commit may still be queued, the Runtime
  has the queue commit it, waits up to 15 seconds and asks once more (`features/sessions/effects`).

**An unfinished Git operation.** Before any conflict is looked for, and in the same control-lock section,
admission refuses a checkout in the middle of a merge, rebase, cherry-pick or revert with
`EXECUTION_GIT_OPERATION_IN_PROGRESS` ([ADR 0047](../decisions/0047-one-rule-for-an-unfinished-git-operation.md)).
Nothing is claimed. Only the resolver of SpecFlow's own branch update is admitted. A Turn that a crash left
without a record is admitted with `startsNoAgent`, only to be abandoned, so it settles during an operation
too.

The `SharedResourceError` names the claim it met (`holder`: its kind and operation id, and for an
execution its `ownerId`, the Session). Callers word the refusal from it, never from the resource
alone: a document change and a manual commit refused by an execution claim are `SPEC_BUSY` with
`details.cause: agent-turn` and a message that names the Session; a workflow write is
`WORKFLOW_SPECIFICATION_BUSY` with the same `details.cause` and the Session as `details.sessionId`
(below); Create and Close keep their own codes with the same message. A claim in phase
`unknown` belongs to a Turn that has already ended without a verified outcome: its refusal is
`agent-turn-unknown` and says to resolve the Session (Check outcome, or its recovery) instead of
waiting for the Turn. This includes the
Engine commands the agent runs inside its own Turn (`tasks create`, `tasks edit`): without an owned
execution (below) they are refused until the Turn ends.

**Why the checkout, not less or more.** The scope is what two writers would corrupt together: one
working tree, one index (`index.lock` is per worktree), one branch checked out (Git refuses the same
branch in two worktrees). A Task-level scope inside one checkout would mix two agents' changes in
one dirty set, so the attempt commit could no longer attribute them; the project-wide scope only
serialised work that shares nothing. What the worktrees of one repository do share is safe for
concurrent writers without SpecFlow: the object store (objects are written atomically under their
content names), each branch's ref (its own `<ref>.lock`), `packed-refs` (locked only to delete or
pack refs) and `gc --auto` (its own `gc.pid` lock). The Engine's state shared by every checkout
(the registry, the journals and the ledger under the Project Home) is still written only under the
short project control lock.

**Containment is cooperative.** The native agent keeps the OS user's access and could, against its
brief, write in another checkout. That was true under the project-wide claim too: the claim never
contained the agent, it kept other Engine writers out. A stray write is detected, not prevented:
the other checkout's next agent start refuses its dirty baseline, its next finish judges its real
dirty set, and the owner sees it before committing. A sandbox remains future work (plan 06 F08,
[execution scopes](../../ideas/specflow-engine/execution-scopes-and-recovery.md)).

**The project's limit of agents at once.** Each execution runs a native provider process. The
project limits how many run at once (`sessions.maxConcurrentAgents`, project policy, 1 to 16,
default 3; [configuration](configuration.md)). Admission counts the claims `admitted` or
`dispatched` in the same control-lock section and refuses a new one at the limit with
`EXECUTION_LIMIT`; a claim in `unknown` does not count (its Turn has ended; it still holds its
checkout). A conflict on the checkout is reported before the limit. The limit is about workstation
resources, not safety: two agents never share a checkout whatever it says. A claim a crash left
`admitted` or `dispatched` keeps its slot until its Session is recovered; agent step execution's
`agent-limit` explanation counts such claims (the ones this Runtime does not run) and says so.

**The shared Git directory.** A write Turn's agent runs no automatic Git housekeeping: its provider
process gets `gc.auto=0` and `maintenance.auto=false` as `GIT_CONFIG_*` environment (only its own
process tree; no repository config changes), so its `git commit` never repacks refs under another
checkout's Engine operation. A Close waits, bounded, for the ref locks its publication needs
(`version-control/git/ref-locks.ts`) and is refused with `CLOSE_CONFLICT` naming the lock when they
stay held, before it records anything (ADR 0028, decision 7).

A mode without workspace write (a read-only Turn) takes no claim. Close still MUST NOT remove the
checkout such a Turn works in; it asks the host's checkout quiescence instead (the owning Runtime's
Turns, or the Session store's owner record from any other process), see
[Specification lifecycle](specification-worktree-integration.md#safe-integration-rebind-and-disposal).

**Workflow writes (F05).** Every change of the workflow execution store (start, finish, return,
wait re-evaluation, abandon, Task create, edit, removal and status, and the roll-forward of a
pending change), every archetype edit and the definitions install (`definitions install`) is
admitted against the execution claims under the project control lock before anything is written,
with Git on or off. A write of a Specification's state (the store, the agent attempt's journal) is
scoped to the checkout the Specification is bound to (`specificationWriteScope`): only an agent
there refuses it. The archetype edit and the definitions install are project-wide: any agent
refuses them (`workflow/write-admission.ts`; the store applies it in
`workflow/state/claim-guard.ts`, wired in `workflow/composition.ts`). The Runtime routes, the
offline owner CLI (`local:<os-user>`) and every other host are refused alike, with
`WORKFLOW_SPECIFICATION_BUSY` (HTTP 409); reads stay available. The store checks at `apply`, after
the operation planned its change: a request that is invalid anyway is refused with its validation
error first, and only a valid one meets the busy refusal. Nothing is written in either case. With
Git on, the commit admission of the workflow state checks the claims as well; its other refusals
(a protected branch, Git unavailable, too many uncommitted paths) answer `WORKFLOW_COMMIT_REFUSED`
(HTTP 409) with the document code in `details.commit`.

**Owned execution (D11).** A trusted host names, in-process and never from a request, the execution
claim a write belongs to (`ownedExecution: {operationId}` of `openWorkflow` and of the document
write options). That claim is then the caller's own, in one of two forms (`OwnedExecutionClaim` in
`specs/durable/claims.ts`); every other unsettled claim still refuses the write.

`ownedExecution` is not an authenticator: the operation id is in the claim journal, which any
process of the same OS user can read. A host MUST take it only from an identity it verified
itself; the Runtime broker takes it only from a verified invocation capability, never from what a
client sends ([agent step execution](agent-step-execution.md#broker)). An owned document write
records the agent actor and the execution on its journal, so the ledger entries it leaves name the
Turn as their author.

| Form       | Admitted phases of the named claim      | Who uses it                                                         |
| ---------- | --------------------------------------- | ------------------------------------------------------------------- |
| `turn`     | `dispatched` only                       | the writes of a running Turn (the broker); hosts get only this form |
| `finalize` | any unsettled phase, `unknown` included | the Engine's own finalize section of an agent attempt, nothing else |

**Admission of an agent attempt Turn.** A claim whose intent names an `attempt` is admitted only
while that attempt is still the active attempt of its run, has not ended, was not returned or taken
over, and the Turn is its last bound Turn (`assertAgentTurnAdmissible`, judged inside the admission's
lock section); a Take over or Return that landed after the Turn was bound refuses it here, before
any process exists. Such a claim settles only through the attempt's finalize: the Runtime's
settlement of a claim with an `attempt` calls `finalizeAgentAttempt` (also from startup recovery and
reconcile), never the bare settlement. A claim abandoned as never dispatched runs no finalize; what
an owner action left waiting on the attempt is applied then (`settleAbandonedAgentTurn`).

**Finalize of an agent attempt.** `finalizeAgentAttempt` (`workflow/agent/finalize/`) takes the
project control lock once and, admitted with the `finalize` form of the ended Turn's claim, publishes
the step state (the proposal's finish, or the owner's recorded return), then records the attempt's
journal (outcome, the Turn's dirty set, pending post actions), then settles the claim with
`settleWorkspaceExecutionInSection`, the lock-held form of the settlement that refuses to run
without the lock and never takes it. The control lock is not re-entrant, so no part of the section
calls an operation that locks. Post actions run after the section is released; recovery runs the
same finalize again with the same native-stop evidence, and resumes post actions of a finalized
attempt only once its claim is settled. Before anything is published the finalize refuses, and the
claim stays held, when the claim was never dispatched or was settled with another receipt, and
while a document change of that Turn is still being written (`WORKFLOW_SPECIFICATION_BUSY`,
`write-in-progress`). A transient refusal (busy, source unavailable) also leaves the claim held; a
refusal of the proposal itself is recorded and the claim settles. A post action that fails stays
`failed` in the journal for the owner's retry; recovery does not retry it by itself.

## Publication and archive

`publishExecutionJournal` writes the record atomically (stage file and rename), reads it back and
compares it with what was written; a mismatch is `EXECUTION_RECOVERY_REQUIRED`. A `settled` record is
then renamed into `settled/` and both directories are synced. Reads look in the active directory
first and then in the archive, so an exact replay works from either location. An archived record
that is not settled, or an archived record that differs from the one being archived, is
`EXECUTION_CORRUPT`. Admission lists only the active directory and skips settled records and stage
files.

## Crash windows

| Crash or failure                                    | State left                        | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime stored the Turn, Engine admission never ran | No record                         | Reconcile admits the same intent under the Engine lock (revalidating workspace and conflicts), then abandons it as `not-dispatched`. A missing record alone never ends a Turn.                                                                                                                                                                                                                                                                                                                                                                            |
| After `admitted`, before `dispatched`               | `admitted`                        | No input was dispatched (installation discovery, a launch without recorded evidence, or a crash between the evidence commit and the dispatch mark): abandon to `not-dispatched` on the spot or on reconcile. When the Turn already recorded its process, only once that process is proven stopped; until then the claim stays held.                                                                                                                                                                                                                       |
| After `dispatched`, without a verified result       | `dispatched` or `unknown`         | The process may have written. The claim blocks the project until a `native-result` receipt exists. When the Turn recorded its provider's native-stop evidence and no process of that identity remains, startup recovery or reconcile settles the claim with the receipt `{process: 'stopped', outcome: 'interrupted'}`, then the Turn. Without that evidence (a live process, an OS answer that cannot be established, or a Turn recorded before Runtime kept the identity) reconcile returns no evidence and the Turn stays `SESSION_RECOVERY_REQUIRED`. |
| After the settled write, before the archive rename  | `settled` in the active directory | Harmless: the record stays where it is, admission skips settled records, and reads and an exact replay find it.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Read-back of a publication differs                  | Unverified record                 | `EXECUTION_RECOVERY_REQUIRED`; the next transition re-reads the same claim.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Errors and the Runtime mapping

| Engine code                           | Cause                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EXECUTION_CONFLICT`                  | Invalid intent, identity or workspace changed for the same `operationId`, receipt of another invocation, native result for an undispatched claim, changed receipt. |
| `EXECUTION_CORRUPT`                   | Record or directory fails validation, archived record not settled or different.                                                                                    |
| `EXECUTION_RECOVERY_REQUIRED`         | Missing admission, registry changed while held, phase does not allow the step, unverified publication, receipt without positive evidence.                          |
| `RESOURCE_CONFLICT`                   | Admission found another unfinished writer of the checkout (from the shared resource check).                                                                        |
| `EXECUTION_GIT_OPERATION_IN_PROGRESS` | The checkout is in the middle of a Git operation (`operation` names it); nothing was claimed.                                                                      |
| `EXECUTION_LIMIT`                     | As many executions as the project allows at once are running (`sessions.maxConcurrentAgents`); nothing was claimed.                                                |

Runtime (`createEngineSessionEffects`) maps `RESOURCE_CONFLICT` to `TURN_CONFLICT` ("an unfinished
writer of this checkout prevents agent execution") and `EXECUTION_LIMIT` to `TURN_CONFLICT` with
`reason: agent-limit` and the Engine's sentence (how many agents work, the limit and its key).
`EXECUTION_GIT_OPERATION_IN_PROGRESS` becomes `TURN_CONFLICT` with `reason: git-operation-in-progress`. A
Turn refused this way before its driver was invoked finishes `failed` as `not-dispatched`, with
`TURN_CONFLICT` (and the reason) on its outcome entry so the UI says why and what to do. Agent step
execution explains all three before the start (`checkout-busy`, `agent-limit`, `git-operation-in-progress`). Two more admission
failures prove that no claim was published and are refused the same way: `CONTROL_LOCK_BUSY`
(thrown before the admission's lock section runs) as `TURN_CONFLICT` with `reason: project-busy`,
and `EXECUTION_CONFLICT` (workspace unavailable, incarnation or Specification binding changed,
checked before publication) with `reason: execution-workspace-unavailable`. The workflow's checks before
publication are refused so too: a saved answer (`saved-answer`) and a record that does not read
(`WORKFLOW_STATE_CORRUPT`, `workflow-record-unreadable`, with a notice in the Turn). Every other Engine
error maps to `SESSION_RECOVERY_REQUIRED`, which keeps the Engine's code and message as the error's
`cause` for the Runtime's log (never in the client's error details); only admission maps
these, never dispatch, abandon or settlement.
Admission also refuses with `SESSION_RECOVERY_REQUIRED` when the Turn's workspace root or identity
hash is not the Engine's workspace, or when the claim is already past `admitted`.

The Turn reconcile endpoint (reference.api.sessions) reads the claim and turns only a `not-dispatched`
or `native-result` settlement into a Turn outcome.

## Inspection

`inspectWorkspaceExecution(operationId)` reads one claim from either location, after verifying the
Project Home on disk, so diagnostics work even when the execution's workspace is gone.
`listUnsettledWorkspaceExecutions` pages unsettled claims by `operationId` (default 40, at most 100).
Both are read-only diagnostics, never a fencing proof for release or dispatch. They are not exposed
over HTTP or the CLI yet; an operator inspect, release and takeover protocol is a proposal in
[execution scopes and recovery](../../ideas/specflow-engine/execution-scopes-and-recovery.md).
