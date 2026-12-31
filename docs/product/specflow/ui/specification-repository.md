---
id: product.specflow.ui.specification-repository
type: product
title: Specification Branch page and branch update
status: current
scope: specflow
areas: [ui]
tags:
  [
    repository,
    git,
    remote,
    pull-request,
    fetch,
    push,
    pull,
    branch-update,
    merge,
    conflicts,
    resolver,
    start-point,
    commit-history,
    uncommitted-files,
  ]
read_when:
  - changing the Branch page of a Specification at /specs/:specId/repository, its sections or its addresses
  - changing the order of the page, what opens first, its lists in full, or what stands beside it
  - changing when Commit, Push, Pull, Update branch or Create PR is held, or the text that says why
  - changing the pull requests shown on the Branch page, what is said of CI and of work outside them, or the next step
  - changing the dialog that creates a pull request, or what its answers say
  - changing the branch update flow, its conflicts, the review of a merge, dialogs, recovery or the branch commit history
summary: >
  The Branch page of one Specification, at /repository: the branch with its last fetch, then what
  needs somebody (a merge that waits, a running update), the open pull request, one row per kind of
  waiting work with its action (uncommitted files, unpushed commits, new commits on the remote and in
  the integration branch), the history and the details, and the changes of what is chosen beside it.
  Its addresses, what it opens first, lists in full, why an action is held, what follows an operation,
  rights, the branch update with its conflicts and the review bound to the content that was shown,
  Abort and recovery.
related:
  - adr.0039-branch-commits-readable-with-repository-view
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - product.specflow.ui.specification-ci
  - product.specflow.ui.project-repository
  - adr.0038-specification-branch-update
  - reference.cli.specflow-specification-commands
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.changes-viewer
---

# Specification Branch page and branch update

`/specs/:specId/repository` (page title **Branch**) shows where the work of a Specification stands: its
pull request, and what is on the disk, in commits that are not pushed, on the remote and in the
integration branch. It is a page about the state of the work first, and a reader of Git data second.
Commit, push, pull, the branch update, a new pull request and its merge start here, and the changes
themselves open beside the page. The rules of the operations are in
[ADR 0038](../../../architecture/decisions/0038-specification-branch-update.md) (branch update),
[ADR 0044](../../../architecture/decisions/0044-git-remote.md) (Git remote),
[ADR 0046](../../../architecture/decisions/0046-pull-requests-of-the-git-host.md) (pull requests) and
[ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md) (what the host merged);
this page describes what the screen shows and offers.

The name **Repository** belongs to the [repository of the project](project-repository.md). The address of this
page and its code still say `repository`. A branch without a Specification has a page with the same parts,
[opened by its name](project-repository.md#page-of-a-branch). Only the page of a Specification has Commit, Update
branch, conflicts, Close and the CI/CD page.

The page is reached from the Specification's navigation (**Branch**) and from the Overview's
Branch block (**Open branch**; the Task page's block has it only while a Git operation is
unfinished) whenever the Specification has a Git checkout. Without one (Git off) neither is offered.

`main` below is the branch the update really merges: `origin/main` where the remote has the integration
branch, the local `main` where it does not. The page says `main` for both; which of them it compares
with is in [Repository details](#repository-details).

## Layout

One column, in the order in which it is read. A part without content is left out, so a branch with
nothing to do is a few lines long.

| Part                                                                | Shown when                                                              | Action                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------- |
| The branch                                                          | always                                                                  | Fetch or Refresh                                  |
| Conflict with `main`, Updating the branch, or [Recovery](#recovery) | a merge waits, an update runs, or SpecFlow lost sight of one            | Resolve with agent, Stop agent or Finish merge    |
| [Pull request](#pull-requests), while one is open                   | there is an open one                                                    | [the next step](#the-next-step)                   |
| [Branch status](#branch-status)                                     | always, once something was changed                                      | one on each row                                   |
| [Pull request](#pull-requests), while none is open                  | one ended, one can be created, or there is something to say of the host | Create PR                                         |
| [Branch history and changes](#history-and-changes)                  | the branch has commits of its own                                       | none                                              |
| Earlier PRs, closed                                                 | there is more than the one above                                        | none                                              |
| [Repository details](#repository-details), closed                   | always                                                                  | Pull of the local `main`, Update from start point |

An open pull request stands before the status, because the rest is read against it. Without one the
status is what the reader needs, and the pull request that ended stands after it. The place of an open one
is kept while the pull requests are read, so nothing moves down when they arrive.

**The branch.** Its whole name, and under it where it goes and the age of the data: "To main · last fetch
10:42" with **Fetch**, or why the data is old, with **Refresh**.

On a 375 x 812 phone the pull request and the whole status fit on the first screen, and during a merge
with many conflicts the title of the pull request still does ([the limits](#files-of-a-merge)).

### Branch status

One row for each kind of work that waits, in this order, and only when there is some:

| Row                                            | Opens                                                   | Action                  |
| ---------------------------------------------- | ------------------------------------------------------- | ----------------------- |
| "**3** uncommitted files", when no merge waits | the files with their state (`M`, `A`, `D`, `R`)         | Commit                  |
| "**2** unpushed commits"                       | the commits with title, author and time                 | Push                    |
| "**1** new commit on origin"                   | the same                                                | Pull, or Pull and merge |
| "**5** new commits in main"                    | the files that both sides changed, and then the commits | Update branch           |

The row opens and closes its list in place and is a button of its own, apart from the action beside it;
both are 44 px high on touch. All rows start closed on a phone. Where the changes stand beside the page,
the row that holds what is shown starts open; when the reader closes it, the row carries the mark of the
hidden entry. Under the unpushed commits stands "2 more commits are on another branch on origin." when the
open pull request leaves out more than them. [Why an action is held](#why-an-action-is-held) stands under its row and describes the button.

- **Commit** opens the dialog of the Overview's Branch block
  ([what the block says](specification-overview.md#what-the-branch-block-says)).
- Under two or more commits **All changes** opens what they change together.
- The row of new commits in `main` says "Conflict in 2 files" also while it is closed, and names them when it
  opens: Git tries the merge without touching the checkout, and a file in conflict can be read before
  anything is merged. When Git expects no conflict or could not find out, the open row says how many files
  changed on both sides. While an update runs or waits on a conflict the row says "These commits are being
  merged."

What needs nothing is one quiet line at the end: "Everything is committed and pushed.", "The branch is up to
date with main.", "All changes are in main." The second is said only after a fetch that succeeded, and none
of them before its read. When `main` no longer has work that was merged, a second line says so with the
attention icon: "main no longer has the changes from #80 in 2 files." It is there only when nothing else of the
branch waits: no uncommitted files, no unpushed commits and no open pull request. The line is left out while an operation is open or runs. The answer of
[an operation](#after-an-operation) takes the same place.

### History and changes

**Branch history and changes** ("149 commits, 38 files", without the numbers while a pull request is open)
opens the list of its commits in full. It has a search, and before
the commits it answers two questions separately, because after a squash merge they differ:

- how many files have changes that are not in `main`: **All changes**, or "38 files with changes that are not
  in main" for a branch with merged work. When all of them are there it says "All changes are in main". When
  that cannot be known, it says why and offers **Changes of the whole branch**. When `main` took merged work
  back, for example with a revert, a row says in how many files;
- how many commits the branch has in its history ("18 commits, 11 of them merged with #82").

**Commits with their Tasks and agents** leads from here to the [commit history](#commit-history). A user who
may not see the changes gets that history at once.

### Repository details

The repository, the checkout (the Specification's worktree or the main project folder), the remote with its
host, the target branch, what the branch is compared with, and the Specification branch when the checkout is
on another one. Three things are only here:

- the state of the local integration branch, which other tools read, with **Pull** for a user who may
  integrate. With commits of its own it cannot be pulled, and the row says that. They can be
  [moved to a new branch](project-repository.md#moving-unpushed-commits-to-a-new-branch) on the Repository of the
  project;
- how many merged files `main` changed later;
- **Update from the start point…** ([below](#update-from-start-point)).

### The changes beside the page

What is chosen opens beside the page in the [Changes viewer](changes-viewer.md), or as the
[commit history](#commit-history). The pane is never empty: it has the changes, the shape of a diff while
they load, or a sentence that says why there is nothing.

**All files of a set open together**, whatever was pressed: the files of a pull request, of a commit or of
commits taken together, the uncommitted ones, the ones of a merge. A chosen file is scrolled to among
them, as [Jump to file](changes-viewer.md#jump-to-file) does; pressed again, it is scrolled to again. The
files pill of the changes has the whole list and its search, so the page has no list of files in full.

The page's column is 384 px wide, 460 px from 1 532 px of workspace width and 520 px from 2 032 px; the
changes have the rest. On a phone, and wherever the workspace does not split, a row opens the changes as a
screen over the page, and Back returns to the page.

**What is open first**, in this order: a merge that waits (its first file to resolve, to choose, then to
review), the files that a lost update left, the open pull request, the uncommitted files from the first one
in the order of the file tree, new commits on `origin`, unpushed commits, a conflict that the update would
meet, the changes of the branch, the last pull request, the history. Until it is known whether there is an
open pull request, the pane loads and opens nothing else; one that could not be read, or whose commits are
not in this repository, does not hold up the rest. New commits in `main` open only when asked for, because
they are not in the branch. Data that is read later does not replace what somebody already reads. When that
is gone, the next one in this order takes its place.

**Show all.** A list of eight or more rows shows the first five and **Show all (120)**; the files of a
merge have [limits of their own](#files-of-a-merge). For files it opens all changes of the set. For commits
it opens the list in full with a search in the place of the page's parts; **Branch** above it leads back to
where it was opened. Only a press or an address opens a list, never the page by itself: the pull request and
the status would be gone. From 2 732 px the list stands in a column of its own between the page and the
changes. Long lists of commits are read page by page. A user who may see the names of files and not their
changes has the names in full as such a list.

### Addresses

What somebody chooses is in the address, so a link or a reload opens the same. An address without a choice
opens what needs a decision at that moment.

| Search | Value                                                                                                                             |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `show` | `uncommitted`, `commit`, `unpushed`, `origin`, `incoming`, `conflict`, `outside`, `pull`, `branch` or `history`                   |
| `item` | the path of a file, the id of a commit or the number of a pull request; with `branch`, `taken-back` for the work `main` took back |
| `file` | a file of the commit or of the comparison, where the changes open                                                                 |
| `list` | a list of commits in full: `unpushed`, `origin`, `incoming` or `history`                                                          |

A value the page does not know is ignored. A link with a list of files (`uncommitted`, `conflict`,
`outside`, `pull`, `branch`) opens the changes of these files. A file that is no longer in its set does
not take the others away: the changes stay open where they are, or open at the top. When nothing of the
set is left, or a commit or a pull request is not there, the pane says so and what to choose instead. Links
to the former Changes page (`/specs/:specId/changes`) lead to the same changes here: without a source or
with `source=base` to `show=branch`, with `source=uncommitted` to
`show=uncommitted`, with `source=mr` to `show=pull`.

## Why an action is held

An action that cannot start keeps its place, and one reason stands under its row or heading. It names what to do
first and, where that is on another page, leads there:

| Reason                                                  | Example                                                                  | Leads to    |
| ------------------------------------------------------- | ------------------------------------------------------------------------ | ----------- |
| Something else comes first                              | "Commit or stash 2 files first.", "Pull first: origin has 1 new commit." |             |
| The settings of the project or of the remote prevent it | "The project settings protect the branch release. Push it in Git."       |             |
| The agent waits for the owner                           | "The agent stopped and waits for your decision in the session."          | the Session |
| A document's commit failed                              | "The document's commit failed. Retry it in Documents."                   | Documents   |
| SpecFlow could not compare                              | "Couldn't compare the branch with origin."                               | a new read  |
| The user does not have the right                        | "You don't have the right to push. The project owner grants it."         |             |

What holds the whole page is said once, above the branch, with the actions that wait: "The agent is
working. Commit and push will be available when it finishes." The same place names a Git operation started
outside SpecFlow, another operation of SpecFlow, an agent whose outcome is not known, and a user who may
only view. While a merge or an update has its own part of the page, that line is not there, and the row says
what it waits for: "You can push after the merge." A read that is on its way holds the button without a text.

While the Specification is being closed the same place says "Closing the specification" and under it what the
closing does or waits for, in the words of [Now](specification-overview.md#actions-of-finished-work) ("PR #83
with the archive is waiting for CI."), with **Open Overview**. It has a spinner while the closing goes on by itself, a warning icon when it waits
for somebody, and a red one when something failed. The page offers no action but Fetch, also no merge of an
open pull request, which is not called ready to merge then: its changes can still be read.

The Engine and the Runtime decide what can start and check it again when it does; the page only says it.

## After an operation

An operation of the page ends with its answer: its dialog closes, or says why nothing happened, and nobody
waits for what the page reads after it. The line at the end of the status then says what was done: "Pushed 3
commits.", "Pull finished.", "Merged main. A push updates the PR.", "Merge of main aborted. The branch is
back at 1a2b3c4." It is always the last operation: a push or a pull after an update takes its place,
also the push that a new pull request needed.

Until the new state is read, commits that were just pushed, pulled or merged are not shown as if they
still waited, and actions that depend on it are held. **Fetch** and the changes stay available; a fetch
holds nothing back, because it changes neither the branch nor its files. After a push the host still
answers about the version before it, so the page says "Waiting for CI of the new commit" until the host has
the first check of the pushed commit. After two minutes it says what the host answers, or "This is the PR
before the push." when the host still has the old one. The Branch and CI/CD pages and Now say the same,
whichever of them pushed.

When the reader started, finished or aborted an update here, the page leaves the earlier choice and opens
anew: at the first conflict of a merge that stopped, or at the merge commit. Nothing that happens in the
background does that.

A dialog gives the focus back to the button that opened it. One that the CI/CD page asked for gives it to the
same button here: **Update branch** in the row of new commits, or **Create PR**. When that button is gone, the
focus goes to the action of the merge that stopped, else to the branch.

**A read that fails** is not a failed operation. The line under the name of the branch says what could not be read
("Couldn't read the files.", "Couldn't check the remote.", "Couldn't read the repository.") or how old the
data is ("Couldn't refresh the data, this is from 10:42."), with **Refresh**, and it stays while the page
reads again. Nothing is called committed, pushed or up to date without its read, and after an operation the
actions wait until the data is refreshed.

## Rights

| Without                                                             | The page                                                                                                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `repository.view` for the project                                   | names the files and says how many commits there are. Nothing opens except the history                                        |
| `repository.view-worktree` (`canViewWorktree` of the checkout read) | names the uncommitted files and those of a merge with their states, and does not open them. Commits open                     |
| the right to an action, such as `spec.push-branch`                  | holds the action with "You don't have the right to push. The project owner grants it.", once for a user who has none of them |

A file that does not open has no chevron, and the page never opens one first. For an address that names one,
the pane says "You have no access to the contents of uncommitted files" and "The project owner grants it."
The rules are in [ADR 0039](../../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md).

## Git remote

**Fetching.** The page fetches when it opens and when its window gets the focus back, at most once a
minute and never on an interval or under an open dialog. **Fetch** fetches at once. Update branch, Update
from start point and Pull and merge fetch when their dialog opens; the dialog waits with "Fetching from
origin…". A fetch that fails keeps the last state and says why in one line ("Cannot reach origin. Data from
07:15."); what Git printed is behind **Details**.

**Push.** The first push of a branch opens **Publish branch**: the branch, the remote repository ("origin ·
github.com") and "5 commits to push", with the commits behind **Show commits**. A push that failed says
under its row what stopped it (the pre-push hook, the remote, no connection, no access), with Git's
own text behind Details. The message goes with the next push, pull or fetch. When the remote has the branch
at an older commit although none of the commits is new there, the row says "The branch on origin is
behind." Nothing is pushed from the integration branch.

**Pull** moves the branch forward when only the remote has new commits. When both sides have commits of their
own, the row says "The pull merges them with your commits." and the action is **Pull and merge**: the
branch update with `origin/<branch>` as its source, so its conflicts, Finish and Abort are the ones below.
Its confirmation says how many commits come from the remote, how many files changed on both sides, and
that conflicts are resolved before the merge is finished. When somebody else changed this Specification's own
records on the remote's side, the merge is held and has to be made in Git. After a rebase the remote still
has the commits it replaced here, and the records in those do not count. The confirmation then adds: "Changes
removed from this branch earlier can come back."

## Pull requests

The open pull request of the Specification's branch, or the one that ended last, as the Git host has it
("Merge request" on GitLab). Its title opens its changes beside the page. When its commits are not
in this repository, the pane says so and links to its page on the host. One that brings nothing any more has no
changes to show: the pane says "All of the work is already in main" with the same link. The others are behind
**Earlier PRs** near the end of the page.

Under the title of an open one stands what can be known without opening anything:

1. **CI and the size of the pull request** in one row: "CI passed", then "149 commits · 38 files · +1204 −310".
   On a phone the numbers go under CI, never one part of them alone. They are the pull request's own: the
   commits as the host counts them, the files and lines as the changes beside the page do. A number that
   nobody can say is left out. The row of the branch's history has no numbers then, so there is one set of
   them. Passed CI is grey here.
2. **What it leaves out and what the host says**, in at most two lines with one icon, the more important one
   first:
   - "The PR leaves out 2 commits and 3 files.": the commits that its branch on the remote does not have,
     also when another branch of the remote does, and without the ones of `main`; with a note when all those
     commits have only SpecFlow's own files. That can be more than the unpushed commits of
     [Branch status](#branch-status), whose row then says where the others are. It has a warning, for
     commits with SpecFlow's own files alone a neutral icon, and comes with nothing green;
   - the host's reason against a merge, the first one it gives, also while CI runs. A conflict, requested
     changes, open conversations and the host's rules come before what is left out; a missing review, a branch
     behind `main` and the queue after it.

| The host has                                          | The page says                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| failed checks                                         | "CI failed · 1 of 5 checks failed" when only one check has not passed, else "CI failed"                                |
| running checks                                        | "CI running · 3 of 5 checks"                                                                                           |
| a conflict                                            | "Can't merge: conflict with main"                                                                                      |
| a conflict that is being solved here                  | "The version on GitHub still conflicts with main."                                                                     |
| everything, ready to merge, and no closing goes on    | "PR ready to merge", the only green one                                                                                |
| a version ready to merge, while something is outside  | "The version on GitHub is ready to merge."                                                                             |
| a commit pushed from here, none of its checks started | "Waiting for CI of the new commit" for two minutes, in place of the result                                             |
| no result of CI                                       | nothing about CI                                                                                                       |
| not yet the commit that was just pushed               | the same, or "Checking the PR…" for one without CI; then "This is the PR before the push."                             |
| another commit than origin, without a push from here  | "The PR status is about another commit than origin. Fetch to read it again.", or "Checking the PR…" while a fetch runs |

When all of the work is in the integration branch and the open pull request goes there, the second part is "All of
the work is already in main", whatever the host says against a merge. One into another branch keeps its own
state, and [Branch status](#branch-status) says that everything is integrated.

The read has the number of checks that passed and of all of them, not of the failed ones, because the rest can
still run. The names of failed checks are on the CI/CD page. What it leaves out is said only when both the files and
the remote were read: one half alone would look like all of it.

The green one needs everything on the host as of now. It is not shown while a merge, an update or another Git
operation is open, nor over data of an older read. The files of an update that SpecFlow lost sight of count as
uncommitted ones; those of an open merge do not, as its own part of the page has them.

**Open CI/CD** leads to its checks on the [CI/CD page](specification-ci.md). It stands under the lines, or
beside the heading when it is the next step.

### The next step

It is [the next action](specification-overview.md#actions-of-finished-work) of the branch, by the same rule as in
**Now**. An open pull request has at most one, the first of these that applies:

| What is there                                                                         | What is offered                  |
| ------------------------------------------------------------------------------------- | -------------------------------- |
| a Close goes on, or an agent, an update or another Git operation works                | nothing: Now or the page says it |
| uncommitted files                                                                     | "Next step: Commit"              |
| the host or the remote could not be read                                              | nothing: the page says it above  |
| all of the work is in the integration branch, and its branch on the remote has more   | "Next step: Pull"                |
| all of the work is in the integration branch                                          | "Next step: Close specification" |
| the branch and its own one on the remote both have new commits                        | "Next step: Pull and merge"      |
| commits with code that the pull request leaves out                                    | "Next step: Push"                |
| a conflict with `main`, or a branch behind it                                         | "Next step: Update branch"       |
| CI that runs, waits, has not started or failed                                        | the button **Open CI/CD**        |
| a draft that misses at most a review                                                  | the button **Mark as ready**     |
| a missing review, a stack or another thing that only the host or people end           | the button **Open PR**, to host  |
| nothing missing, and the user may merge                                               | the button **Merge…**            |
| a merge queue, a merge set on the host, the host still checking, no right in SpecFlow | nothing                          |

- "Next step: …" is a link to the button of that name in [Branch status](#branch-status). It moves the focus
  there and starts nothing, so one step has one button. When that button is held there is no link: its row says
  why. When the host knows of commits in `main` that the last fetch did not bring, the link says Fetch.
- "Next step: Close specification" leads to the Overview, where the button is. It is named only once the
  workflow has ended. SpecFlow does not ask for another merge then: the Close
  [closes the pull request](specification-overview.md#a-closed-specification). Without an open pull request
  the link stands at the end of [Branch status](#branch-status).
- The row of new commits in `main` is not shown when the next step is to close the Specification, nor once it
  is being closed: the branch does not need them.
- What only the host can say does not count while it answers about another commit.
- **Merge…** opens the same confirmation as on the [CI/CD page](specification-ci.md). When the host allows the
  merge although something else comes first, it is a text action beside **Open CI/CD**: what the pull request
  leaves out never blocks a merge, and the confirmation names it. While that is not known, because the branch is
  read again after an operation or that read failed, the text action is held and an open confirmation says so.
- While a merge runs, or nobody knows how it ended, that is said in the place of the lines under CI, and there is
  no next step.
- No other step depends on the Tasks. This page is about the branch; **Now** names the next Task.

One that ended says how: "Merged yesterday", "Closed today", or "Merged into `release/1.4`" for another
branch than the integration one. Work that is newer than it is "It leaves out 1 commit." The commits that a
squash merge took over are never counted as waiting.

**Create PR** stands beside the heading when the branch has something to propose
([below](#creating-a-pull-request)). When a new one has to wait, the reason is under the heading, as for
[every held action](#why-an-action-is-held). "Update the branch first." does not mean that there is new work:
the Runtime also answers `update-first` when it cannot tell. While a rebase is unfinished the pull requests
stay listed and none is created.

When the host does not answer, one line under the heading says why, as on the
[CI/CD page](specification-ci.md#when-the-host-does-not-answer), and the last rows stay. Two things are said
even before any pull request is known: that somebody has to sign in, and that the host has never answered,
as there may be pull requests then.

**When they are read again.** The page reads them as the CI/CD page does, and also after Update branch, Finish
and Abort, Pull, Push, a fetch, a commit, a workflow or Task command and Close, whatever the answer. Saving a
document does not by itself, but when SpecFlow commits it, the next read of the checkout finds the new
commit. The Runtime repeats the host's answer for 15 seconds, so an action by itself sends no request to the
host in that time, except after a push, another write to the host, or a fetch that moved the integration
branch.

What another window, an agent or a terminal does has no event. The page reads the checkout every 20 seconds
and on focus. When the commit of `HEAD`, the unfinished Git operation or what holds the checkout (an
operation of SpecFlow, an agent) is not what it was, or contradicts what the page shows, the page reads the
branch, its remote and the pull requests again. A changed file alone does not cause that, and the page's own
update leaves the branch as it is until the update answers. The page also reads the status of the branch each
time the user comes back to the window, because a file changed in the editor can end what holds it, but not
while its own update runs.

### Creating a pull request

The Runtime decides when there is something to propose (`create` in [Change
requests](../../../reference/api/change-requests.md#when-a-new-one-makes-sense)). While any pull request
of the branch is open, whatever its base is, creating is not offered. One that was opened after the
dialog read the form stops the request only when it goes into the same base. While the
branch has to be pulled first the button is held, and the way on is the row of new commits on `origin`: **Pull**,
**Pull and merge** on a branch that diverged, or a merge in Git when the remote changed the records. When somebody pushed after
the dialog opened, there is no form any more: "Cannot create a pull request", "The branch on origin has
new commits. Check the branch status on this page."

Under its heading the dialog names both branches (`feature/calendar → main`), whole also on a phone. It
has the title and the description, both filled in by the Runtime for the user to change, and **Create
as draft**. The description is Markdown: a field with highlighting, and one button that switches to the
preview (**Show preview**) and back (**Edit the description**). The title grows with its lines: Enter
sends the form, and pasted line breaks become spaces. A line says what the push sends ("The push sends
5 commits" or "… a new branch, 5 commits"), with the commits on request. Files without a commit are a
warning in one line, "The PR leaves out 2 uncommitted files", with the files on request. Both open
[the lists of the merge dialog](specification-ci.md#merging): five rows, then up to twenty, then a link to
all of them on this page. What was typed stays when the link closes the dialog. The button says
what it does: **Push and create PR**, or **Create PR** when nothing is left to push, also after a
refusal.

The focus goes to the title when the form is read for the first time. The dialog has one size in every
state, and the title and the description do not move: only the height of the description changes. While
the request runs, while it is not known what came of it, and when there is no form any more, both stay
in their places as text, the description rendered. The lines about the push and the uncommitted files
are hidden then.

Under the texts stands what the request does. With a push it is a bar of three steps: **Checking the
branch**, **Pushing to `origin`** and **Creating the pull request**; without one, only the last as a
line with a spinner. The page asks for the step of this request once a second, one read at a time, only
while the request runs and the tab is visible. A step never goes back. A read that fails or does not
know the request leaves the last step. It starts at the first one; when no read has told a step for
three seconds, one row says "Creating the pull request" without a bar until one does. Only the answer
of the request says that none was created. Meanwhile the dialog cannot be closed and has no X, and the
form cannot be sent again.

What the user typed stays until one is created: after a refusal, an answer that never came and a closed
dialog. After every answer the form is read again, and its button waits for that read, so another
request sends only what is left: after a push that succeeded it has none, and the Runtime looks for an
open one first. After a refusal the bar shows in red the step at which a request with a push stopped,
when that is known, with the reason under it.

| Answer                                          | Says                                                                                                                                                                                                                                                                                                                                                                                                                                        | Action                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Created                                         | The dialog closes, and the new one is on the page at once, with the focus                                                                                                                                                                                                                                                                                                                                                                   |                             |
| One into the same base is open already          | "The pull request already exists"                                                                                                                                                                                                                                                                                                                                                                                                           | **Open #82**                |
| One into another base is open                   | "This branch already has an open pull request", "#82 goes into main."                                                                                                                                                                                                                                                                                                                                                                       | **Open #82**                |
| Not created                                     | "Pull request not created", whether the push succeeded, and the reason                                                                                                                                                                                                                                                                                                                                                                      | The button of the form      |
| The host has no drafts                          | The same with "This repository does not support drafts."; the choice stays checked, and it is remembered until the dialog is opened again                                                                                                                                                                                                                                                                                                   | **Create PR without draft** |
| The push failed or the remote could not be read | "The push failed" only when that is certain: it was refused or blocked, or Git had no access while it pushed. Otherwise "Pull request not created": the connection broke or timed out, so the push may have arrived, or only a read of the remote failed. Then the reason, such as "Git has no access to `origin`." After a push that surely succeeded the reason starts with "The push succeeded.", and the bar stops at the creating step | The button of the form      |
| The branch changed, or a push is needed         | "The branch has changed" or "A push is needed first", with the form as it is now                                                                                                                                                                                                                                                                                                                                                            | The button of the form      |
| No answer, or another request creates one       | "It is not known whether the pull request was created" or "… is already being created"                                                                                                                                                                                                                                                                                                                                                      | **Check again**             |

**Check again** reads the list and the form once the Runtime asks the host anew, and waits for nothing
else. One that is there, into the same base, opens on the CI/CD page; without one the form is back.
Closing the dialog ends **Check again** and the read of the form: a late answer changes nothing in the
next opening.

The start, each new step and the outcome are announced once to a screen reader. A paste over the limit
of the description inserts what fits.

## Updating the branch

**Update branch** opens a confirmation: it merges `main` into the branch and creates a merge commit; nothing
is pushed. The dialog says, in this order:

1. The one status with an icon. It is the first of: the branch changed since the preview or could not be read
   again; what holds the update; "Conflict in 2 files", when Git found out that the merge stops; a warning
   about Project Home files under `.nevo/` (with the runs that stop because their workflow changed) or about
   stashes that may not apply cleanly afterwards. Files, runs and stashes are listed on request; further
   warnings are lines without an icon. Without any of them the merge commit is the status.
2. The facts: the new commits with "no conflicts" or the number of files changed on both sides, and the other
   Specifications in the same checkout. While saved document changes are still to be committed, "no conflicts"
   is not said, because Git has not tried the merge with them.
3. **Details**, closed at first, when there is more to say: the merge commit, what happens with conflicts, and
   the saved document changes that are committed first.

When no integration branch is set, or neither the remote nor the repository has it, the page has a section
**Target branch** with the fix (`git.integrationTargetBranch`) and the local candidates.

**After a merged pull request** the preview knows what the host merged
([ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md)) and can say two more
things. Both name the pull requests and list their files on request. A list of more than 10 scrolls
in itself, with the number of all files above it.

- `main` no longer has a part of that work, for example after a revert. This is then the status of the
  dialog: "`main` no longer has some of the changes from #82", with two choices, **Keep them on the
  branch** and **Remove them from the branch too**. Neither is preselected. **Update branch** without a
  choice sends nothing: the focus goes to the choices and one line under them says "Choose what to do
  with these changes." With the second choice the button is **Update and remove**. Other warnings are lines without an icon, and they
  follow the choice. When the work cannot be kept there is no choice: the status says "The update
  removes them from the branch too. To keep them, merge `main` in Git."
- `main` has other text for some of those files by now: "`main` has a newer version of 2 files from
  #82", a plain line among the facts. Nothing is asked.

When the Runtime could not tell which changes the host has merged (it does not answer, or the merged
commits could not be fetched), a plain line among the facts says so: "It could not be checked which
changes of this branch are already in `main`." The update goes on as usual.

The choice waits while the branch is fetched. When the preview is read again under the open dialog, an
answer stays if the question is the same (the pull requests, the files and what removing them does);
another question has to be answered anew, and so has each opening of the dialog.

Neither shows while the preview is out of date or something holds the update. **Update branch** on the
[CI/CD page](specification-ci.md#whether-it-can-be-merged) opens this dialog as well; when the branch
turns out to be up to date after the fetch, the page says so and no dialog opens.

While the update runs, the dialog shows a bar of three steps and the name of the current one: **Checking the branch**
(the Engine compares the branch with `main` again before it reserves the update, often the longest
part), **Merging `main`** and **Committing the merge**. The dialog keeps its height from the first step to the last. The page asks only for the stage of this update, every half second and only while
the request is in flight; the branch itself is not read meanwhile. A merge that stops in conflicts
closes the dialog and shows them. Behind the dialog, and after a reload, the page shows the same steps in the
part **Updating the branch**, before the pull request.

### Update from start point

Behind **Repository details**, for a branch whose start commit the integration branch may contain by content
(for example after a squash merge). It is never preselected and SpecFlow does not claim to have
detected a squash. The dialog shows the files changed on both sides for both bases and how many
files lose work. On request it lists every file of the start commit whose integration-branch version
wins, marked as "your change is dropped" or "its version replaces yours", with where the branch
started. Under the list, a copyable
`git diff <start commit> <integration commit> -- <path>` lets the owner inspect a file locally.
The owner confirms "I confirm the work of `<commit>` is already in `main`" before it runs.

## Conflicts

A merge that stops shows **Conflict with main** right under the branch, with the files in conflict and their
state: To resolve, To choose, Chosen, Resolved, Reviewed or Staged. A triangle marks what still needs an
answer, a grey tick what has one, and a green tick what somebody has read. The list has the state alone; the
answer is given [under the diff](#checks-and-review). There a file that Git left without markers says what
happened ("One side deleted this file, the other changed it.") and offers **Keep the file**, **Keep it
deleted** or **Keep the version that is in the worktree now**. Another version is chosen in Git (`git add`,
`git rm`). A file with conflict markers opens beside the page with the lines of both sides named after their
branches; a resolved one opens with what the merge commit will change in it. All files in conflict open
together, and the ones changed outside the conflict together too.

The heading has the one way forward, and the line under it says what that waits for:

1. **Resolve with agent**, while a file has conflict markers. The files can as well be edited in an IDE or
   a terminal: Git's own mid-merge state is kept, so merge tools work.
2. **Stop agent**, while an agent works.
3. **Review files**, while a version is to be chosen or a file outside the conflict to be decided, which the
   line asks for. It opens the next such file, where its answer is. **Finish merge** stands there, held, when
   the files do not open here or when staged changes have to be taken out of the index first.
4. **Review files**, until every file of the merge commit is reviewed ("Reviewed: 12 of 38. Then you finish
   the merge."). It opens the next one.
5. **Finish merge**.

A file that is another one since its review is named there, and how far the review is after it: "api.ts changed
after the review. Review it again. Reviewed: 12 of 38."

**Resolve with agent** asks for a **New session** or an **Existing session**. A new one takes the agent
configuration of Run with agent. An existing one is named only after that choice: its agent and title, and
with two to choose from a list where one that cannot be continued now says why. If the chosen session
becomes busy or is removed while the dialog is open, it stays the choice, the dialog says why and **Start
agent** is disabled; it never moves to another session or to a new one. The sessions are read again when the
dialog opens and when the owner comes back to the tab. The agent edits the conflicted files and may run the
project's checks; only the owner finishes or aborts. While it works the section leads to its Session. When
the agent was stopped, or stopped by itself, the section says so and that its changes are still in the files.

### Files of a merge

The files that still need something stand first: to resolve, to choose, then the finished ones. A list that is
cut has the files that are not reviewed before the reviewed ones. So that a merge with many files does not push
the pull request off the screen, a page in one column shows only a few, and **Show all (38)** opens all of them
as changes:

| The merge                                     | Files in conflict shown | Changed outside the conflict |
| --------------------------------------------- | ----------------------- | ---------------------------- |
| Something is still to resolve or to choose    | 3                       | one closed row               |
| All are done, changes outside wait for a word | 1                       | an open row with 3 files     |
| All are done, nothing outside waits           | 3                       | none, or the closed row      |

Another line above the list, for example that the agent was stopped, takes one file from the longer of the two
lists. The link never stands for one row. Beside the changes both lists have the usual five of eight.
Without `repository.view-worktree` the page shows every file of the merge, because nothing opens.

**Stop agent and abort merge…** asks for confirmation, stops the agent first and aborts only once its stop is
confirmed. If that cannot be confirmed, the merge stays open: "It is not known whether the agent stopped. It
may still change files." with **Stop again**.

### Checks and review

The Engine checks that no conflict markers are left and that nothing else goes into the merge commit.
Whether the resolution is right is the owner's judgement.

- The row "**1** file changed outside the conflict" lists files that changed since the merge began and are not
  in conflict. It opens by itself when the last conflict is resolved. Each file can
  be included in the merge commit or undone. Files that are in the index already are taken out of it in Git.
- Every file of the merge commit is answered for on its own, under its diff: **Mark as reviewed**. A file that
  needs a choice says there what happened and has the choice in that place (**Keep it deleted**, **Include in
  the merge commit**); one press makes it and marks the file. No answer stands for several files.
- A file that cannot be answered for yet says what it waits for in the same place, with the triangle and
  without a button: "To resolve".
- On a phone, where the changes cover the page, the line of the answer ends with "12 of 38".
- [Jump to file](changes-viewer.md#jump-to-file) shows the state of every file, as the icon that the page has
  for it, and "Reviewed: 12 of 38".
- A count among the changes is of the files shown there, the same number as on their files pill: those in
  conflict, or those changed outside the conflict, included in the merge commit or not. The count under the
  heading of the page is of the merge commit: all files in conflict, with the ones outside it that are included
  or staged. Without files outside the conflict both are the same.

A mark is the owner's word about the content on the screen. The button of a file is held until its own diff is
on the screen and is as new as the file on the disk; a collapsed file has no button, and a large one has to be
shown with **Load diff** first. After the press the next file that waits for an answer is scrolled to and its
header has the focus; a key that is held down, or a double click, marks one file only. After the last file the
focus is on **Finish merge**. A marked file says **Reviewed** and has **Undo**, which takes back the whole
answer, the choice included.

The marks stay in this tab when the page is loaded again (`sessionStorage`, by person and by merge). Each one
names the content that was shown, so it falls when the file has another. They only save the reading: the
Engine decides what it takes.

**Finish merge** sends the marks with what was shown of every file: the digest of its content, or that the
file does not exist, that its content was not shown here, or that it is as in the last commit, so the list of
uncommitted files does not name it. The Engine compares this with what it would commit, the executable bit of a file and the commit of a
submodule included. When a file is another one, whoever changed it, nothing is committed: the page names the files ("api.ts changed after the
review. Review it again."), takes their marks away and shows the new content; the other marks stay. A change
that the page notices by itself does the same, also when the file is then changed back.

Files that Git resolved the way they were resolved before (`rerere.autoupdate`) are in the list too, as resolved
ones, and are reviewed like the others.

A merge without a conflict waits only when SpecFlow stopped before it recorded that Git had merged. The heading
is then **Merge with main** and nothing is offered to an agent. One tick, **The changes of this merge
are reviewed**, stands for all of its files. It falls with every change of the merge. The uncommitted files open
beside it, and with **View merged files**.

Without `repository.view-worktree` the files do not open here, so there is no diff to answer under. The list
then has what happened and a checkbox under each file that needs a choice, and one under each file outside the
conflict (**Include in the merge commit**). After that the page asks for a review in the editor with one tick
for all of them, **The resolved files are reviewed**, and their content is sent as not shown.

While the merge cannot be finished, the first of these reasons stands under the heading: a version to choose,
staged changes, changes outside the conflict, a check that could not be read, the files to review, changes that
are still loading or are older than the files, files that Git cannot stage. Where the answer is under a diff, a
check that could not be read and changes that are older than the files come before it: **Review files** is held,
and the line says why, with **Refresh** under it. An answer the Engine can no longer take, such
as a file kept earlier and staged since, is dropped before it is sent.

### Abort

**Abort merge…** asks for confirmation and lists what it discards: the resolution of the conflicts, staged
changes outside them and files changed since the merge. New (untracked) files stay. The line at the end of
the status then says at which commit the branch is again, or that Git did not confirm it.

## Recovery

When SpecFlow restarted during the merge or Git shows a state the update did not expect, the section **Merge
of main** says so and offers **Check again**; the merge can be neither finished nor aborted before that. What
the merge left on the disk can still be opened. A merge that was committed or aborted with plain Git is
named as such, and Check again records it without changing any file.

## Commit history

**Commits on this branch (N)** opens from **Commits with their Tasks and agents** in
[Branch history and changes](#history-and-changes). It lists `main..HEAD`, read only, 50 entries and then Show more, on a timeline grouped by day. Each entry shows
the Git author apart from the agent and model and the Task recorded for it (the Task links to the Task page
when it exists). An agent attempt's commit (`Nevo-Action: attempt-commit`) has the agent mark and "Agent:
Claude Code · Opus 4.7": its trailers record only the model, so the tool is the provider whose catalogue
lists that model, and the model alone is named when no single provider lists it. Merge commits are shown; an
update merge is titled "Update from `main`" and names each resolver Session with its agent. The heading line
states only the Git fact "Not in `main`'s history": after a squash merge, earlier commits may already be in
`main` by content.

**View changes ›** at the end of an entry's commit line (time, author, short SHA) opens the
[Changes viewer](changes-viewer.md) on that commit, a merge commit compared with its first parent. Back
returns to the history. It is offered on every entry, or on none: only with `repository.view` for the whole
project.
