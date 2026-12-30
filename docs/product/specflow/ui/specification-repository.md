---
id: product.specflow.ui.specification-repository
type: product
title: Specification Repository page and branch update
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
  - changing the Repository page of a Specification at /specs/:specId/repository, its sections or its addresses
  - changing what the page shows first, its lists in full, or what stands beside it
  - changing when Commit, Push, Pull, Update branch or Create PR is held, or the text that says why
  - changing the pull requests shown on the Repository page
  - changing the dialog that creates a pull request, or what its answers say
  - changing the branch update flow, its conflicts, the review of a merge, dialogs, recovery or the branch commit history
summary: >
  The Repository page of one Specification: the branch with its last fetch, then only the sections
  that have something (a merge that waits, uncommitted files, unpushed commits, new commits on the
  remote and in the integration branch, pull requests, the branch against the integration branch,
  Repository details), and the changes of what is chosen beside it. Its addresses, what it opens
  first, lists in full, why an action is held, what follows an operation, rights, the branch update
  with its conflicts and the review bound to the content that was shown, Abort and recovery.
related:
  - adr.0039-branch-commits-readable-with-repository-view
  - adr.0044-git-remote
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - product.specflow.ui.specification-ci
  - adr.0038-specification-branch-update
  - reference.cli.specflow-specification-commands
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.changes-viewer
---

# Specification Repository page and branch update

`/specs/:specId/repository` (page title **Repository**) shows where the changes of a Specification are:
on the disk, in commits that are not pushed, on the remote, in a pull request, in the integration
branch. Commit, push, pull, the branch update and a new pull request start here, and the changes
themselves open beside the page. The rules of the operations are in
[ADR 0038](../../../architecture/decisions/0038-specification-branch-update.md) (branch update),
[ADR 0044](../../../architecture/decisions/0044-git-remote.md) (Git remote),
[ADR 0046](../../../architecture/decisions/0046-pull-requests-of-the-git-host.md) (pull requests) and
[ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md) (what the host merged);
this page describes what the screen shows and offers.

The page is reached from the Specification's navigation (**Repository**) and from the Overview's
Repository block (**Open repository**; the Task page's block has it only while a Git operation is
unfinished) whenever the Specification has a Git checkout. Without one (Git off) neither is offered.

`main` below is the branch the update really merges: `origin/main` where the remote has the integration
branch, the local `main` where it does not. The page says `main` for both; which of them it compares
with is in [Repository details](#repository-details).

## Layout

One column of sections, from the files on the disk to the integration branch. A section without content
is left out, so a branch with nothing to do is a few lines long.

| Section                    | Shown when                                                                 | Action                                            |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------- |
| The branch                 | always                                                                     | Fetch or Refresh                                  |
| Conflict with `main`       | a merge waits ([Conflicts](#conflicts))                                    | Resolve with agent, Stop agent or Finish merge    |
| Uncommitted files          | there are some and no merge waits                                          | Commit                                            |
| Unpushed commits           | the remote does not have them                                              | Push                                              |
| New commits on `origin`    | the branch of the same name has commits that are not here                  | Pull, or Pull and merge                           |
| New commits in `main`      | the integration branch has commits that are not here                       | Update branch                                     |
| Pull request               | there is one, one can be created, or there is something to say of the host | Create PR                                         |
| Branch against `main`      | the branch has commits of its own and no update is open                    | none                                              |
| Repository details, closed | always                                                                     | Pull of the local `main`, Update from start point |

**The branch.** Its whole name, and under it the age of the data: "Last fetch: 10:42" with **Fetch**, or
why the data is old, with **Refresh**. A third line names what needs nothing: "Everything is committed and
pushed." and "The branch is up to date with main." The second is said only after a fetch that succeeded.
The line is left out while an operation is open or runs.

**Uncommitted files** are named with their state (`M`, `A`, `D`, `R`). **Commit** opens the dialog of the
Overview's Repository block ([what the block says](specification-overview.md#what-the-repository-block-says)).

**Commits** have their title, author and time. Under two or more of them **All changes** opens what they
change together.

**New commits in `main`** say whether the update would stop: "Conflict in 2 files" with those files. When Git
expects no conflict or could not find out, the section says how many files changed on both sides. Git tries
the merge without touching the checkout, and a file in conflict can be opened before anything is merged.

**Branch against `main`** answers two questions separately, because after a squash merge they differ: how
many commits the branch has in its history ("18 commits, 11 of them merged with #82"), and how many files
have changes that are not in `main`. When all of them are there it says "All changes are in main". When that
cannot be known, it says why and offers **Changes of the whole branch**. When `main` took merged work back,
for example with a revert, a row says in how many files.

### Repository details

The repository, the checkout (the Specification's worktree or the main project folder), the remote with its
host, the target branch, what the branch is compared with, and the Specification branch when the checkout is
on another one. Three things are only here:

- the state of the local integration branch, which other tools read, with **Pull** for a user who may
  integrate. With commits of its own it cannot be pulled, and the row says that;
- how many merged files `main` changed later;
- **Update from the start point…** ([below](#update-from-start-point)).

### The changes beside the page

What is chosen in a section opens beside the page in the [Changes viewer](changes-viewer.md), or as the
[commit history](#commit-history). The pane is never empty: it has the changes, the shape of a diff while
they load, or a sentence that says why there is nothing.

The page's column is 384 px wide, 460 px from 1 532 px of workspace width and 520 px from 2 032 px; the
changes have the rest. On a phone, and wherever the workspace does not split, a row opens the changes as a
screen over the page, and Back returns to the page.

**What is open first** is what needs a decision, in this order: the first conflict of a merge that waits,
the first uncommitted file, new commits on `origin`, unpushed commits, a conflict that the update would
meet, new commits in `main`, the open pull request, the changes of the branch, the last pull request, the
history. Data that is read later does not replace what somebody already reads. When that is gone, the next
one in this order takes its place.

**Lists in full.** A list of eight or more rows shows the first five, or three when the page has more than
one such list, and **Show all (120)**. That opens the whole list with a search in the place of the
sections; **Repository** above it leads back to where it was opened. From 2 732 px the list stands in a
column of its own between the page and the changes. A comparison with eight or more files opens with the
list of them. Long lists of commits are read page by page.

### Addresses

What somebody chooses is in the address, so a link or a reload opens the same. An address without a choice
opens what needs a decision at that moment.

| Search | Value                                                                                                                             |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `show` | `uncommitted`, `commit`, `unpushed`, `origin`, `incoming`, `conflict`, `outside`, `pull`, `branch` or `history`                   |
| `item` | the path of a file, the id of a commit or the number of a pull request; with `branch`, `taken-back` for the work `main` took back |
| `file` | a file of the commit or of the comparison, where the changes open                                                                 |
| `list` | a list in full: `uncommitted`, `unpushed`, `origin`, `incoming`, `conflict`, `outside`, `pull` or `branch`                        |

A value the page does not know is ignored. When a file or a commit is no longer there, the pane says so and
what to choose instead. Links to the former Changes page (`/specs/:specId/changes`) lead to the same changes
here: without a source or with `source=base` to `show=branch`, with `source=uncommitted` to
`show=uncommitted`, with `source=mr` to `show=pull`.

## Why an action is held

An action that cannot start keeps its place, and one reason stands under its heading. It names what to do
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
only view. A read that is on its way holds the button without a text.

The Engine and the Runtime decide what can start and check it again when it does; the page only says it.

## After an operation

An operation of the page ends with its answer: its dialog closes, or says why nothing happened, and nobody
waits for what the page reads after it. The line under the branch then says what was done: "Pushed 3
commits.", "Pull finished.", "Merged main. A push updates the PR.", "Merge of main aborted. The branch is
back at 1a2b3c4."

Until the new state is read, commits that were just pushed, pulled or merged are not shown as if they
still waited, and actions that depend on it are held. **Fetch** and the changes stay available; a fetch
holds nothing back, because it changes neither the branch nor its files. After a push the host still
answers about the version before it, so the page says "Checking the PR…" until the host knows the pushed
commit, and after two minutes "This is the PR before the push."

When the reader started, finished or aborted an update here, the page leaves the earlier choice and opens
anew: at the first conflict of a merge that stopped, or at the merge commit. Nothing that happens in the
background does that.

A dialog gives the focus back to the button that opened it. When that button is gone, the focus goes to the
action of the merge that stopped, else to the branch.

**A read that fails** is not a failed operation. The line under the branch says what could not be read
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
under the heading what stopped it (the pre-push hook, the remote, no connection, no access), with Git's
own text behind Details. The message goes with the next push, pull or fetch. When the remote has the branch
at an older commit although none of the commits is new there, the section says "The branch on origin is
behind." Nothing is pushed from the integration branch.

**Pull** moves the branch forward when only the remote has new commits. When both sides have commits of their
own, the section says "The pull merges them with your commits." and the action is **Pull and merge**: the
branch update with `origin/<branch>` as its source, so its conflicts, Finish and Abort are the ones below.
Its confirmation says how many commits come from the remote, how many files changed on both sides, and
that conflicts are resolved before the merge is finished. When somebody else changed this Specification's own
records on the remote's side, the merge is held and has to be made in Git. After a rebase the remote still
has the commits it replaced here, and the records in those do not count. The confirmation then adds: "Changes
removed from this branch earlier can come back."

## Pull requests

The pull requests of the Specification's branch, newest first, as the Git host has them ("Merge requests"
on GitLab). A row opens the changes of the pull request beside the page. When its commits are not in this
repository, the pane says so and links to its page on the host. Under the newest one stand

- what the host says of it, with its icon (the `headline` of
  [ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md)), such as "CI running" or
  "Can't merge: conflict with main". "PR ready to merge" is green only when the host has everything there
  is; otherwise it says "The version on GitHub is ready to merge";
- what a merge on the host would leave out: "The PR leaves out: 2 unpushed commits and 1 uncommitted file.",
  with a note when those commits have only SpecFlow's own files;
- **CI/CD**, which leads to its checks on the [CI/CD page](specification-ci.md).

One that ended says how: "Merged yesterday", "Closed today", or "Merged into `release/1.4`" for another
branch than the integration one.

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
branch has to be pulled first the button is held, and the way on is in **New commits on origin**: **Pull**,
**Pull and merge** on a branch that diverged, or a merge in Git when the remote changed the records. When somebody pushed after
the dialog opened, there is no form any more: "Cannot create a pull request", "The branch on origin has
new commits. Check the branch status on this page."

Under its heading the dialog names both branches (`feature/calendar → main`), whole also on a phone. It
has the title and the description, both filled in by the Runtime for the user to change, and **Create
as draft**. The description is Markdown: a field with highlighting, and one button that switches to the
preview (**Show preview**) and back (**Edit the description**). The title grows with its lines: Enter
sends the form, and pasted line breaks become spaces. A line says what the push sends ("The push sends
5 commits" or "… a new branch, 5 commits"), with the commits on request. Files without a commit are a
warning in one line, "Not in the PR: 2 uncommitted files", with the files on request. The button says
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
| Created                                         | The dialog closes, and the new one is in the list at once, with the focus                                                                                                                                                                                                                                                                                                                                                                   |                             |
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
   Specifications in the same checkout.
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
closes the dialog and shows them.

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

A merge that stops shows **Conflict with main** as the first section, with every file in conflict and its
state: To resolve, To choose, Chosen, Resolved or Staged. A file that Git left without markers says what
happened ("One side deleted this file, the other changed it.") and has the answer under it: **Keep the
file**, **Keep it deleted** or **Keep the version that is in the worktree now**. Another version is chosen in
Git (`git add`, `git rm`). A file with conflict markers opens beside the page with the lines of both sides
named after their branches; a resolved one opens with what the merge commit will change in it.

The heading has the one way forward, and the line under it says what that waits for:

1. **Resolve with agent**, while a file has conflict markers. The files can as well be edited in an IDE or
   a terminal: Git's own mid-merge state is kept, so merge tools work.
2. **Stop agent**, while an agent works.
3. **Finish merge**, when no markers are left.

**Resolve with agent** asks for a **New session** or an **Existing session**. A new one takes the agent
configuration of Run with agent. An existing one is named only after that choice: its agent and title, and
with two to choose from a list where one that cannot be continued now says why. If the chosen session
becomes busy or is removed while the dialog is open, it stays the choice, the dialog says why and **Start
agent** is disabled; it never moves to another session or to a new one. The sessions are read again when the
dialog opens and when the owner comes back to the tab. The agent edits the conflicted files and may run the
project's checks; only the owner finishes or aborts. While it works the section leads to its Session. When
the agent was stopped, or stopped by itself, the section says so and that its changes are still in the files.

**Stop agent and abort merge…** asks for confirmation, stops the agent first and aborts only once its stop is
confirmed. If that cannot be confirmed, the merge stays open: "It is not known whether the agent stopped. It
may still change files." with **Stop again**.

### Checks and review

The Engine checks that no conflict markers are left and that nothing else goes into the merge commit.
Whether the resolution is right is the owner's judgement.

- **Changed outside the conflict** lists files that changed since the merge began and are not in conflict. Each can
  be included in the merge commit or undone. Files that are in the index already are taken out of it in Git.
- **The resolved files are reviewed** is the owner's word about the content that the page shows at that
  moment. It can be given only when the changes beside the page are as new as the files on the disk.

**Finish merge** sends that word with what was shown of every file: the digest of its content, or that the
file does not exist, that its content was not shown here, or that it is as in the last commit, so the list of
uncommitted files does not name it. The Engine compares this with what it would commit, the executable bit of a file and the commit of a
submodule included. When a file is another one, whoever changed it, nothing is committed: the page names the files ("api.ts changed after the
review. Review it again."), takes the tick away and shows the new content. A change that the page notices by
itself takes the tick away too, also when the file is then changed back.

Without `repository.view-worktree` the files do not open here. The page then asks for a review in the editor,
and their content is sent as not shown.

**Finish merge** stays visible. While it cannot run, the first of these reasons stands under the heading: a
version to choose, staged changes, changes outside the conflict, a check that could not be read, changes
that are still loading or are older than the files, the review. An answer the Engine can no longer take, such
as a file kept earlier and staged since, is dropped before it is sent.

### Abort

**Abort merge…** asks for confirmation and lists what it discards: the resolution of the conflicts, staged
changes outside them and files changed since the merge. New (untracked) files stay. The line under the
branch then says at which commit the branch is again, or that Git did not confirm it.

## Recovery

When SpecFlow restarted during the merge or Git shows a state the update did not expect, the section **Merge
of main** says so and offers **Check again**; the merge can be neither finished nor aborted before that. What
the merge left on the disk can still be opened. A merge that was committed or aborted with plain Git is
named as such, and Check again records it without changing any file.

## Commit history

**Commits on this branch (N)** opens from the row with the number of commits in **Branch against main**. It
lists `main..HEAD`, read only, 50 entries and then Show more, on a timeline grouped by day. Each entry shows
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
project, and only in the project Runtime.
