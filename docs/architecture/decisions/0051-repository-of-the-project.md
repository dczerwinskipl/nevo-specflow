---
id: adr.0051-repository-of-the-project
type: adr
title:
  'The Repository of the project reads Git and the Git host apart, and a branch is read and written by its
  name'
status: current
date: 2026-12-31
scope: specflow
areas: [runtime, workflow, security]
tags: [git, github, branch, worktree, integration-branch, pull-request, push, pull, merge, recovery]
summary: >
  All branches of the project's repository are read, whoever made them. Git and the Git host are two reads,
  so a slow host delays no branch. "Not pushed" comes from Git and "merged" from the host's pull requests
  compared with the commits here, and what cannot be told is unknown. A branch that belongs to no
  Specification is read, pushed, pulled, updated, proposed and merged by its name, with rights at the
  project. An update that would conflict changes nothing. An open pull request can be closed when the
  integration branch is confirmed to have all of its work.
  Commits that only the local integration branch has are moved to a new branch, which has them before the
  integration branch moves.
related:
  - adr.0039-branch-commits-readable-with-repository-view
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - adr.0050-close-through-a-pull-request
  - architecture.runtime.authorization
  - architecture.runtime.specflow-project-home
  - reference.api.change-requests
  - product.specflow.ui.project-repository
---

# 0051 — The Repository of the project reads Git and the Git host apart, and a branch is read and written by its name

## Status

Current. It covers the Engine and the Runtime, and one decision about the screens. What the screens show is in
[Repository of the project](../../product/specflow/ui/project-repository.md).

It **extends**:

- [ADR 0039](0039-branch-commits-readable-with-repository-view.md): `repository.view` also opens the list of
  all branches, and each of them by its name.
- [ADR 0038](0038-specification-branch-update.md): a branch by its name is updated too, only when the merge is
  clean.
- [ADR 0044](0044-git-remote.md), points 7 and 8: push and pull take a branch by its name, and the commits
  that only the local integration branch has can be moved to a new branch.
- [ADR 0046](0046-pull-requests-of-the-git-host.md), points 2, 9 and 11: two more reads of the host, for the
  whole project.
- [ADR 0048](0048-what-the-git-host-merges.md), point 11: pull requests of a branch by its name, and
  closing one without a merge.

## Context

SpecFlow knew a branch only through its Specification. A project also has branches that somebody made by
hand, that a tool made, or that were left after a Close. To see which of them hold work that is nowhere
else, the user had to go through them with Git and compare the result with the pull requests on the host.

Neither side can answer alone. After a squash merge Git counts the commits of the branch as not pushed for
good, and the branch on the remote is usually deleted. The host knows what it merged, but not what was
committed here afterwards. A host can also be slow, not signed in or out of reach, while Git answers in a
fraction of a second.

Work also collects on the local integration branch, for example when it is committed before a branch was
made. A protected integration branch takes no push, and a pull cannot fast-forward any more. The user had to
know which Git commands move the commits without losing any.

## Decision

### Reading the branches

1. **Two reads.** `GET /api/repository` asks Git only: the local branches, the integration branch against
   the one of the remote, and the worktrees. `GET /api/repository/change-requests` asks the host: the open
   pull requests, CI of the integration branch and what was merged. Neither waits for the other, and the
   first one uses no network. The caller joins them by the name of the branch **and** its commit. When the
   commit differs, or the second read does not list the branch, nothing is known about its merge.
2. **The Git read gives facts and no verdict.** It lists the 1,000 branches with the newest commits, and
   `total` counts all. Each has its last commit, the branch of the same name on the remote, its worktree and
   its Specifications. A worktree is named by its folder, never by its path. A worktree on no branch is
   listed only when its commits are on no branch, here or on a remote, because nothing else shows them. One in
   the middle of a rebase or a bisect belongs to that branch and is shown there. When
   the Specifications cannot all be read, the answer says so (`specificationsUnknown`).
3. **"Not pushed" counts against the remote.** `notOnRemote` is the number of commits of a branch that no
   branch of the project's remote has, as of the last fetch. It has three forms: a number, "at least" a
   number when more than 20,000 commits would have to be read, and unknown when none of the ones read
   belongs to the branch. Without a remote it is absent. The upstream of the branch does not matter: a branch
   that was never pushed, that has no upstream or that follows another branch is counted like any other,
   because its commits are only on this computer. An upstream that is gone is a separate fact and no
   sign of lost work, because hosts delete a branch after its merge.
4. **"Merged" needs two proofs.** A merged pull request into the integration branch must have a head that
   contains the commit the branch is at now. The integration branch, as of the last fetch, must contain the
   merge commit. So a branch that went on after the merge is not merged, nor is a new branch under an old
   name, or work that a reset took out of the integration branch. A merge into another branch does not
   count.
5. **What cannot be compared is unknown, never "not merged".** That is so when one of the commits is not
   here, as after a merge that was not fetched yet, when the host did not answer for the branch, and in a
   repository that is a fork, whose pull requests are in the original one. It is so in a shallow clone when
   the missing history could hold the commit, and when the host has more merged pull requests of the branch
   name than the five newest, which are read, and none of these brought the commit. "Merged" is about the
   past: a later commit can have reverted the work. The comparison of one branch
   ([ADR 0048](0048-what-the-git-host-merges.md), decision 21) looks at the content and sees that. It takes
   too long for a list.
6. **The two parts of the host read fail on their own.** The open pull requests and the merged facts each
   have a time (`readAt`) and a `failure`, and what was read before stays with its time. With a failure no
   pull request says any more whether it can be merged. CI of the integration branch counts every check,
   because no rule says which ones matter after a merge. It is worked out from the checks, as in
   [ADR 0046](0046-pull-requests-of-the-git-host.md), decision 8.

### A branch by its name

7. **A branch is a target, like a Specification.** The reads and writes of a Specification's branch take
   either the id of the Specification or the name of a branch, and run the same code. Routes by name are
   under `/api/repository/branch/…?branch=`. The name is in the query, because a branch name can be longer
   than a path parameter may be. It is matched against `refs/heads/` alone, and the branch is read from its
   own commit and never from `HEAD`: it can be checked out nowhere, in a worktree SpecFlow does not know, or
   be in the middle of a rebase. Files under `specs/` count as any other files there.
8. **Push, Pull, an update and a new pull request leave the branches of Specifications alone.** They are refused for
   the integration branch, a protected branch, a name SpecFlow does not take and a branch that belongs to a
   Specification. That one is written from its own page, which checks its agents, its records and its Close.
   A branch belongs to a Specification when
   - SpecFlow has the Specification bound to it or to its checkout, and it is active or its Close has still
     something to do; or
   - the branch itself added or changed a folder in `specs/active` that the integration branch has not
     archived and that is not the work of another branch. Such a Specification can be one that came through
     Git and was never opened here.

   When it cannot be told, for example because a manifest is damaged, these writes are refused too.

9. **A merge is never stricter than the host.** Merging and marking a draft as ready send nothing from this
   computer. SpecFlow refuses them only where another page does the same: when the branch has an active
   Specification whose files can be read, with its folder there and on the branch or rebasing it, and while
   a Close of its Specification has still something to do. When the folder was deleted or is on no branch,
   also during a bisect, or the files of the Specification cannot be read, its page cannot merge, so the
   merge is made by the name of the branch. For the integration branch, a protected branch and a name
   SpecFlow does not take only the host decides. Nothing is deleted after a merge.
10. **Decided again at the write.** A request names the branch and the commit the user saw. Under the
    control lock SpecFlow resolves the name anew, compares the commit and asks again whose branch it is. No
    page's answer admits a write.
11. **Files change only in folders SpecFlow knows.** Pull moves a branch that is checked out nowhere by its
    ref. In the main folder and in a registered worktree it brings the files along, when nobody works there
    and nothing is uncommitted. An update does the same. A worktree that SpecFlow does not manage is
    read-only for now: its files are shown, and SpecFlow neither commits nor moves files there. A push needs
    no clean folder, and runs the `pre-push` hook in the folder of the branch, because hooks read its files.

### Updating a branch from the integration branch

12. **Only a clean merge.** `POST /api/repository/branch/update` merges the integration branch, as of the last
    fetch, into the branch. SpecFlow first makes the merge with `git merge-tree --write-tree`, which touches no
    folder, then writes the merge commit, and moves the branch as Pull does (decision 11). With conflicts the
    answer names the files, and nothing has changed. There is no merge to continue or to abort, also when
    SpecFlow is stopped in the middle: until the branch moves there is only a commit that nothing refers to,
    and Git removes it in time.
13. **The rules are those of the branch of a Specification** ([ADR 0038](0038-specification-branch-update.md),
    [ADR 0048](0048-what-the-git-host-merges.md)): what the branch lacks, what was merged by a squash, the
    question about work that was taken back, the message and the author. The preview has a fingerprint. A
    request with another branch, integration branch, checkout or merged pull request than the preview had is
    refused, and the branch moves only from the commit that was merged.
14. **What a merge in a checkout could do otherwise is refused.** `git merge-tree` does not follow every
    setting of `git merge`, so the preview refuses the update and names the settings (`merge-settings`):
    - a merge driver (`merge.<name>.driver`) that a file of this merge uses, because a preview does not
      start it;
    - `branch.<name>.mergeOptions`, and a `pull.twohead` other than `ort`, which choose how to merge;
    - `merge.verifySignatures`.

    `diff.algorithm` is not among them. SpecFlow merges with Git's default algorithm, so with another one the
    same merge in a checkout can place lines or conflicts differently.
    Attributes are read from the commit of the branch and not from a folder. That and the merge need
    Git 2.41 (`git-too-old`). Settings about renames and `merge.renormalize` count for both. What `rerere`
    recorded helps only with conflicts, so it is not used.

### Closing a pull request whose work is in the integration branch

15. **Only when it is confirmed that all of its work is there.** This is for a branch that belongs to no
    Specification, and the pull request must be open into the integration branch. What counts is its newest
    commit on the host and the integration branch on the remote after a fetch. Both of these must hold:
    - the comparison of a branch ([ADR 0048](0048-what-the-git-host-merges.md), decision 21) finds no work of
      the pull request that is missing, and none that was merged and taken back;
    - merging the commit into the integration branch changes no file. When the integration branch contains the
      commit already, no file of the work may have changed there since. This merge goes by the lines alone,
      without attributes: with `merge=union` a line that the pull request removes would stay without a
      conflict. When an attribute outside the commits, as in `info/attributes`, merges a file of the work in
      such a way, nothing is confirmed.

    The same title, number of commits or a merged pull request of the same branch prove nothing, and neither
    does the local branch. A pull request without a change, and one whose commits are not here, are not
    confirmed. Later changes of the same files can stand in the way as well. After a merge commit any of them
    does, because nothing tells it from one that took the work back. After a squash only a change at the same
    place does, and one elsewhere in the file does not.

16. **Checked again right before it is closed.** The list of pull requests of the branch says `integrated` with
    the commit it is true for, as of the last fetch and without a further request to the host. The request to
    close names that commit. SpecFlow asks the host and fetches, and compares again under the control lock.
    Then it reads the pull request once more and sends the close. The pull request is closed only when
    everything still holds, else the answer has the reason. One that is closed already is said to be closed,
    and one that was merged meanwhile to be merged.

    The lock is not held during requests to the host, so other changes do not wait for it. GitHub takes no
    commit with a close, as it does with a merge. In the short time between the last read and the close
    somebody can still push to the pull request or change its base, the integration branch can lose the work
    on the remote, and a Specification can start on the branch. The pull request is then closed all the
    same. Nothing is lost by that: its branch stays, and it can be opened again on the host.

17. **Closing deletes nothing.** Both the local branch and the one on the remote stay. Commits that are only on
    the local branch do not stop it, and `localCommits` counts them, so that the screen can name them.

### Who may do what

18. **Every right is asked for at the project.** A branch by its name belongs to no Specification, so a
    right that somebody has on some Specifications gives nothing here.

    | What                                               | Capabilities at `{projectId}`                  |
    | -------------------------------------------------- | ---------------------------------------------- |
    | List the branches and pull requests, read a branch | `repository.view`                              |
    | Read what the uncommitted files of its folder hold | also `repository.view-worktree`                |
    | Fetch                                              | `repository.fetch`                             |
    | Push, create a pull request, mark it as ready      | `repository.view`, `spec.push-branch`          |
    | Pull, update from the integration branch           | `repository.view`, `spec.update-branch`        |
    | Merge a pull request, close one (decision 15)      | `repository.view`, `spec.merge-change-request` |
    | Pull the integration branch                        | `project-git.integrate`                        |
    | Move its unpushed commits, or preview the move     | `repository.view`, `project-git.integrate`     |

    The uncommitted files also need `spec.view` on every Specification in that folder (ADR 0039, point 8).
    The list leaves out Specifications the caller may not view and says that there are others. A refusal
    says that the branch belongs to a Specification and never which one. There is no new capability. Closing needs
    the one to merge, because it also decides for everybody that the work of the pull request is done.

### Moving unpushed commits of the integration branch

19. **The commits are on a branch at every moment.** The user names a new branch. SpecFlow creates it at the
    commit of the integration branch first, keeps that commit under `refs/nevo/main-before/<commit>` too,
    and only then moves the integration branch to the commit of the remote. The last step runs only while
    the new branch has the commits. Somebody can delete that branch while a move is interrupted; it is then
    made again first.
20. **Every step compares before it writes.** Refs move only from the commit they were expected at. The
    files move as in [ADR 0050](0050-close-through-a-pull-request.md): no uncommitted file and no file that
    Git ignores is overwritten. It works where the integration branch is in the main folder, in another
    worktree or checked out nowhere. Nothing is pushed.
21. **A stop in the middle is finished.** A record in the local state names the move. The next start of the
    Runtime finishes it, or the same request does. When something is in the way by then, the record stays
    and the preview names the reason. A start waits up to 10 seconds for the locks of Git, and nothing
    tries again after that: the preview shows the move as interrupted until the next start or the same
    request finishes it.

    A refused move that touched neither the integration branch nor a file is taken back, with the new
    branch. The record stays while Git holds the `index.lock` of that checkout, whatever its age, because a
    Git command that outlived SpecFlow has it before it writes the first file. It stays as well when Git
    cannot delete the new branch, or when the files moved while the move was being taken back.

    - **Git goes on when SpecFlow is stopped.** On Windows Node puts its child processes into a job object
      that ends with it, so a stopped Runtime also ended the Git that was moving files. The commands that
      move a checkout or a branch are started outside that job. This holds for Pull and Close as well. On
      Linux and macOS they went on before.
    - **Half-moved files are finished** after a loss of power, when Git stops as well. They count as moved by
      SpecFlow when each has exactly the content of one of the two commits, or is gone. Files with any other
      content are somebody's work: nothing is moved, and the preview names only those.
    - **A lock file that Git left is named** (`git-lock`) once it is 10 seconds old, and never deleted by
      SpecFlow. A slow Git command has the same file, and nothing tells the two apart for certain.

22. **SpecFlow keeps the files it needs.** Moving the integration branch back takes the files of these
    commits out of its folder. The move is refused when they
    - hold work of a Specification that is active in that very folder (`active-specifications`);
    - hold the only files of a closed one (`archived-specifications`);
    - install the definitions of the project, or when the commit of the remote has no configuration that
      works, with Git on and the same integration branch (`no-configuration-there`; only for the main
      folder).

    A Specification that the commits archive, and that the remote still has as active, is no obstacle. It is
    active again in that folder until the new branch is merged and pulled, and the preview counts such ones
    (`activeAgain`).

23. **The way out of these refusals is in Git.** It leaves the files where they are, because the folder goes
    to the new branch and not back. It works with a protected integration branch too. In the folder that has
    the integration branch, here `main` of `origin`:

    ```sh
    git switch -c <name>
    git branch -f main origin/main
    ```

    Then push and merge the new branch, pull the integration branch in SpecFlow, and only after that run
    `git switch main`. Before the pull `main` lacks the files, and the list of Specifications would break.
    Until then add no commits in that folder, or push and merge them as well.

### The screens

24. **A branch has one page.** A branch that belongs to an active Specification with its worktree opens the Branch
    page of that Specification, also from an address with its name. Every other branch opens by its name, with the
    same parts. Both reads answer for the first kind too, and they can say different things about it: by name the
    records of the Specification count as files. The integration branch always opens by its name, because work of a
    Specification in the main folder does not make it that Specification's branch.

## Cost

Measured on Windows.

| Read                             | Requests or processes                                                                                | Measured                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Branches (Git)                   | 7 or 8 Git processes, 3 more when the integration branch has commits of its own                      | The same number for 2 and 1,002 branches; about 0.12 s with about 130 branches |
| Merged facts, the comparison     | At most 3 Git processes for all branches                                                             | Not measured on its own                                                        |
| Open pull requests and CI (host) | One request for each 25 pull requests, at most 200, and more pages for a commit with over 100 checks | 1 point of GitHub's 5,000 an hour for each request, 0.7 to 1.1 s               |
| Merged facts (host)              | One request for each 100 branches                                                                    | 1 point for each request, 0.7 to 1.1 s                                         |
| Whose branch it is, for a write  | 4 Git processes; 3 before a merge, 2 in the list of its pull requests                                | One checkout                                                                   |

- **Pages of 25.** GitHub answered a page of 100 pull requests with a time-out. The time grows with the
  number of checks.
- **An answer of the host is given again for 60 seconds**, to every client. Equal reads at the same time are
  one request. Opening the page sends 2 requests, and opening it again in that time none.
- **Not measured:** a repository with more than 100 open pull requests, and the first host read with close to
  1,000 branches. The last one sends 10 requests one after another; about 10 seconds is an estimate.

## Consequences

- A slow or missing host leaves the branches usable. The count of unpushed commits then includes merged
  ones, and the client has to say so.
- A project-wide `repository.view` reads the commits of every branch, records of Specifications included,
  also without `spec.view` ([ADR 0039](0039-branch-commits-readable-with-repository-view.md), point 3).
- The API answers for one branch through its Specification and by its name. By name its records count as
  files, so the two can say different things about what is left to merge. The screens use one of them (decision
  24).
- A branch with conflicts is still updated with Git, in a worktree of the user.
- An update by the name does not look at the definitions of the Project Home or at stashes, as Pull does not.
- After a move the commits are still only on this computer until the new branch is pushed.

### Known limitations

- **Whether the host would merge is often `unknown` on the first read.** GitHub works it out after it was
  asked. A pull request with more than 100 checks has no CI result in the list.
- **A Specification in the main folder can be missing from its branch.** That happens when the folder was
  switched to a branch without its files. The writes of decision 8 look at the commits of the branch for
  this reason.
- **An active Specification that works in the project folder makes every branch that is checked out there its
  own.** A branch that somebody made by hand there is pushed with Git, and its pull request is created on the
  host.
- **A pull request can be closed although a commit of it was reverted.** That happens when the integration
  branch got that commit by a fast-forward and reverted it later. The host then no longer counts the commit
  as part of the pull request, and SpecFlow compares only what the host counts.
- **A move is finished without asking for the right again**, also when the person who started it has lost it
  since.
- **On Windows a file that another program holds open** can stay in the folder as an untracked one after a
  move.
- **A refused move can be finished later.** One that was refused because another Git process took
  `index.lock` at that moment stays on record, and the next start of the Runtime or the same request
  finishes it, although the person was told that nothing moved.
- **After a loss of power on Windows** a new executable file that the remote brought can be named as the
  person's own (`dirty`).
- **An agent can start in the main folder before an interrupted move is finished**, because its admission
  does not look at the record. While `HEAD` is on no branch there, SpecFlow refuses its own commits, and
  commits made by hand are listed under "Commits on no branch" of the Repository.

## Rejected

- **An update by the name that stops at conflicts, as the one of a Specification.** Without a page and an agent
  for it, the user would find a half-done merge in a folder, or in a temporary worktree nobody knows.
- **Closing a pull request because one with the same work was merged.** Part of the work can be missing, or
  can have been taken back since.
- **One read for Git and the host.** The branches would wait for the slowest answer, and a failure of the
  host would have to be told apart from one of Git in every field.
- **Taking a deleted upstream for a merge.** Somebody can delete a branch that was never merged.
- **Calling a branch merged because a pull request with its name was.** New commits can follow, and names
  are used again.
- **One Git process for each branch.** On Windows starting a process costs more than the count itself.
- **Checking the branch of a Specification by its name with fewer rules.** Its page knows the Close and the
  agents; a second set of rules would drift from the first.
- **`git reset --hard` or `git checkout -B` for the integration branch.** Both can overwrite files without
  asking.
- **Moving the integration branch first and creating the branch after it.** A stop in between would leave
  the commits on no branch.
