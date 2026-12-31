---
id: product.specflow.ui.project-repository
type: product
title: Repository of the project
status: current
scope: specflow
areas: [ui]
tags:
  [
    repository,
    git,
    branch,
    worktree,
    remote,
    integration-branch,
    pull-request,
    fetch,
    push,
    pull,
    merge,
    commit,
  ]
read_when:
  - changing the Repository of the project at /repository, the list of all branches or the page of a branch
    by its name
  - changing what the lists say of a branch, such as unpushed commits, merged, deleted on origin or its
    worktree
  - changing what a pull request or a branch of these lists opens, or where Back leads
  - changing push, pull, an update from the integration branch, a new pull request, a merge or closing a
    pull request for a branch that has no Specification
  - changing the dialog that moves unpushed commits of the integration branch to a new branch
summary: >
  The Repository of the whole project, at /repository: the integration branch with its fetch, pull and CI,
  its unpushed commits, the open pull requests and the branches whose commits are not on the remote. Then
  the list of all branches, and the page of any branch by its name with push, pull, an update from the
  integration branch, a new pull request, merge, and closing a pull request whose work is in the
  integration branch already. What each state means, why an action is held, how the unpushed commits of the integration branch
  are moved to a new branch and what stops that, and what a person without rights sees.
related:
  - adr.0051-repository-of-the-project
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - product.specflow.ui.specification-repository
  - product.specflow.ui.specification-ci
  - product.specflow.ui.changes-viewer
  - product.specflow.ui.application-navigation-and-auth
  - product.specflow.ui.interaction-model
  - product.specflow.ui.workflow-execution
---

# Repository of the project

**Repository** in the main navigation shows the whole Git repository of the project, also the branches that
were made without SpecFlow. It answers three questions: is the integration branch up to date, which pull
requests are open, and which branches have commits that are nowhere else. The entry is there for a user with
`repository.view` at the project.

| Screen         | Address                       | Shows                                                              |
| -------------- | ----------------------------- | ------------------------------------------------------------------ |
| **Repository** | `/repository`                 | the integration branch, pull requests, branches with unpushed work |
| **Branches**   | `/repository/branches`        | every local branch, with a search                                  |
| **Branch**     | `/repository/branches/<name>` | one branch: its pull request, its state, its commits and changes   |

The page of a Specification's own branch is described in
[Specification Branch page](specification-repository.md). What Git and the Git host are asked, and the rules
of the writes, are in [ADR 0051](../../../architecture/decisions/0051-repository-of-the-project.md).

`main` below is the integration branch of the project and `origin` its remote. The screens show the real
names.

## Repository

One column, in this order. A part that has nothing to say is left out.

| Part                                        | Shows                                                         | Action                                            |
| ------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------- |
| [`main`](#the-integration-branch)           | the last fetch, `main` against `origin/main`, and its CI      | Fetch, Pull                                       |
| Unpushed commits in `main`                  | the commits that only the local `main` has                    | [Move…](#moving-unpushed-commits-to-a-new-branch) |
| [Pull requests](#pull-requests)             | the open ones of the repository, or why they are not known    | none                                              |
| [Branches with unpushed commits](#branches) | the five with the newest commits                              | none                                              |
| Commits on no branch                        | worktrees that are on no branch and have commits of their own | none                                              |

Git answers first, and the Git host later. The branches do not wait for the host, and a host that does not
answer takes nothing of Git away.

### The integration branch

Under the name stands the age of the data: "Last fetch: 10:42" with **Fetch**. Then one line:

| The page says                                      | Meaning                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| "In sync with origin/main."                        | both are at the same commit, as of the last fetch                      |
| "3 new commits on origin"                          | `main` is only behind. **Pull** moves it forward                       |
| "You cannot pull while main has unpushed commits." | both sides have commits. Move the ones of `main` to a new branch first |
| "This repository has no remote."                   | there is nothing to compare with, fetch or pull                        |
| "There is no local main branch."                   | `main` is only on `origin`                                             |
| "origin has no main branch."                       | `main` was never pushed, or was deleted there                          |
| "Set the target branch in the project settings."   | the project does not name its integration branch                       |

A pull that could not be done says why under the row, for example that files are not committed or that an
ignored file is in the way.

**CI of `main`** is about the commit `origin/main` is at: "CI passed.", "CI failed. Checks passed: 4 of 6",
"CI running" or "It is not known whether CI passed". All checks count here, required or not. A commit
without checks says nothing. While a check of `main` or of a pull request runs, the page reads the results
again once a minute. While the CI of a pull request has not started, or the host does not know yet whether
it can merge, it does so for two minutes.

### Pull requests

Each open pull request has its number, title, one state and the day it was opened. Of several states the one
that comes first here is shown:

1. "Draft", together with its CI.
2. Failed CI, then a conflict with the branch it goes into.
3. CI that runs or has not started, or a required check that waits.
4. "Required CI passed, other checks failed".
5. "GitHub blocks the merge". The list does not know the reason; the page of the pull request does.
6. "Required CI passed", while checks that are not required still run.
7. "Ready to merge". Until the host has said that it would merge, only the result of CI is shown.

"into release/1.4" stands beside one that goes into another branch than `main`.

A pull request opens the page that knows most about it: the [CI/CD page](specification-ci.md) of the active
Specification on its branch, else the [page of the branch](#page-of-a-branch) when the branch is in this
repository, else the pull request on the host. The last one has the icon of an external link.

In place of the list the page can say:

| The page says                                                           | Meaning                                                                                  |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| "No open pull requests."                                                | the host answered, and there are none                                                    |
| "This repository is a fork. Its pull requests are in the original one." | SpecFlow reads only the repository that `origin` points at                               |
| "SpecFlow cannot read pull requests from origin."                       | the remote is on no host that SpecFlow knows                                             |
| "Pull requests are turned off in the project settings."                 | the project does not use them                                                            |
| that somebody has to sign in, or that the host does not answer          | the same lines as on the [CI/CD page](specification-ci.md#when-the-host-does-not-answer) |

With the last one the rows that were read before stay. Without a remote the part is absent.

### Branches

The list has the branches with commits that no branch of `origin` has. The integration branch is not among
them. Its title depends on what is known:

- **Branches with unpushed commits**, when the host has said of at least one that it is not merged.
- **Branches with commits not on origin**, when it has said that of none.

Branches that a pull request merged into `main` are left out. Git alone cannot see a squash merge. When the
host could not say of every branch whether it is merged, a line under the title reads "Some of them may
already be in main."

The five newest are shown. **Show all** opens the whole list in place, and **All branches** leads to the
[list of every branch](#all-branches). In a repository without a remote the part is called **Branches** and
has the five newest branches.

A branch says these things of itself, here and in the list of all branches:

| The row says                         | Meaning                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------- |
| "2 unpushed commits"                 | `origin` does not have them, and the branch is not merged                 |
| "2 commits not on origin"            | `origin` does not have them, and it is not known whether they were merged |
| "at least 200 commits not on origin" | there are more commits than SpecFlow counts                               |
| "not known if pushed"                | the commits could not be counted                                          |
| "merged (#80)"                       | this pull request brought all commits of the branch into `main`           |
| "deleted on origin"                  | the branch it was pushed to is gone, and no merge explains it             |
| "worktree", "in the project folder"  | the branch is checked out there                                           |
| "worktree without its folder"        | Git still has the worktree, and somebody deleted its folder               |
| "rebase in progress"                 | a rebase of the branch was started and is not finished                    |
| nothing                              | `origin` has all of its commits, or the repository has no remote          |

"Merged" is about commits. A later revert in `main` does not change it. A branch that got new commits after
its merge is not merged any more.

A branch opens [its page](#page-of-a-branch).

**Commits on no branch** lists worktrees in detached `HEAD` whose commits are on no branch. No other list
has them, and Git removes such commits some time after the worktree is gone. A row opens the Branch page of
the active Specification that has the worktree. Without one there is no page to open.

### When the data is read

The Repository fetches when it is opened and when its window gets the focus back, at most once a minute, and
never on an interval. **Fetch** does it at once. Going between the three screens reads nothing again.

When the repository could not be read again, the page keeps what it had and says from when it is: "Couldn't
refresh the data, this is from 10:42." with **Refresh**. When it was never read, there is only "Couldn't
read the repository." with **Refresh**.

## All branches

Every local branch, `main` too, with the newest commit first. **Find a branch** searches the names. What was
typed is in the address (`?q=`), so a reload and Back keep it. The rows are the ones of
[Branches](#branches). In a repository with more than 1,000 branches the page shows the newest 1,000 and
says how many there are; the search looks only through these.

## Page of a branch

A branch has one page. When it belongs to an active Specification that has its worktree, that is the
[Branch page](specification-repository.md) of the Specification, also from an address with the name of the
branch. Any other branch opens by its name: one that somebody made in Git, one that was left after a Close,
`main`, and the branch of an active Specification whose worktree is gone.

The page by name has the same parts as the one of a Specification, with the same lists,
[addresses](specification-repository.md#addresses) and
[changes beside the page](specification-repository.md#the-changes-beside-the-page): the branch, its pull
request, **Branch status**, **Branch history and changes**, earlier pull requests and **Repository
details**. Under the name it adds what only this page has to say:

- "Deleted on origin";
- "The folder of the worktree … was deleted from the disk";
- a link to the Specification of the branch, active or archived.

For a branch without changes the pane beside the page says why it is empty: "This branch has no commits that
main doesn't have."

An address with a name that is not in the repository says "There is no branch …" and leads to the list of
all branches.

### Actions

| Action            | What it does                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| **Push**          | pushes the branch. The first push asks and names the repository it goes to                           |
| **Pull**          | moves the branch forward when only `origin` has new commits                                          |
| **Update branch** | [merges `main` into the branch](#updating-from-main) on this computer                                |
| **Create PR**     | opens [the same dialog](specification-repository.md#creating-a-pull-request) as for a Specification  |
| **Mark as ready** | ends the draft state of the pull request                                                             |
| **Merge…**        | merges the pull request on the host, after a confirmation. The branch and its worktree stay          |
| **Close PR…**     | [closes the pull request](#closing-a-pull-request-whose-work-is-in-main) on the host without a merge |
| **Open PR**       | opens the pull request on the host, because the CI/CD page exists only for a Specification           |

[The next step](specification-repository.md#the-next-step) follows the same rule as for a Specification,
without closing one. When all of the work is in `main`, the page says so. The next step is then **Close
PR…** while a pull request is open, and otherwise there is none.

Uncommitted files are shown and have no action. Commit them in Git.

### Updating from main

**Update branch** stands at "3 new commits in main". It fetches and opens [the same
dialog](specification-repository.md#updating-the-branch) as for a Specification: what merges into what, how
many commits come, and whether there is a conflict. When `main` took back work that was merged from the
branch, the dialog asks whether to keep that work.

The update makes a merge commit on this computer. Then the page has one more unpushed commit and **Push**.

SpecFlow resolves no conflict on this page. When Git finds one before the update, the row says "Conflict in 2
files. Resolve it in Git." in place of the button, and lists the files. When nobody knows, because Git could
not compare the two, the button stays. If there is a conflict, the branch does not change.

Two more reasons take the button away, because waiting changes neither of them. The row says which one it is:

| Reason                                             | What to do                         |
| -------------------------------------------------- | ---------------------------------- |
| The installed Git is older than 2.41               | update Git, or merge `main` in Git |
| Settings of Git can change the result of the merge | merge `main` in Git                |

**Show settings** lists these settings by name. A new pull request that needs the update first then says
"Update the branch in Git first."

An update that did nothing says why under the row:

| The page says                                     | What to do                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| "Conflict in 2 files. The branch did not change." | merge `main` in Git and resolve it there. **Details** has the files |
| "The branch is in use."                           | wait until the agent or the other operation has finished            |
| "A Git operation is in progress …"                | finish or abort it in the folder of the branch                      |
| "There are uncommitted changes."                  | commit or stash them                                                |
| "The branch has changed."                         | check it and update again                                           |
| "The update would overwrite .env."                | move or rename the file. Git ignores it, so nothing has a copy      |
| "The merge failed. The branch did not change."    | read **Details**, and merge in Git when it happens again            |

When the branch or `main` changed while the dialog was open, the dialog says so and has **Refresh**. When the
branch already has everything, the row is gone.

### Closing a pull request whose work is in main

The work of an open pull request can be in `main` already, for example when another pull request brought it
there. The section then says "All of the work of this PR is already in main" and has **Close PR…**. A merge
would bring nothing, so **Merge…** is not there. Without the right to merge there is only the sentence.

It is said only when SpecFlow has confirmed it, by the rules of [ADR
0051](../../../architecture/decisions/0051-repository-of-the-project.md#closing-a-pull-request-whose-work-is-in-the-integration-branch).
Else **Merge…** stays, and nothing says why **Close PR…** is not there. The section can still say "All of the
work is already in main". That comes from the comparison of the branch with `main`, and closing asks for more
proof than that.

**Close PR…** does not wait for an agent or a rebase in the folder of the branch, because it changes only
the host.

The dialog says that the pull request is closed on the host without a merge and that the branch stays. When
the branch has commits that are only on this computer, it says how many. **Close PR** fetches and checks
everything again before it closes. Then the page lists the pull request as closed.

When it was not closed, the section says why. The reason stays while the pull request is the same, also after a
return to the window. It goes when the pull request changes, after **Fetch**, and when **Close PR…** is
pressed again:

| The page says                                              | What to do                                             |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| "The PR has new commits."                                  | look at them. The page has read the pull request again |
| "The PR now has another target branch."                    | nothing here. SpecFlow compares only with `main`       |
| "main does not have all of the work of this PR."           | merge the pull request, or close it on the host        |
| "Can't confirm that main has all of the work of this PR."  | the same                                               |
| "The PR has no changes."                                   | close it on the host                                   |
| "The fetch failed, so the PR was not closed."              | fetch, then close it again                             |
| "GitHub did not close the PR.", or that it does not answer | try again, or close it on the host                     |
| "GitHub did not confirm that the PR is closed."            | **Open PR** shows whether it is                        |
| "Another SpecFlow operation is running."                   | try again in a moment                                  |

A pull request that somebody closed or merged in the meantime is shown as that.

### Why an action is not there

When SpecFlow does not push, pull or update the branch at all, one line above the branch says why, and there
are no buttons for it:

| Reason                                                         | What to do                                      |
| -------------------------------------------------------------- | ----------------------------------------------- |
| The settings of the project protect the branch                 | push, pull and update in Git                    |
| The branch belongs to a Specification                          | push, pull and update in Git                    |
| SpecFlow could not check whether it belongs to a Specification | push, pull and update in Git                    |
| The name has characters that SpecFlow does not take            | push, pull and update in Git                    |
| The worktree was made outside SpecFlow                         | pull and update there in Git. A push works here |
| The user has no right to change anything                       | ask the project owner                           |

A user who can only merge reads that instead, while the branch has an open pull request. The same right
closes one whose work is in `main`, and then the line names both.

The line is there only when something waits for a push, a pull or an update. The first five do not stop a
merge or closing a pull request, which happen on the host. A merge is refused only while a Close of the
branch's Specification is not finished, or when that Specification can merge the branch on its own page.

When the action has to wait, its button stays and is held, with the reason under it:

| Reason                                                      | What to do                                   |
| ----------------------------------------------------------- | -------------------------------------------- |
| An agent or another operation uses the folder of the branch | wait until the folder is free                |
| A rebase is in progress                                     | finish or abort it in Git                    |
| The branch and `origin` have different commits              | merge them in Git                            |
| The folder of the worktree was deleted                      | bring it back, or remove the worktree in Git |
| The branch has to be updated before a new pull request      | update it first, in Git where it is not here |
| One right is missing, such as the one to push               | ask the project owner                        |

### Page of the integration branch

`main` has a page too, without a pull request, history or comparison, because it has nothing to be compared
with but `origin/main`. Beside **Fetch** its only action is **Pull**, also when the settings protect `main`.
It is never pushed from SpecFlow. When both sides have commits, the page says why it cannot pull. When
`main` has unpushed commits, **Move to a new branch** leads to the Repository, for a user who may move them.

## Moving unpushed commits to a new branch

Commits made on the local `main` cannot be pushed where it is protected, and they stop every pull. **Move…**
beside **Unpushed commits in main** puts them on a branch of their own and takes the local `main` back to
`origin/main`.

The dialog **Move to a new branch** shows the commits behind **Show 2 commits** and proposes a name, which
can be changed. **Move 2 commits** starts it. The new branch gets the commits before `main` moves, so they
are on a branch at every moment. Then the dialog leads to the page of the new branch. The commits are still
only on this computer: push the branch from there and create its pull request.

When the commits closed a Specification that `origin/main` still has as active, the dialog says so before
the move. The Specification is active again until the new branch is merged and `main` pulled. Do not edit or
close it in that time.

Closing the dialog does not stop a move. The page then shows that it goes on, or that it did not finish.
When SpecFlow was stopped in the middle, or something got in the way, **Move…** opens the unfinished move:
the name is fixed, and **Finish** does the rest. When the answer got lost, **Retry** is safe: it finishes
the move or confirms that it is done.

### What stops a move

Nothing is moved while one of these is there. The dialog names it, and **Check again** looks once more:

| In the way                                                           | What to do                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Files in the folder with `main` are not committed                    | stash them, new files too. **Show files** lists them                |
| The same in an unfinished move                                       | move them elsewhere and restore their Git versions in the folder    |
| A lock file of Git, such as `.git/index.lock` in the main folder     | delete it, only when no Git command runs in the repository          |
| A file that Git ignores is in the place of a file from `origin/main` | move or rename it. **Show files** lists it                          |
| A merge or rebase is unfinished there                                | finish or abort it                                                  |
| An agent, SpecFlow or Git uses `main`                                | wait                                                                |
| `main` is checked out in more than one worktree                      | leave it in one                                                     |
| The folder of the worktree with `main` was deleted                   | `git worktree prune`, after `git worktree unlock` when it is locked |
| `origin` has no `main`, or there is no local one                     | fetch, or create it                                                 |
| `main` or `origin/main` changed in the meantime                      | check again what will be moved                                      |

In an unfinished move a part of the files may have moved already, and a commit or a stash would take them
too. The dialog names only the files that are somebody's own; one of them can be half written. SpecFlow
never deletes a lock file: a slow Git command has the same one.

An unfinished move can also stop because its name was taken or because the integration branch in the
settings was changed. The dialog then says what to rename or to set back.

### When the commits have to be moved in Git

Moving `main` back takes the files of these commits out of its folder. SpecFlow does not do it when it needs
them there:

- the commits have files of an active Specification;
- a closed Specification is only in these commits;
- `origin/main` has no SpecFlow configuration that works for this folder.

**Show commands** has the steps for this case. They leave the files where they are, because the folder goes
to the new branch:

1. In the folder with `main`: `git switch -c <name>`.
2. `git branch -f main origin/main`.
3. `git push -u origin <name>`, then create the pull request on the host and merge it.
4. Pull on the Repository page.
5. `git switch main`, only after the pull. Before it the files are not in `main`, and SpecFlow would not
   find them.

Copy the steps before the first one (**Copy all steps**). After step 2 `main` has no unpushed commits, so
the page has no **Move…** to show them again. Until step 5 add no commits in that folder, or push and merge
them too.

## Rights

Every right is asked for at the project. One that somebody has only on a Specification does not count here.

| Without                                                                      | The user                                                                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `repository.view`                                                            | has no **Repository** in the navigation. An address of it says "Access denied"           |
| `repository.fetch`                                                           | sees the last fetch without **Fetch**, and the pages do not fetch by themselves          |
| `project-git.integrate`                                                      | cannot pull `main` or move its unpushed commits, and still sees them                     |
| `spec.push-branch`                                                           | cannot push, create a pull request or mark it as ready                                   |
| `spec.update-branch`                                                         | cannot pull a branch or update it from `main`                                            |
| `spec.merge-change-request`                                                  | has no **Merge…** and no **Close PR…**                                                   |
| `repository.view-worktree`, or `spec.view` for a Specification in the folder | sees how many uncommitted files a branch has, and neither their names nor their contents |
| `spec.view` for a Specification                                              | sees the branch without a link to the Specification                                      |

A page of a branch on which the user may do nothing says it once: "You can only view this page. The project
owner grants the right to change things." When only one right is missing, the reason stands at its action.

## Navigation and Back

The breadcrumbs name the screen a branch was opened from: **Repository › Branch** or **Repository › Branches
› Branch**. On a phone Back stands in the header and leads to the same place. The list of branches comes
back with its search and at the position it was left at, also after a reload or a visit to a Specification.
A page that was opened by its address leads back to the Repository.

When the Repository was opened from a Specification, the navigation keeps
[the way back to it](settings.md#the-open-specification).
