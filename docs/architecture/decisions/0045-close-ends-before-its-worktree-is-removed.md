---
id: adr.0045-close-ends-before-its-worktree-is-removed
type: adr
title: A Close ends when it is merged and bound; its worktree is removed after that
status: current
date: 2026-12-26
scope: specflow
areas: [runtime, cli, workflow]
tags: [specification, close, worktree, recovery, files]
summary: >
  A Close is done once the branch is merged and the Specifications are bound to the target. The
  worktree is removed after that, as a step that can stop and be repeated. Files that are not in Git
  are copied, deleted or kept as the person decides. A refusal without effects leaves no operation.
related:
  - adr.0022-workspace-scoped-documentation-reader
  - adr.0038-specification-branch-update
  - adr.0044-git-remote
  - architecture.runtime.specification-close-admission
  - architecture.runtime.specification-worktree-integration
  - engineering.shared.specflow-git-recovery
  - reference.configuration.specflow-git-worktrees
---

# 0045 — A Close ends when it is merged and bound; its worktree is removed after that

## Status

Current. It amends [ADR 0022](0022-workspace-scoped-documentation-reader.md) on the local
configuration of a worktree that is removed. It is **amended by**
[ADR 0050](0050-close-through-a-pull-request.md): when a Close through a pull request is
effective.

## Context

A Close merges a branch, binds its Specifications to the target checkout and removes the worktree.
The first two can be proven and are final. The removal depends on the machine: a program holds a
file, or the worktree has files that Git does not know. Treated as one operation, a removal that
stops looks like a failed Close and keeps the target branch claimed, so no other Specification can
be closed. Refusing every untracked file instead makes the person clean a worktree they are about to
delete.

## Decision

1. **End of a Close.** A Close is effective once it is merged and the bindings are published. It then
   releases its claims on the target. `cleanup-pending`, with the worktree still on disk, is a
   successful Close. A Close that stops between the merge and the bindings is unfinished, but says that
   it is merged (`mergeState`), so it does not read as a failed one. Resuming it never repeats the
   merge: it goes on when Git proves the recorded commit in the target checkout, else it names the
   commit and keeps its claims. From the merge on it compares only its own checkouts, bindings and
   target branch, so another Specification that is created meanwhile does not stop it.
   A Close through a pull request is effective earlier, once the integration branch of the remote has
   the archive ([ADR 0050](0050-close-through-a-pull-request.md)), and the Runtime continues it.
2. **Removal is resumable.** The removal can stop for a reason the person sees and be continued in
   any process. It does not depend on later commits of the target or on other changes of the
   registry.
3. **Files that are not in Git.** Build output (`git.worktrees.buildOutput`) and SpecFlow's own state
   are deleted. The other files of `.nevo/local/` are copied to `.nevo/local/closed/` of the Project
   Home. Build output in `.nevo/local/scratch/` is deleted too, by its name alone, because Git ignores the
   whole folder; the person sees it in the list before they confirm (owner decision 2026-12-31).
   Everything else is the person's decision, and a file is deleted only when they named it from
   the list they were shown. The decision names that list by its digest, in the API and in the CLI. When
   the list changed, they are asked again.
4. **How it is removed.** The folder is renamed, listed again, copied from and then deleted. Git's own
   `worktree remove` is not used: it refuses untracked files or, forced, deletes them all.
5. **Keeping the worktree.** The person can keep it on disk. SpecFlow ends its registration, because
   no later Close could remove it.
6. **Refusals before effects.** What the repository can tell is checked before anything is reserved:
   a predicted merge conflict, files of another Specification, a changed project configuration, a
   target behind its upstream. A refused operation without effects is deleted, and its id can be used
   again. No scratch checkout is kept for a conflict. A Specification Close refused after its archive
   commit ends as archived and not merged, and a Worktree Close merges it.
   The dialog and the CLI [fetch](0044-git-remote.md) before that check, so it knows what was merged
   on the remote. They wait at most 10 seconds and go on with the last fetched state.
7. **An archive that is not merged can get its branch updated.** The merge may stop on a conflict that
   was not predicted, and only a [branch update](0038-specification-branch-update.md) resolves it. The
   update is allowed while the Specification is still bound to the worktree in which its Close archived
   it, also when that Close only had to archive it. It changes the repository only: the Specification stays archived, and its workflow, Tasks and
   documents cannot change.

## Consequences

- One stuck file no longer stops other Specifications from being closed.
- `.nevo/local/closed/` grows until the person deletes it; SpecFlow never does.
- A file written into the renamed folder between the last listing and the deletion is lost. An open
  file normally stops the rename on Windows, and does not on Linux and macOS.
- Whether a branch was merged outside SpecFlow is judged from local refs. Without a fetch it cannot be
  known. A Close through a pull request fetches by itself and is refused when it cannot.
