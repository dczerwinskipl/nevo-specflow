---
id: adr.0048-what-the-git-host-merges
type: adr
title: 'The Git host decides whether a pull request can be merged, and Update branch takes into account what it merged'
status: current
date: 2026-12-27
scope: specflow
areas: [runtime, workflow, security, ui]
tags: [git, github, pull-request, merge, squash, branch-update, bridge-commit]
summary: >
  SpecFlow repeats the Git host's own answer about a merge and adds no rule: CI that is unfinished or
  failed is a warning where the host allows the merge, and a refusal of the host is given with its
  reasons. The merged pull requests of a branch are an input of Update branch, so work the
  integration branch has under other commits is not merged twice. When that branch took some of the
  work back, the user decides whether the Specification's branch keeps it.
related:
  - adr.0038-specification-branch-update
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - reference.api.change-requests
---

# 0048 — The Git host decides whether a pull request can be merged, and Update branch takes into account what it merged

## Status

Current. The owner accepted the direction for issue #477 on 2026-12-27. Decisions 1 to 8 are
implemented. Decision 9 sets the rules for creating and merging a pull request from SpecFlow, which
are not implemented yet.

It **extends** [ADR 0046](0046-pull-requests-of-the-git-host.md), which left creating and merging
undecided, and changes its decision 10: Update branch now uses what the host says was merged. It
**amends** [ADR 0038](0038-specification-branch-update.md): the start point is no longer the only
recorded fact about squashed work, and a Specification's own records do not block an update when they
come from its own pull request. It **amends** [ADR 0044](0044-git-remote.md): the commits of a merged
pull request do not count as something to push.

## Context

A repository with squash merges gets the work of a branch as one new commit. Git sees no relation
between that commit and the branch. The next update of the branch then merged the same work a second
time, with conflicts in every file that changed since, and stopped at the records of the
Specification, which looked like somebody else's change. After the host deleted the branch, all its
commits looked unpushed.

The start point of ADR 0038 helps only a branch that began on squashed work. The host knows the exact
facts: the last commit it merged (H) and the commit that brought it to the base branch (M).

## Decision

1. **The host decides about a merge.** SpecFlow gives the host's answer and adds no rule of its own.
   One function turns the facts of any provider into it, `mergeStateOf`, so each screen shows the same.
2. **CI that has not passed is one of three cases.** Checks that have not ended and do not block the
   merge, checks that failed and do not block it, and a merge the host refuses. In the first two the
   merge is allowed with a warning that names the case. In the third there is no merge, only the
   reasons. SpecFlow never asks the host to bypass a rule.
3. **A reason is one the host has.** "Behind" and "unresolved conversations" are named only where the
   rules of the base branch require them. A refusal that nothing explains is `other`, without a guess.
   When required CI is the only reason, the result of CI says it and nothing repeats it.
4. **The fact is an input of the Engine.** The Runtime reads the merged pull requests of a branch and
   passes H, M and the base branch to the Engine, which sends no request (ADR 0046). A client cannot
   send them. The Engine uses one only when its base is the integration branch, M is in that branch
   and not in the Specification's, and H is in the Specification's branch. So an older branch of the
   same name says nothing. The host is waited for at most 3 seconds. Without an answer, and with Git
   older than 2.43, an update works as before.
5. **The update compares with H.** After a squash or a rebase the Engine merges a bridge commit with
   the integration branch and H as parents, the mechanism of ADR 0038. After an ordinary merge Git
   has the right base already. The preview and the refusal of a stale one work as for any update.
   The start point is not offered at the same time. The journal and the trailers of the commit record
   H, and the journal also records M.
6. **Work that was taken back is the user's decision.** The Engine applies every merged pull request
   again to the integration branch, in Git's object store only. If that changes something, the branch
   no longer has all of the work, for example after a revert, and the preview names the pull requests
   and the files. The update then needs `keep` or `remove`. After an ordinary merge `keep` applies the
   work again before the merge, because Git would otherwise remove it without a word. When that
   conflicts, `keep` is not offered and the user merges with Git.
7. **A Specification's records are never merged.** The branch keeps its own version, whatever the
   integration branch got from its pull request. A version that neither the branch nor one of its pull
   requests had still blocks the update (ADR 0038, decision 2).
8. **A new pull request is offered when it makes sense.** The branch has code that the integration
   branch of the remote does not have, no pull request of it is open, and a push can send it. After a
   merged pull request with new work the branch has to be updated first, or the new one would show the
   merged changes again.
9. **Writing to the host.** The Runtime sends it, as it sends the reads. Creating needs the capability
   to push. Merging needs one of its own, because it changes the integration branch for everybody, and
   agents get neither. A merge names the commit the user saw, so the host refuses another one. SpecFlow
   never repeats a write by itself: after a lost answer it reads the host to see what happened.

## Consequences

- A Specification can have several pull requests one after another on the same branch.
- Everyone with `spec.view` sees in the preview the numbers of the merged pull requests and the paths
  of files that were taken back. It already named the paths that both sides changed. Titles and checks still need `repository.view`.
- Reading the state of a branch asks the host, with the shared answers of ADR 0046, and can wait for it.
- The comparison "incoming changes" still starts at Git's own merge base, so after a squash it also
  shows work the branch already has.

### Known limitations

- A file the pull request added and the integration branch renamed since counts as taken back. `keep`
  then leaves both files.
- The Engine sees no loss when a change was undone together with an edit of the lines beside it, or
  when only a part of a new file was removed. The update then follows the integration branch and
  removes that part from the branch as well.
- The CLI asks no host, so `specs branch update` works from Git's own history.
- Applying more than one ordinary merge again needs Git 2.45. Before, `keep` is not offered.

## Rejected

- **Finding squashes in Git** from messages, numbers or similar content. It can be wrong, and the host
  knows.
- **Always keeping what was taken back, or always removing it.** Neither can tell a mistake
  from a decision: one brings a reverted error back, the other loses work.
- **A stricter rule for CI than the host's.** The rules of the repository already say what a merge
  needs.
