---
id: architecture.runtime.specification-close-through-pull-request
type: architecture
title: Specification Close through a pull request
status: current
scope: specflow
areas: [runtime, cli, workflow]
tags: [specification, close, archive, pull-request, merge, recovery]
read_when:
  - changing how a Close opens, watches or merges the pull request of an archive
  - explaining why a Close waits, or what continues and cancels it
  - reviewing how the local integration branch is brought up to date after the merge
summary: >-
  Stages of a Close through a pull request, what it waits for, when it merges the archive, what it
  holds, and how the local integration branch and the worktree follow.
related:
  - adr.0050-close-through-a-pull-request
  - architecture.runtime.specification-close-admission
  - architecture.runtime.specification-worktree-integration
  - reference.api.specflow-specification-operations
  - reference.configuration.specflow-git-worktrees
---

# Specification Close through a pull request

A Specification Close of a worktree uses this way when the project integrates through pull requests
([`git.integration`](../../reference/configuration/specflow-git-worktrees.md#integration)). The reasons
are in [ADR 0050](../decisions/0050-close-through-a-pull-request.md). The Engine owns it
(`packages/specflow-engine/src/specs/lifecycle/closing/`); the Runtime supplies the Git host and turns
the loop (`packages/specflow-runtime/src/features/specs/closing/`).

`integration` below is the integration branch of the project, `main` in most repositories.

## Start

The Close is checked like any other
([admission](specification-close-admission.md)), but the main folder is not looked at. In addition, all
code of the branch has to be in `integration` on the remote, as of a fetch and a host read made now. If
it is not, the Close is refused with `CLOSE_PREFLIGHT` before anything is written, and `notIntegrated`
has one reason. A branch that cannot be compared is `unknown`, never integrated. `push-first` counts the
commits that the pull request leaves out, also the ones that another branch of the remote has.

Records of SpecFlow that are newer than the merge do not refuse it. They are in the archive.

A pull request of the branch into `integration` that is still open does not refuse it either, when all of
the work is there. The journal records it with the commit that was compared, and it is
[closed later](#the-open-pull-request-of-the-branch). A host that does not answer this read refuses
nothing, and then no pull request is recorded.

## Stages

The journal has the stage before the call that it announces.

| Stage                  | What happens                                                                                     | Step in the UI and API |
| ---------------------- | ------------------------------------------------------------------------------------------------ | ---------------------- |
| `reserved`             | The archive is recorded as a Git tree, and its commit is made on `integration`                   | `request`              |
| `archive-prepared`     | The commit is pushed to `specflow/archive-<name>-<start of the operation ID>`                    | `request`              |
| `request-initiated`    | The pull request of that branch is looked for, and opened when there is none                     | `request`              |
| `request-waiting`      | Waits until the pull request can be merged                                                       | `waiting`              |
| `merge-initiated`      | The merge was asked for, bound to one commit                                                     | `merge`                |
| `merge-confirmed`      | The remote has the archive. **The Specification is closed**                                      | `local-branch`         |
| `main-level-initiated` | The local integration branch moves, then the Specification is bound to the main folder           | `local-branch`         |
| `binding-rebound`      | The worktree is removed ([rules](specification-worktree-integration.md#removal-of-the-worktree)) | `worktree`             |
| `disposal-initiated`   | The removal was started                                                                          | `worktree`             |
| `completed`            | Nothing is left                                                                                  |                        |
| `cancel-initiated`     | The pull request is being closed. Then the journal is deleted                                    | `waiting`              |

- An archive that is made again while its pull request is open stays in the step `waiting`.
- The archive commit has the identity of SpecFlow's commits, runs no commit hook and is not signed. The
  ref `refs/nevo/closing/<operationId>` keeps it until the main folder has the archive. A push runs the
  `pre-push` hook of the user, like every push.
- The archive is recorded once. Its files have the line endings that a commit in this worktree gives them.
- When `integration` moves and the host needs that in the branch (`behind` or a conflict), a new commit
  with the archive on the new `integration` follows the old one. A push is never forced. For `behind`
  this waits until a required review is there, because an update can take it back.
- At `reserved` an agent that works in the worktree withdraws the Close, also when it is found only after a
  restart. Nothing was sent by then.

## What it waits for

`standing` names it. A look that changes nothing writes nothing.

| `standing.kind`                                                       | What ends it                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `ci-running`                                                          | The checks end, or none appears for 3 minutes. Also while the host works out a merge |
| `ci-silent`                                                           | The CI results come, or somebody merges the pull request. A person has to look at it |
| `ci-failed`, `ci-unknown`                                             | The checks pass, or the account may read them                                        |
| `review`, `host-rules`                                                | A review, or another rule of the repository                                          |
| `merge-by-hand`                                                       | Somebody merges it at a host SpecFlow cannot read or cannot merge at                 |
| `merge-refused`                                                       | The next try, after 10 minutes or on resume, or a new commit                         |
| `push-refused`, `request-refused`                                     | The next try, after 10 minutes or on resume                                          |
| `files-changed`                                                       | The files are as they were when the Close started, or it is cancelled                |
| `specification-changed-in-main`                                       | Cancel, update the branch and close again                                            |
| `other-changes`, `other-base`, `request-closed`                       | A person puts the pull request right at the host, or cancels                         |
| `merge-not-in-main`                                                   | The next fetch has the merge. After 10 minutes the pull request counts as not merged |
| `not-allowed`                                                         | Somebody who has the rights resumes it                                               |
| `not-fetched`, `host-silent`, `signed-out`, `no-access`, `git-failed` | The remote, the host or Git answers. Nothing is asked before `retryAt`               |
| `main-not-level`                                                      | See [the local integration branch](#the-local-integration-branch)                    |

When the host is silent, the last known kind stays and `failedLooks` counts up to three.

`ci-running` ends after 3 minutes in which the archive commit has no CI results and nothing is known to run:

| What the host shows                                                                        | Then                                              |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| No check at all. It surely requires none and allows the merge                              | The archive is merged                             |
| No check at all, and a required one is missing, or the host does not surely allow it       | `ci-silent`                                       |
| No check at all, and the host still works out the merge                                    | `ci-running` for 3 more minutes, then `ci-silent` |
| No check at all, and the host merges it already or has it in its queue                     | `ci-running`                                      |
| A check that waits for a person, or an external CI with only `pending`. It may be building | `ci-silent`                                       |

A path filter that leaves out `specs/**` is the usual reason for the first row. The journal has the time as
`quiet`, so a restart does not start it again. A check that is queued or running, a new commit and the change
from a waiting check to none do. With `ci-silent` the looks go on as before.

While no check exists, the closing has `firstCheckUntil`, the end of the 3 minutes, beside `standing`. A page
shows that time in place of the wait for CI. It is a fact and no `standing` of its own, so it calls for nobody.

For GitHub "surely" means that all of this was read:

- `mergeStateStatus` is `CLEAN`, or `HAS_HOOKS` on a server with pre-receive hooks. A run that waits for an
  approval is not in the list of checks, but makes it `UNSTABLE`. A required check that is missing makes it
  `BLOCKED`.
- No ruleset and no classic protection names a required check. An account that may not read the classic
  protection sees its checks in `refUpdateRule`.
- The base branch has no merge queue, and every rule is of a type that never waits for a run.

## The merge

Right before the merge, from answers read in this look:

1. The pull request is open, goes into `integration`, and its head is the commit the remote has.
2. The worktree is on the commit the Close started with, and the files of the Specification are the
   recorded ones.
3. `integration` does not have another version of the Specification: its active folder is absent or a
   version that the branch once had.
4. Every commit that the archive branch adds holds the archive on its base and nothing else, and merging
   the head gives exactly that.
5. The host says `ready`, and all checks passed or the repository surely has none. Optional checks count.
   Or no check has appeared for 3 minutes and the host surely needs none ([above](#what-it-waits-for)).
6. The person the Close is for still may close it.

Then `merge-initiated` is written and the merge is sent once, for this head. While it may run, a cancel is
refused with `CLOSE_ALREADY_MERGING`. Without a sign of it at the host for 60 seconds the Close waits again
(`merge-refused`, reason `not-confirmed`) and can be cancelled. Before it is sent again, all six points are
checked anew.

Between `merge-initiated` and the request to the host the pull request is read once more: its state, head,
base, checks and whether it can be merged. The merge is sent only when the head is the judged commit, so its content is the judged one too. A
merge without checks needs the same answer here as before. When a check has appeared, nothing is sent and the
Close waits for it. When this read fails, nothing is sent and the next look tries again.

The archive counts as merged when `integration` has it by content, whoever merged it and in whatever way.
Somebody who merges the pull request by hand only shortens the wait.

## The open pull request of the branch

At `merge-confirmed`, before the main folder is touched, SpecFlow closes the recorded pull request of the
branch, without a comment. The branch stays on the remote. `outcome` says what came of it:

| `outcome`     | Meaning                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `closed`      | It is not open any more, whoever closed or merged it                                                                             |
| `new-commits` | Left open: its head is another commit than the compared one                                                                      |
| `not-closed`  | Not known to be closed: it goes into another branch by now, the person has no right to close, the host refused or did not answer |

This has no stage and no `standing`, and never holds the closing. Without an answer of the host the next
look tries again, as long as the local integration branch is not up to date. Then it becomes
`not-closed`. A cancelled Close does not touch this pull request.

## Who goes on with it

- **The Runtime** that has the project looks at each open Close about once a minute, and once more exactly when
  the 3 minutes without any check end, which the Engine tells (`firstCheckUntil`). Both hold after a restart.
  Each look fetches from the remote and asks the host on its own.
- **A request to resume** looks at once, but not before `retryAt`. Until the
  archive is merged, the caller becomes the person the Close is for. The Runtime refuses it while an agent works in the worktree.
- **The CLI** makes one pass. A Close that it starts is for the local user, so a Runtime where people sign
  in stops it with `not-allowed` until somebody resumes it there. `--resume` keeps the person.

Two of them at once are safe: a journal is only replaced by a call that has read its newest state, a push
of the same commit changes nothing, and the pull request is looked for before one is opened.

**Cancel** closes the pull request and leaves the archive branch on the remote. It is over when the host
still calls the pull request closed 15 seconds later, because a merge that somebody asked for at the host
can end after that. If it was merged after all, the Specification is closed and the Close goes on. Without
a host that SpecFlow can read, only the journal goes, and a pull request there stays.

## What it holds

| Stages                        | Specification | Worktree and its branch | Main folder and `integration` |
| ----------------------------- | ------------- | ----------------------- | ----------------------------- |
| up to `merge-initiated`       | held          | held                    | free                          |
| `merge-confirmed`             | free          | held                    | free                          |
| `main-level-initiated`        | free          | held                    | held                          |
| `binding-rebound` and removal | free          | held                    | free                          |

While the Specification is held, its workflow can be read and not changed. Until the local integration branch
has the archive, nobody creates, readies or merges a pull request of the branch through SpecFlow either
(`CHANGE_REQUEST_BUSY`, `reason: closing`): the Close settles the open one itself.

## The local integration branch

After the merge the main folder gets `integration` as the remote has it. It moves only when the main
folder is on that branch, clean, without an unfinished Git operation, and nobody works there.

- **Forward** when the local branch has no commits of its own.
- **With own commits** only when each of them (at most 200) is proved to be in the remote's branch: it is in
  the history of the head of a merged pull request, or it is a merge of proved commits that Git makes the
  same way again. The commit the branch was on stays under `refs/nevo/main-before/<commit>`, and SpecFlow
  does not delete that ref. Without a host that SpecFlow can read there is no such proof.

Otherwise the Close waits as `main-not-level`, with a `reason`:

| `reason`                                                    | What it means                                                                          |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `dirty`                                                     | The main folder has uncommitted or untracked files                                     |
| `own-commits`                                               | `count` commits are not proved to be on the remote                                     |
| `ignored-file-in-the-way`                                   | A file that Git ignores or was told not to compare would be overwritten                |
| `main-folder-elsewhere`                                     | The main folder is on another branch                                                   |
| `busy`, `unfinished-operation`                              | Somebody works there, or a merge or rebase is not finished                             |
| `not-fetched`, `not-on-remote`, `host-silent`, `git-failed` | The remote, the host or Git did not answer, or the remote's branch lost the merge      |
| `changed-meanwhile`                                         | It changed during the look                                                             |
| `archive-missing`                                           | Somebody took the archive out of `integration` again. It has to be brought back        |
| `specification-unreadable`                                  | The Specifications of the main folder cannot be read, also when another one is damaged |
| `binding-changed`                                           | The Specification is registered elsewhere by now                                       |

The Specification stays closed, and the worktree stays until this is settled. For `own-commits`, SpecFlow can
move the commits of the local integration branch to a new branch
([ADR 0051](../decisions/0051-repository-of-the-project.md), decisions 19 to 23).
[Known limitations](../decisions/0050-close-through-a-pull-request.md#known-limitations) are in the ADR.
