---
id: engineering.shared.specflow-git-recovery
type: engineering
title: Durable Engine Git mutations, process coordination and recovery
status: current
scope: specflow
areas: [runtime, testing, cli]
read_when:
  - changing journal stages, CAS or filesystem effects
  - reviewing SIGKILL, concurrency or Windows Git failures
  - adding a Git command, or deciding which hooks and programs of the configuration it may start
summary: >
  Implementation rules for durable Create/Close intent, physical Git proof, cooperative
  claims and safe recovery, and which programs a Git command of SpecFlow may start.
related:
  - architecture.runtime.specflow-lifecycle
  - architecture.runtime.specflow-project-home
  - engineering.shared.testing
---

# Durable Engine Git mutations, process coordination and recovery

## Protocol for mutating operations

1. Inspect exact project, worktree, branch and policy authority before admission.
2. Under the short Project Home control lock, reserve immutable operation intent and overlapping
   resources (Spec, checkout, Git ref and worktree administration) in a durable journal.
3. Release the lock **before** Git subprocesses or long filesystem work. A journal checkpoint
   must precede any external effect that could remain ambiguous after interruption.
4. Independently prove resulting HEAD, ref, index, tree, manifest, binding generation, Git instance
   and checkout incarnation before advancing the operation checkpoint.
5. Use registry compare-and-set for binding changes. Unknown result or possibly active Git process
   MUST NOT cause blind mutation retry, force cleanup or loss of journal evidence.
6. Reconcile with exact pinned physical evidence and explicit operator assertions where required.
   Terminalize only when all effects have been proven and resources safely released.

Cooperative locks do not fence arbitrary external editors, writers or Git subprocesses.
Elapsed time is not a quiescence lease. A retry of an unfinished Create from CLI/HTTP is a reader;
a successful completed retry verifies canonical identity and returns the same operation result.
An uncertain HTTP POST should be followed by the read-only Create operation lookup with its
original `operationId`, never a new operation in the guise of a retry.

A persisted Create status of `in-progress` does **not** prove its worker is alive. Likewise,
a SIGKILL after Git publication, group CAS or physical removal must be reconciled from actual
Git/filesystem/registry state, with no repeat merge/rebind/remove.

Before worktree disposal, verify ownership/incarnation, the integrated commit and the complete list of
files that are not in Git, including ignored ones. Delete such a file only when it is build output,
SpecFlow's own state, or named by the person; copy the others first and prove the copies. List
the folder again after it was renamed. Do not delete a source branch automatically or let Git
force-remove a worktree
([removal of the worktree](../../architecture/runtime/specification-worktree-integration.md#removal-of-the-worktree)).

Effects on a Git host follow the same rule: the stage is written before the call, and a call without an
answer is followed by a read, never by a guess
([Close through a pull request](../../architecture/runtime/specification-close-through-pull-request.md)).

An operation that is refused before any effect deletes its journal. A Close that is merged and bound
is done: what stops the removal of its worktree is recorded as a reason and tried again, never
reported as a failed Close.

## Programs a Git command may start

A repository's configuration can name programs. An Engine command starts only the ones it needs
(`packages/specflow-engine/src/git/`):

- **Off for every command:** a file system monitor and signature checks of the log. A repository that
  uses Git's own monitor stays correct; its status is only read without that speed-up.
- **Hooks do not run**, with two exceptions the user relies on: `pre-push` (Git LFS uploads its files
  there, [ADR 0044](../../architecture/decisions/0044-git-remote.md)) and `post-checkout` in a new
  Specification's worktree, which a project may use to prepare it. A command asks for them with
  `hooks: 'run'`. This covers the hooks Git finds in a folder. Hooks defined in Git's configuration
  (Git 2.54 and later) are not switched off.
- **External diff and textconv programs** have no common switch. A command that compares contents takes
  `--no-ext-diff`, and one that prints them also `--no-textconv`.
- **A folder laid out like a bare repository is not one for the Engine.** Its commands run in a
  checkout, never in a bare repository.
- **Left on, because the user's files or remote need them:** content filters (Git LFS, git-crypt), merge
  drivers, SSH and credential helpers.

Before each command the Engine checks that the `.git` folder of the checkout is the one it first ran
Git with. When it was replaced, even by an exact copy, or is missing while the checkout is still
there, SpecFlow runs no Git there (`PROJECT_HOME_MISMATCH`): the owner checks it and restarts
SpecFlow. The same holds for a linked worktree when the `.git` folder it shares was replaced. A
worktree that was removed and made again at the same path is not refused. A fresh clone in the same
place stays refused after a restart too, because it has no marker of the Project Home. The Runtime
answers 503 with this code and a message, and the UI says the same in one line.

A Git call outside the Engine's adapter (the bootstrap of the CLI, the check of the search index)
switches the monitor off itself.

## Verification and limits

Use real Git repositories on Windows and POSIX, independent OS processes, process SIGKILL at
journal cut points, cross-transport HTTP/CLI parity and exact post-crash state assertions.
Checks for format, lint, typecheck, build, CodeQL, docs index and cross-platform lifecycle must
apply to the final reviewed SHA. An unexecuted test or queued CI check is not PASS.

Managed agent Turns are fenced by
[workspace execution claims](../../architecture/runtime/workspace-execution-claims.md); do not
assume writer claims for workflow steps or for external agents started outside Runtime exist yet.
