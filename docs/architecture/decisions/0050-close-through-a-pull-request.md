---
id: adr.0050-close-through-a-pull-request
type: adr
title: A Specification is closed through a pull request that holds nothing but its archive
status: current
date: 2026-12-30
scope: specflow
areas: [runtime, cli, workflow, security]
tags: [specification, close, archive, pull-request, merge, worktree, recovery]
summary: >
  In a project that merges through pull requests, Close needs the branch in the remote integration
  branch, then opens a pull request with nothing but the archive, waits for CI and the rules of the
  repository, merges it bound to its commit, brings local main up to date and removes the worktree.
  The Engine keeps the state in the Close journal, the Runtime goes on by itself, and every doubt stops
  with a reason. git.integration can keep the local merge.
related:
  - adr.0013-engine-owned-commits-and-protected-branches
  - adr.0044-git-remote
  - adr.0045-close-ends-before-its-worktree-is-removed
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - architecture.runtime.specification-close-through-pull-request
  - reference.configuration.specflow-git-worktrees
---

# 0050 — A Specification is closed through a pull request that holds nothing but its archive

## Status

Current. Accepted by the owner on 2026-12-30 and implemented for GitHub; on other hosts the merge is
made by hand.

It **amends**:

- [ADR 0013](0013-engine-owned-commits-and-protected-branches.md), point 7: this archive commit is made
  on the integration branch of the remote, without a checkout.
- [ADR 0044](0044-git-remote.md), points 6 and 8: Close merges into the local integration branch only
  where the project integrates locally, and that branch can also move without a fast-forward, by the
  proof of decision 9.
- [ADR 0045](0045-close-ends-before-its-worktree-is-removed.md), point 1: such a Close is effective once
  the integration branch of the remote has the archive, before the bindings move.
- [ADR 0046](0046-pull-requests-of-the-git-host.md), point 10: Close decides by pull requests and CI.
- [ADR 0048](0048-what-the-git-host-merges.md), points 12, 13 and 14: SpecFlow merges one pull request
  without a person who confirms that merge, the one of the archive, and wants more than the host does.

## Context

Close merged the branch of the Specification into the local integration branch. In a project that merges
through pull requests this leaves commits in local main that the remote does not have, and often may not
get, because main is protected. After a squash merge the next pull diverges. The archive itself had no
way to the remote except a push to main.

"Is it merged?" cannot be answered with a commit id, because squash and rebase make new commits. And a
Close now depends on things that take hours: CI, a review, somebody who fixes a rule. The process must
survive a restart, a lost answer and two programs that work on it.

## Decision

1. **`git.integration` says how a finished Specification gets into the integration branch:**
   `pull-request` or `local`. Unset, a project with a remote uses pull requests. It is a rule of the team
   and stands only in the committed configuration
   ([table](../../reference/configuration/specflow-git-worktrees.md#integration)). `local` merges as
   before and pushes nothing. A Specification in the main folder, or in a worktree that goes into another
   branch than the project's, has nothing to propose there and is closed locally. The choice is written
   into the Close when it starts, so a later change of the setting does not turn it.
2. **The work comes first, on its own.** A Close starts only when everything of the branch is in the
   integration branch of the remote. The Engine proves it with a fetch and a read of the host made for
   this Close, by the comparison of ADR 0048, never by a commit id. Otherwise it is refused with one
   reason, which is one thing to do: push, update the branch, create or merge the pull request. Newer
   records of SpecFlow do not hold it, because the archive takes them along.
3. **The pull request holds the archive and nothing else.** Its commit is the commit of the integration
   branch with `specs/active/<slug>` removed and the recorded files at `specs/archive/<slug>`. It is made
   from Git objects: no checkout, index or branch of the user changes, and the Specification stays
   readable in its worktree until the end. The same function makes the commit and judges a head somebody
   else made, so "Update branch" of the host is accepted, and a commit with any other change stops the
   closing.
4. **SpecFlow merges it by itself under stricter rules than the host's.** "Close" approves the whole
   archiving, not a way around the protection of the repository. The merge is bound to the exact commit
   that was judged. It is sent only when the host says it is ready and every check has passed, required
   or not. A repository that surely has no checks does not wait for any. When the checks cannot be read,
   nothing is merged. SpecFlow never asks the host to bypass a rule.

   A project can leave the archive out of its CI, for example with `paths-ignore: ['specs/**']`. SpecFlow
   then merges it without checks, when all of this is true:
   - for 3 minutes no check has appeared for this archive commit;
   - the host requires none and allows the merge. A host that does not surely say so counts as a no;
   - the pull request holds the archive and nothing else;
   - a read made right before the merge says the same.

   A check that appears, also in that last read, is waited for as usual. In any doubt nothing is merged and
   the Close asks for a person. The rule is for the archive only. It never applies to a pull request with
   code, which a person merges.

5. **The Specification is closed when the integration branch of the remote has the archive.** The proof is
   the content: a commit on the first-parent line of that branch, newer than the start of the Close, that
   has exactly the recorded files in the archive folder and no active folder. It is the same for a merge,
   a squash, a rebase and a merge made by hand. What the host says about the pull request does not replace
   it.
6. **The Engine owns the state, the Runtime asks the Git host.** The Close journal is the only store. A stage is
   written before the call it announces, and a call without an answer is followed by a look at the host or
   the remote, never by a guess. So each stage can be repeated, also by two processes at once. The host
   process supplies a port for the host and for the rights of the person. The Runtime that has the project
   goes on about once a minute, and exactly when the wait for a first check ends, also after a restart. The
   CLI makes one pass.
7. **It holds only what it uses.** While it waits, a Close holds the Specification, its worktree and its
   branch, and neither the main folder nor the integration branch. Other Specifications can be created
   and closed meanwhile.
8. **A stop has a reason and loses nothing.** There is no time limit. Changed files in the worktree,
   another version of the Specification in main, a foreign commit, a closed pull request or a refusal of
   the host wait for a person. Until the merge is asked for, the Close can be cancelled: SpecFlow closes
   the pull request, and the Specification is open as before. While the merge may run it cannot, because a
   host can finish a merge that has started although the pull request was closed.
9. **Local main is brought up to date only with a proof.** Forward when it can. When main has commits of
   its own, they are left behind only when each is proved to be in the remote's branch: it is in the
   history of a merged pull request, or it is a merge of such commits that Git makes the same way again.
   What main was on stays under `refs/nevo/main-before/<commit>`. Git does not overwrite any file there,
   ignored ones included. Any doubt moves nothing. The Specification is closed all the same, and the last
   steps wait.
10. **The worktree is removed last**, by the rules of ADR 0045. A changed tracked file is accepted there
    only when it is byte for byte the archived one.
11. **The process asks what a host can do, not what it is called.** A host that SpecFlow cannot read gets
    the archive branch by a push. A person opens and merges the pull request there, and the next fetch
    that finds the archive goes on. SpecFlow never merges locally in its place. A missing sign-in is a
    failed read, not a host without abilities, so it cannot change the process.
12. **Rights.** Starting, continuing and cancelling need `spec.close-specification` and
    `project-git.integrate`, as before. The merge of the archive is a part of Close and does not need
    `spec.merge-change-request`. In the background SpecFlow acts for the person who started or resumed the
    Close last, and asks whether they still may, right before it pushes, opens or merges the archive
    and before it closes the pull request of decision 14.
13. **A project that uses pull requests gets no local merge from any Close.** Worktree and Workspace Close
    only remove a worktree whose content the integration branch has.
14. **A pull request of the branch that is still open is closed, not merged.** When all of the work is in
    the integration branch, an open pull request of the branch is no reason for another merge. SpecFlow
    closes it after the archive is merged, only while its head is the commit that was compared, and only
    into the integration branch. When that does not work, the pull request stays open, the closing
    goes on, and the result says so.

## Consequences

- Local main follows the remote, and a protected main needs no exception for SpecFlow.
- Closing a Specification costs one more pull request and one more run of CI. A repository with a slow
  or stuck optional check waits for it.
- A Close can take hours or days, and its state is visible to everybody who may see the Specification.
- A review that the repository requires has to be given for the archive as well.
- The archive branch stays on the remote after the merge unless the host deletes it, and also after a
  cancel. The branch of the Specification stays in the local repository.

## Known limitations

- **Not tried with a merge queue or with required checks.** The code handles both, but no archive was
  merged on GitHub through a queue or under required checks yet, nor on GitHub Enterprise Server. Tests
  cover them only with simulated answers of the host. Tried on GitHub.com, with a direct squash merge: a
  merge bound to a wrong commit, a lost answer, closing during a merge, asking for the same merge again
  and the merge without checks.
- The archive commit is not signed. A rule that requires signed commits blocks its pull request
  (`host-rules`).
- **A force-push of the integration branch during a Close** can drop commits that the archive branch was
  built on. SpecFlow does not judge these commits again, so the merge can bring them back into the
  history of the branch. The files are safe: the result of the merge is still compared with the archive.
- **A Close that the CLI started belongs to the local user.** A Runtime where people sign in stops it with
  `not-allowed` until somebody with the rights resumes it.
- **The Runtime refuses a resume while an agent works in the worktree**, also when the removal is not
  next. The background goes on in that time and waits only at the removal.
- Each look at a waiting Close makes its own fetch.
- **A Close can be refused with `changed-meanwhile` when another one ends in the few seconds in which it
  starts.** Both write the registry. Nothing has started then, and closing again works.
- **A removal of the worktree that was cut off rests for 5 minutes** after the Runtime starts again, so
  that two processes do not work on the same folder. Then SpecFlow goes on by itself. Until then the
  Overview offers to remove the worktree or keep it.
- **External CI can be missed.** A repository without workflows, whose external CI reports only on pull
  requests and is not required, can be read as having no checks. The archive is merged without waiting
  for that CI.
- **A check that starts late can be missed.** One that is not required and starts more than 3 minutes
  after the archive commit does not hold back the merge. The owner accepted this.
- **The archive's pull request can stay without CI results.** A check waits for a person, a required one
  never starts, or the host does not say that it requires none. After 3 minutes the Close asks for a person
  (`ci-silent`). It does so also for an external CI that reports only `pending` while it builds, and goes on
  by itself when the results come.
- **A repository rule that can wait for something else than a check** (a merge queue, a required workflow,
  a deployment, code scanning, or a type SpecFlow does not know) keeps an archive without checks waiting for
  a person.
- **The open pull request of the branch can stay open** when the host does not answer. It is tried again
  only while the local integration branch is not up to date. After that it is left to a person.
- **Closed through a pull request, reopened and then closed locally:** SpecFlow still shows the time and
  the pull request of the first Close. A local Close records neither.
- **No way back to an older version with an open closing.** An older SpecFlow cannot read the journal of a
  Close through a pull request, and one unreadable journal stops every Create and Close. Finish or cancel
  it before you go back.

## Rejected

- **The archive as a last commit on the branch of the Specification.** Before the merge it would archive
  work that can still be refused, and start CI and the review again. After a squash merge the branch has
  to be updated before anything can be proposed from it.
- **Pushing the archive to main.** A protected main refuses it, and CI would not see it.
- **A local merge where the host cannot be read.** Main would diverge exactly where nobody can check it.
- **Auto-merge of the host.** Many repositories do not allow it, and the host would merge a head that
  somebody added commits to.
- **Judging the merge by its commit id, message or number.** Squash and rebase change them.
- **A list of allowed paths for the pull request.** It would accept an edited archive.
- **Resetting local main to the remote.** It loses commits of the user and ignored files.
- **Waiting in the browser.** The tab can be closed before CI ends.
