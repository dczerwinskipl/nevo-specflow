---
id: architecture.runtime.document-commit-policy
type: architecture
title: Document commit policy, ledger and workflow-state commits
status: current
scope: specflow
areas: [runtime, workflow, server]
read_when:
  - changing git.commits.auto.documents, manual commit or the uncommitted ledger
  - reviewing workflow state commits and Close flush behavior
summary: >-
  Engine commit policy, manual commit selection, uncommitted ledger and workflow execution store commit boundaries.
related:
  - architecture.runtime.specification-documents
  - architecture.runtime.document-write-and-commit-queue
  - adr.0018-engine-commit-policy-and-manual-commit
  - adr.0026-agent-step-execution
  - architecture.workflow.workflow-kernel
---

# Document commit policy and execution writes

## Commit policy, the uncommitted-changes ledger and manual commit

Governing decision: [ADR 0018](../decisions/0018-engine-commit-policy-and-manual-commit.md). Git push/publishing is outside this commit policy.

### Policy configuration

**Policy.** `git.commits.auto.documents` (committed `.nevo/config.yaml`, overridable in `.nevo/local/config.yaml`, default
`false`: nothing is committed automatically unless the configuration enables it, and there is no per-request override; the closed key set grows with each capability that adopts it). The Create scaffold commit and the commits of
`init` and `definitions install` are never governed by it. The effective mode is pinned in each operation's journal at
admission; a change affects new operations only (a non-empty queue drains normally; a non-empty ledger is never
committed silently).

#### Parsing, admission and journal mode

`parseCommitsPolicy` accepts `auto` (a closed set of boolean capability keys, `documents`);
`parseGitWorktreePolicy` reads the local `git.commits.auto` (the only local `git.commits` key) and `effectiveAutoCommit`
returns the value with its source (`project`, `local`, `default`); an invalid value or an unknown key is
`GIT_POLICY_INVALID`, also while Git is disabled (the setting is then inert: nothing is committed, writes complete
`not-applicable`).

The mode is pinned in the journal as `commitMode` (`auto` with the pinned `commit.branch`, or `manual`
without a commit; absent while Git is disabled). Manual-mode and queued operations never share a path state: the ledger holds
the first, the queue the second.

The reservation counts the ledger's paths plus the ones of manual writers still in
flight and refuses the 201st distinct path with `DOCUMENT_UNCOMMITTED_LIMIT` before anything is written. History files
(run history entries and agent notes) are recorded in the ledger like every other path, but they do not count
(`exceedsLedgerLimit`): the history has no total limit. The journal stage
`abandoned` does not exist as a stage or a commit state (`completed` with outcome `uncommitted`, state `uncommitted`).

### Auto-commit disabled

**Auto-commit off.** The write is the Git-disabled path with Git present: admission without the commit `preflight`, files
written at once, no queue, the operation completes `uncommitted` (reason `auto-commit-off`) in the same control-lock
section that upserts the ledger; its claim is released and its journal moves to `settled/`.

### Uncommitted ledger

**The ledger** (generic, `specs/durable/ledger/`): one durable record per checkout and owner (`specification`,
`definitions`, later `task`, `review`) of the paths the Engine changed and did not commit, each with the post-image
sha256 (or `absent`), the producing operation ids (at most 50 kept) and the pinned branch. `abandon` writes the same
entries. It holds no claim.

A record is `engine/operations/ledger/<workspaceId>/<owner>.json`, published by atomic rename
under the control lock and read lock-free; entries are `{ path, postSha256 | null, operationIds, operationCount,
recordedAt, reason, executions?, authors? }` and the record pins `branch`, `head` and `workspaceRoot`.
A record file is at most 64 MiB, a guard against a damaged file.

**Authors** (agent step execution, [ADR 0026](../decisions/0026-agent-step-execution.md)): `executions`
names, for the kept operation ids an agent Turn made, that Turn's execution claim; `authors` is who
made every operation of the path, merged on each record and never truncated: the agent Turns
(`executions`, at most 100 distinct, one more makes the entry `unattributed`) and `unattributed`
when any operation was made without one (an owner, a tool). The attempt commit selects by
`authors`, so a file with more than 50 saves of an agent still commits; a record written before the
field existed derives it from the kept operations (`ledgerAuthorsOf`).

It is pruned when entries equal `HEAD`
(after a queued batch commits, a flush, a hand commit seen by the 30-second sweep, a manual commit or the Close flush): the
read-only effective-set read runs outside the lock and an entry is removed only if it is still the one judged.

It is the only source of what a manual commit may include. Its revision is
the sha256 of the sorted `path:postSha256` list.

### Manual commit admission

Manual commit shares the queued commit port, checkout-scoped claim, lease and durable journal. It commits **only** uncommitted ledger paths, never arbitrary worktree changes (`git commit -a` is not equivalent).

- **Scope:** `specification`, `definitions` or `all`, optionally narrowed to a subset **closed under operation IDs**. When an entry has forgotten its oldest operation IDs, closure cannot be proven: only the whole scope commits, and any smaller subset (an automatic owner commit of workflow state included) is refused `MANUAL_COMMIT_SUBSET_INVALID`, cause `closure-unprovable`, never widened to the scope. The message names the files that forgot operations and how to commit all uncommitted files of that scope together (the Specification's, the definitions', or both for `all`).
- **Effective paths:** selected ledger entries differing from `HEAD`. A changed branch, modified post-image or mismatched ledger revision refuses the whole request (`MANUAL_COMMIT_CONFLICT`).
- **Message:** validated/sanitized user text plus Engine trailers; author follows ADR 0013.

#### Manual commit journal and lease

- Durable payload contains ledger snapshot and message (16 KiB). Stages: `reserved`, `committing`, `completed` (`committed`/`nothing-to-commit`), `failed` (no effect), `recovery-required`.
- The **same checkout lease** excludes manual commits from queue batches. The checkout claim and selected paths remain held until journal completion; colliding writes return `SPEC_BUSY`.

#### Admission and reservation

1. Require Git, flush queue to rest and a nonempty ledger.
2. Verify `ledgerRevision`, subset closure, no selected path held by a waiting agent attempt commit
   (see [Agent writes](#agent-writes)), pinned branch, Git preflight and unchanged post-images.
3. Under control lock, reread the ledger; replan if it moved, judge the attempt holds again, then
   reserve the claim and journal.

#### Execution

1. Acquire lease; journal `parentHead` and executor.
2. Commit the effective path set from the recorded post-images ([ADR 0013, point 9](../decisions/0013-engine-owned-commits-and-protected-branches.md)), with the sanitized message and the `Nevo-Operation` trailer. The journal records the ID of the commit before the branch moves. A file edited since the check stays an uncommitted change.
3. Prune only reserved ledger entries, complete journal and release lease.

A branch or a file that changed during step 2 starts the attempt again with every check, at most three times.

#### Replay and recovery

- A recorded commit that is on the branch of the journal completes the operation. Any other stop starts it again from the files: a file edited or discarded since is never committed.
- If a Git process may still run or the repository cannot be read, require `recover`; do not blindly retry.
- Valid transitions: `reserved` → `committing`/`failed`; `committing` → itself (new executor), `completed`/`failed`/`recovery-required`; `recovery-required` → `committing` (resume), `completed` (adopt) or `failed` (abandon).

### Agent writes

A document write of an agent Turn arrives through the Runtime broker as the Turn's
owned execution ([agent step execution](agent-step-execution.md)) and is an ordinary document
operation: same admission, journal, commit policy and ledger, with the agent actor and the Turn
recorded. It is refused (`foreign-uncommitted`, "commit it first") when a planned path's uncommitted
ledger entry holds an operation of another author (made without an execution, or by an execution
that is neither a Turn of the same agent attempt nor, for a Turn without an attempt, of the same
Session), and when the checkout's ledgers or the claims they name cannot be read in full. So no path
mixes two authors' uncommitted changes, and the attempt commit never has to take another author's.

The reverse holds too. While a finished agent attempt's own commit is pending or failed (Git on), a
document write not made under one of that attempt's Turns to a path its commit takes (the
attempt's ledger entries, mixed ones included, and its declared paths) is refused in the same
reservation, before anything is written or queued: `DOCUMENT_COMMITS_PENDING`, `cause:
attempt-commit`, with `paths` and the attempt named in the message. That covers the owner's save,
create (when the attempt changed `specification.yaml`), rename (either path), move, delete and Task
document edits. Other paths stay writable. The tree reports the attempt (`attemptCommit`) and marks
the held paths' actions unavailable (`attempt-commit`). When the attempt journals or the ledger
cannot be read, every write is refused `COMMIT_BLOCKED` (`blockedBy: attempt-record-unreadable`).
So with automatic commits on, no owner commit queued meanwhile takes the agent's file, and the
attempt commit's retry is never raced by one.

The manual commit applies the same holds: a selection (Specification or Workspace scope, the owner's
`commit-execution-state` included) that contains a path a waiting attempt commit takes is refused at
its admission and again under the control lock of its reservation, with the same
`DOCUMENT_COMMITS_PENDING`, `cause: attempt-commit` (`COMMIT_BLOCKED` when the holds cannot be
read). The only commit exempt is that attempt's own attempt commit, proven by an in-process
authority the attempt commit runner mints for that one attempt (`mintAttemptCommitAuthority`); no
transport can carry it and it exempts no other attempt's hold. So a Retry always holds all of the
agent's work.

**One source of truth.** Which uncommitted paths finished agent attempts hold, and which operation
may take them, is one query of the workflow (`readAttemptCommitHolds`,
`workflow/agent/finalize/attempt-commit/holds.ts`), supplied through the opened Engine as
`attemptCommitHolds(workspaceId)` and always keyed by the checkout of the Specification acted on
(never the checkout the Engine was opened on). It returns, per waiting attempt (commit pending or
failed), the paths its commit takes (its ledger entries, mixed ones included, and its declared
files) and the Turns whose writes are its own, plus the agent executions whose entries an attempt
commit still takes; it fails closed (`readable: false`) when an attempt journal or a ledger record
cannot be read, or a listing was cut short. Workflow admission, document admission and the document
tree, the manual commit, Close and `commit-execution-state` are thin adapters over it.

### Close and queued operations

**Interaction.** Close refuses while the ledger of any checkout of its plan is non-empty after the flush and prune
(`DOCUMENT_COMMITS_PENDING`, cause `commit-uncommitted`), except for the execution state of the Specification a
Specification Close archives ([Commits of workflow state](#commits-of-workflow-state)). `SPEC_MANIFEST_DIRTY` is judged against the post-image of the
latest operation in flight, else the ledger post-image, else `HEAD` (a manifest that equals `HEAD` also passes a ledger
entry that no prune removed yet); a foreign edit is a hash mismatch.

Policy flips: `on -> off` lets queued work drain with its
pinned mode and makes later writes `uncommitted`; `off -> on` commits nothing, the entries stay until a later `auto` write
of the path commits it (and prunes) or a manual commit.

`init` and `definitions install` register the paths they commit
in the `definitions` owner before the commit and prune after it, so what an interrupted install leaves is known.

With the policy on, a manual commit needs an empty queue for the scope (after a flush);
with it off it is always available once queued work has drained.

## Commits of workflow state

the writes of the Specification execution store (`.execution/**` and
`tasks/**` of a Specification: the Task index and manifests, the initial `task.md`, the run states and history
entries, and removals) made by owner, UI or CLI operations are committed like the Specification's documents. Each
published change is ONE document operation of action `workflow` (contract
`DOCUMENT_OPERATION_STATUS_ACTIONS`) in the document journal store
(`specs/documents/write/execution-state.ts`):

### Workflow-state admission

- **Admission** (under the project control lock, before the store writes its journal): the same Git
  policy and preflight as a document write (`admitGitCommit`, pinned `commitMode`), no Create or
  Close holding the checkout, queue capacity, no claimed batch or manual commit holding a path
  (`SPEC_BUSY`, `commit-in-progress`), at most 200 paths, and with auto-commit off the ledger bound.
  A refusal writes nothing; it is a document error.

### Ledger record and Git effect

- **Record** (same lock section, after the files are published): the plan lists the paths with their
  `pre`/`post` and `source: written` (the store wrote them) or `none` (removed), plus the `summary`
  the operation gave (`create task api`). Auto-commit on: the journal is published `queued` (its
  `checkout-scoped` claim held) and the scheduler is woken (a CLI command, which runs no scheduler,
  drains the queue before it exits); the queue commits it like any member (the batch path list
  admits the execution state: the Task index and the run records as well as Task folders) (settle period, batches, verification, `Nevo-Action: workflow`, subject
  `spec(workflow): <summary> in <slug>`, `spec(documents): change documents and workflow state in
<slug>` in a mixed batch). Auto-commit off: the ledger entries (owner `specification`, reason
  `auto-commit-off`) then a settled `completed`/`uncommitted` journal. Git disabled: nothing.

### Task and auto-commit policy

- **Task documents (D03).** A `workflow` operation names no Task, so it is not a pending Task
  document change; the store's own D03 guard still refuses while a Task document change is not final,
  and a Task document change still refuses while the store's local journal is pending.
- **Auto-commit off, "Next".** A step's finish runs the post action `commit-execution-state`
  (`commitExecutionState`), and so do the owner's changes that finish no step (Confirm, Reject,
  Return, the Retry of a confirmed attempt): a manual commit of only the ledger entries the
  triggering change's **own operations** wrote (#259), subject `spec(workflow): finish "<step title>"[ of task <id>] in <slug>`
  and the step id and attempt in the body (`Step solution, attempt 1.`).
  - **Seed and closure.** The post action names the operation ids of the store changes it applied
    (`operationIds` of `StepFinishedEvent` and `OwnerChangeEvent`). Their ledger entries seed the
    commit, closed under shared operation ids over **every** entry of the Specification, documents
    included: an operation is never split, so its own document writes go with it. Another subject's
    records, another operation's documents and the owner's drafts are never taken. No operation ids
    (a replayed change whose change was published before): nothing is committed and nothing is swept
    in its name (`skipped`, reason `no-operation`; the UI and the CLI say the change is recorded, no
    commit was made, and the files are the owner's to commit on the Branch page).
  - **Agent notes (ADR 0031) and their lifecycle events (ADR 0032).** The seed also takes orphan agent notes: ledger entries under
    `.execution/notes/` whose authors are only agent Turns that hold no waiting attempt commit and
    whose operations wrote notes only (a start's commit takes them the same way). A note of a Turn
    whose attempt commit waits stays with that commit, and a note never blocks a start: the owner
    state blocker skips `.execution/notes/**`. A note of a Session's ad-hoc Turn (no attempt, so
    never held by an attempt commit) is such an orphan once it is in the ledger (automatic commits
    off); with them on, the queue commits it like any other execution-state change. Its store change
    takes the note id as its operation id, so its commit state is the document operation of that id.
    A Git preflight that refuses its commit records it uncommitted (ledger; journal reason
    `commit-blocked`, the refusal in `blockedBy`) instead of refusing it; document writes keep the
    refusal. With automatic commits on it then stays in the ledger, listed as uncommitted in
    Repository, until the owner commits it there.
  - **Earlier operations.** An earlier uncommitted operation the closure reaches (through a file it
    shares with the trigger) travels with the commit only when every path it wrote is one of the
    trigger's own paths: its non-shared paths and the subject's run record (an owner's Take over of
    Task T before the owner's Finish of T). One that also wrote another path (a document, another
    Task's state) cannot be separated from the trigger's change: nothing of the closure is committed,
    it is all held (`held.inseparable` names the other paths, "commit them together from
    Repository"), rather than committing that earlier operation under the trigger's name.
  - **Shared files.** The Task index (`tasks/index.yaml`) and the Specification run record
    (`.execution/specification.yaml`) join no operations: every Task create, edit and removal and every
    run rewrites them, so they would tie all subjects into one. One goes only when an operation of the
    commit wrote it, every uncommitted operation on it is one of the commit's own (the trigger's, or
    an earlier one admitted above: an operation of another subject that wrote only that file is
    not), none of them wrote a path this commit does not take, and it forgot no older operations;
    otherwise it is held (`held.shared`, "kept uncommitted because it holds changes that are not this
    change's own, or whose other files are not committed yet; commit it on the Branch page"). A Task's
    own run record still commits when only the shared run record is held (shared files join no
    operations). So a finish whose drafted Tasks wait with a held index,
    or whose edited file is held, keeps its run record back too: HEAD never shows the run past a step
    without that step's files.
  - **State and history of a run.** A run is stored in its state file and one file per history entry
    ([storage layout](../workflow/workflow-storage-and-recovery.md#storage-layout-and-revisions)). The
    commit is planned with one entry per run (`foldRunRecords`): "run record" above means all of its
    uncommitted files, and they are committed or held together. So HEAD never has a state file without
    its history. Every entry that is not committed yet is one path of the ledger, but entries do not
    count toward its limit of 200 paths, so they never refuse a step. Thousands of them can be
    committed together.
  - **Edited paths.** A path edited since the Engine wrote it (an agent writing `tasks/<id>/task.md`
    directly) would refuse the manual commit. So before the commit the post action prunes the ledger
    once (an edit already committed with Git is no edit), then leaves out the edited paths with every
    path of their operations (`held` in the result) and commits the rest.
  - **HEAD consistency.** While the index is held, every Task of the commit whose `task.yaml` exists
    in only one of the working tree and HEAD (created or removed since) waits with it, with all paths
    of its operations, so HEAD never holds a Task folder or run record its index does not list, nor an
    index entry without its Task (no `unregistered`, `broken` or `dangling` Task read from HEAD).
    Edits of Tasks HEAD already registers still commit. No automatic commit is preferred to a commit
    with inconsistent state or foreign work.
  - **Plan and admission.** The plan judges who wrote each path from the ledger; the manual commit is
    admitted only on the operations it was planned on (`operationsRevision`: the entries with their
    operation counts and ids, not only their content), so an operation that lands in between (on a
    shared file, even with the same bytes) refuses it (`MANUAL_COMMIT_STALE`, cause
    `operations-changed`), and the commit is planned again (at most three times).
  - **What stays uncommitted.** The changes of other operations (Task create, edit, remove and status
    changes, a Take over) and the held paths stay uncommitted until the owner commits them (from
    Repository, `nevo-specflow commit` or Git) or a Close archives them. A later automatic commit
    takes them only when its own operations reach them.
  - **Unprovable closure (limitation).** The ledger keeps at most 50 operation ids per path
    (`LEDGER_MAX_OPERATION_IDS`). Saves of one file on its own never reach the limit: a later one of the
    same author stands for an earlier one, because neither ties files together (`boundedOperations`).
    Once an entry of the Specification forgot an operation that is not covered this way (more than 50
    that wrote several files), the closure of
    a subset cannot be proven: operation ids are random, and the ledger records no order between
    operations of different paths that would prove the forgotten ones apart. The automatic commit then
    commits nothing and fails `MANUAL_COMMIT_SUBSET_INVALID`, cause `closure-unprovable`, naming the
    files and the remedy (commit all of the Specification's uncommitted files together on the Branch page
    or `nevo-specflow commit --spec <slug>`). The Git state stays readable (every saved file is then
    one group), and the owner's deliberate commit of the whole scope is admitted with every other
    safeguard.
- **Agent attempts.** A finished agent attempt does not run `commit-execution-state`: its post action
  `attempt-commit` commits the attempt's own ledger entries (documents, Tasks and execution state its
  Turns made, the attempt's start included) with its declared code paths, as one commit
  ([agent attempts](../workflow/workflow-agent-attempts.md#attempt-commit)). The owner's
  Confirm of a result that waited for them, a Reject and a Return that applies now are owner writes
  and commit through `commit-execution-state` as after an owner's finish (`afterOwnerChange`).
  - **Start of a new attempt** (Run with agent, Hand to agent): the start commits only the owner's own
    workflow state of the subject, seeded by the owner's operations on the subject's run record
    (`.execution/specification.yaml` or `.execution/tasks/<id>.yaml`), with the same closure and
    shared-file rules; it takes nothing when that would reach another subject's records, an agent's
    entries or an unprovable closure. Any other uncommitted workflow state is explained before action
    (the start form's blocker `owner-state-uncommitted`) and refused
    `WORKFLOW_OWNER_STATE_UNCOMMITTED`, naming the files, before anything is committed; the owner commits
    it on the Branch page. The clean-baseline and attribution rules stay as strict as before.
  - While an attempt's commit waits, no workflow write of its Specification is admitted
    (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, [agent attempts](../workflow/workflow-agent-attempts.md#while-an-attempt-commit-waits)),
    so no owner change joins the agent's entries. `commit-execution-state` is never `completed` while
    it left an owner change uncommitted because of agent work: `failed`
    `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` or `WORKFLOW_STATE_CORRUPT` (an attempt journal cannot be
    read), with `held`. Paths a person edited by hand and held shared files stay `held` on a
    `completed` result. Which entries are the agents' comes from the attempt holds of the
    Specification's own checkout (`attemptCommitHolds`, see [Agent writes](#agent-writes)), resolved
    with the Specification, so an Engine opened on the primary checkout leaves out the entries of an
    attempt in a linked worktree.
- **Turns that carry out a decision.** With automatic commits off, a Turn without an attempt leaves its
  writes in the ledger until the owner commits them. The Turn that carries out an owner's decision is the
  exception: `commitDecisionTurn` commits the entries only that Turn made, once, when its claim settled
  ([ADR 0026, D15](../decisions/0026-agent-step-execution.md#d15--one-attempt-commit-at-finish)). An entry
  shared with another author or edited since refuses the whole commit, and the files stay in the ledger.
- **Workflow subjects** follow the same rule as document subjects: at most 72 characters and never cut. When
  `<summary> in <slug>` does not fit, the summary goes alone, then `change the workflow state`; the body then holds the
  summary and `Specification: <slug>`.
- **Close.** A Specification Close does not wait for ledger entries of the execution state of the
  Specification it archives: its archive commit takes them along, and the next prune removes them.

### Crash recovery

- **Crash safety.** The store's journal fixes the operation id, the summary and each target's `pre`
  before any file is written, and the record is made BEFORE the journal is removed. A stop anywhere
  leaves the journal; the next change of the store publishes it again and records it with the same
  id and `pre`, and the record is idempotent by that id (an existing journal, active or settled,
  records nothing). A record that fails leaves the journal too, so the change is recorded later.
  The Close tolerance of dirty execution state is the backstop for state written outside the store.
