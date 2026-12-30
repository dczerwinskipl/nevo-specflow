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
  ]
read_when:
  - changing the Repository page of a Specification at /specs/:specId/repository
  - changing fetch, push, pull or the diverged panel on the Repository page
  - changing the pull requests shown on the Repository page
  - changing the dialog that creates a pull request, or what its answers say
  - changing the branch update flow, its conflicts, dialogs, recovery or the branch commit history
summary: >
  The Repository page of one Specification: its sections (Repository & checkout, Branch status,
  Pull requests, Remote, Working tree) in one column or two from 1 040 px, View branch changes and
  View incoming changes, the branch commit history behind the header's history control, the
  project's Git remote (fetch, push, pull, a branch that diverged), and the branch update flow
  shown in Branch status: the preview and its blockers, Update branch and Update from start point,
  conflicts with Resolve with agent or Resolve locally, the Engine's checks and the owner's review,
  Continue, Abort, Stop agent & abort, recovery and the result.
related:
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

`/specs/:specId/repository` (page title **Repository**) shows the Git facts of a Specification's
checkout and is where the owner updates its branch from the integration branch. The rules of the
operation itself are in [ADR 0038](../../../architecture/decisions/0038-specification-branch-update.md),
those of the Git remote in [ADR 0044](../../../architecture/decisions/0044-git-remote.md), those
of pull requests in [ADR 0046](../../../architecture/decisions/0046-pull-requests-of-the-git-host.md);
this page describes what the screen shows and offers.

The page is reached from the Specification's navigation (**Repository**) and from the Overview's
Repository block (**Open repository**; the Task page's block has it only while a Git operation is unfinished) whenever the Specification has a Git checkout: the
workspace read's `checkout` (Git on), or a repository projection where a Runtime has one. Without a
checkout (Git off) neither is offered. The page reads its own Git facts (the branch update status,
the checkout's Git state and the history), so a Runtime without a repository projection does not
hide it; a failed workspace read still shows its error with Retry. Where the Changes page is not
available (no repository projection), the page offers no View changes or Open changes link.

The checkout's Git state names the operation in progress (`operation`): its `kind` (merge, rebase,
cherry-pick, revert or `other`) and who started it, `specflow` for an update that is open here or `git` for
one started outside SpecFlow. Working tree [names it](workflow-execution.md#while-a-git-operation-is-unfinished)
and adds "Finish or abort it in Git" only for `git`. For SpecFlow's own update it says only "Merge in
progress", also while the branch update status is not read yet or is older than the update.

## Layout

One flat panel of sections with headings and separators, not cards:

| Section               | Shows                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Repository & checkout | The repository, the checkout (dedicated worktree or the main folder), the current branch, the integration branch and the Git remote. |
| Branch status         | Ahead and behind with Update branch right after them, the comparison line, the comparisons and the branch update.                    |
| Pull requests         | The branch's pull requests with the result of CI, only with something to say ([below](#pull-requests)).                              |
| Remote                | Only with a Git remote: what to push or to pull, with Push or Pull. "In sync with origin" alone when nothing waits.                  |
| Working tree          | Clean, uncommitted changes (with View changes) or a Git operation in progress; one started in Git says "Finish or abort it in Git".  |

Uncommitted changes have the attention icon only while the owner is asked to commit; while an agent works
or SpecFlow commits by itself the line is neutral.

From 1 040 px of content width the page takes two columns, as the Overview does (the same
Main and Secondary arrangement): Repository & checkout is a band across both, its facts on one row;
Branch status and Pull requests are in Main; Remote and Working tree are in the 320 px Secondary. Below that
width, back to one column at 1 024 px so a crossing never flickers, the sections keep one reading
column, and a phone (375 px) shows them as before. The DOM order is the same in both arrangements:
Repository & checkout, Branch status, Pull requests, Remote, Working tree. The page has no width cap in two
columns; in one column it keeps its narrow reading width.

The commit history is not part of the page: the header's
history control (the clock, as on the Overview) shows it the way the Overview shows its Activity
history. Where the workspace splits, it is a side panel the control shows or hides; it starts open
when the branch has commits, and the owner's choice is kept for the visit. On narrower layouts
(down to 375 px) the control opens it as a stacked screen with Back. Long dialogs scroll their body
and keep their actions visible.

Repository & checkout keeps what is registered apart from what Git shows. **Current branch** is
read live with Git (the branch update preview, else the checkout's Git state) and is "Unknown"
until one answers; neither the registration nor an open update's recorded branch stands in for it.
**Specification branch** is the branch Create made for the worktree, as registered, named only
when it differs from the current branch. **Integration branch** is the one the branch status
compares with, else the configured one. **Remote** is the remote's name and host (`origin ·
github.com`), left out without a remote.

A fact without a source is left out rather than shown as unknown. In project mode the repository's
name has none, so the checkout line (Dedicated worktree or Main folder) stands alone as the title;
and the Working tree names no sync status.

The demo Runtime has this page too: a clean checkout that is up to date, its commits and its pull
requests, all from memory. It has no remote, and no commit or comparison opens there.

Facts always match the operation: while an update is open the Working tree says Merge in progress
and Branch status shows the update instead of the preview.

## After an operation

An operation of the page ends with its answer: its dialog closes, or says why nothing happened, and
nobody waits for what the page reads after it. Each of the checkout, the branch, its remote and the pull
requests is read once. Until such a read is there, its part of the page still shows the state from
before the operation, and no action starts from it:

- **Update branch**, **Push**, **Pull**, **Pull and merge**, **Create pull request**, **Commit**, **Merge**
  and **Mark as ready** are the grey waiting button. **Fetch** and the links to diffs and
  commits stay available. A fetch, also one that failed, holds none of them back: it changes neither the
  branch nor its files.
- After Update branch, a finished Continue and Abort, Branch status shows how it ended
  ([Result](#result)) and "Checking…" in place of the numbers of commits.
  A fetch or a push before the numbers are read leaves both there.
- After Push, Pull and Fetch, "Checking…" stands in the place of their own "Pushing…", "Pulling…" and
  "Fetching from origin…". An open confirmation of Update branch or Pull and merge says it too, and its
  button waits.

A read that fails is not a failed operation: the result stays, and what was not read keeps waiting.
One line with **Check again** stands in Branch status. "Couldn't read the branch status." stands in place
of the branch; when only its remote or the pull requests were not read, "Couldn't refresh all repository
data." stands above it. An open confirmation says the first, not that the branch changed. The actions also wait when the user leaves the
page and comes back before the reads are there. The fetch the page makes on its own says nothing here.

## Git remote

Without a remote the page looks as if this section did not exist. With one, a state that needs
nothing takes one short line.

**Refresh.** The page fetches when it opens and when its window gets focus back, at most once a
minute and never on an interval or under an open dialog. **Fetch** fetches at once. Update branch,
Update from start point and Pull and merge fetch when their dialog opens; the dialog waits with
"Fetching from origin…". A fetch that fails keeps the last state and says why in one neutral line
("Cannot reach origin.") with Fetch; what Git printed is behind **Details**. In a dialog the line
adds how old the state is ("Cannot reach origin. Last fetched 3 hours ago.") and the action stays
available.

**Comparison line** under the counts: "Against origin/main · fetched 2 minutes ago" and Fetch. When
the local integration branch differs from the remote's, a line under it says so: only behind, with
**Pull** for a user who may integrate; with commits of its own, the fact alone. A Specification that
merges into another branch than the project's shows that branch here, without Pull: it may belong to
another Specification.

**To push** and **To pull** are the branch against the branch of the same name on the remote:

| State                 | Says                                               | Action                   |
| --------------------- | -------------------------------------------------- | ------------------------ |
| In sync               | "In sync with origin", without a heading           | none                     |
| To push               | "3 with code, 2 with records"                      | Push                     |
| Not on the remote yet | The same counts; nothing when both are 0           | Push, which asks first   |
| To pull               | "2 new commits on origin"                          | Pull (fast-forward only) |
| An agent works        | The counts and "Push when the agent has finished." | none                     |
| A push runs           | The counts and "Pushing…"                          | none                     |
| A push cannot be sent | The counts and why, with what to do                | none                     |

A branch that is not on the remote and has nothing to send is usually one the host deleted after a
merge, so there is no row for it.

The first push opens **Publish branch**: the branch, the remote repository ("origin · github.com") and
"5 commits to push". The number is the sum of the counts under To push; the commits are behind **Show
commits**, closed at first. The button says **Publish branch** too. A push that
failed says what stopped it in one line (the pre-push hook, the remote, no connection, no access),
with Git's own text behind Details. The message goes with the next push, pull or fetch. A user
without `spec.push-branch` or `spec.update-branch` sees the counts without the button. Nothing is
shown for a detached HEAD or when the checkout is on the integration branch.

**Diverged.** When both sides have commits of their own, a panel above the page's sections says "The
branch and origin have diverged" and how many commits each side has that the other does not. The
number for this side can differ from the counts under To push: those leave out commits that another
branch of the remote already has. **Pull and merge** is the
branch update with `origin/<branch>` as its source, so its conflicts, Continue and Abort are the
ones below. Its confirmation, "Pull and merge?", is shorter: how many commits come from the remote,
how many files changed on both sides, and that conflicts are resolved before the merge is finished.
**Show changes** opens the remote's side in the Changes viewer. Update branch is not the primary
action meanwhile. When somebody else changed this Specification's own records on the remote's side, the
panel says to merge with Git and offers no merge. After a rebase the remote still has the commits it
replaced here, and the records in those do not count. The confirmation then adds: "Changes removed from
this branch earlier can come back."

## Pull requests

The pull requests of the Specification's branch, newest first, as the Git host has them ("Merge
requests" on GitLab). Each row is a link to its checks on the [CI/CD page](specification-ci.md): its
icon says open, draft, merged or closed, then the number, the title and at the end

- of an open one what stands in its way, with its icon (the `headline` of
  [ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md)): "CI running",
  "Waiting for review", "Conflict with `main`", "Ready to merge"; a draft says "Draft, CI passed".
  A host that gives none of it leaves "Open";
- of another one how it ended: "Merged yesterday", "Closed today", or "Merged into `release/1.4`"
  for another branch than the integration one.

In a narrow column the state is a line of its own under the title. The chevron follows the
[rule for rows](../../../design-system/principles/information-row-hierarchy.md).

**Create pull request** stands beside the heading when the branch has something to propose
([below](#creating-a-pull-request)). When a new one has to wait, one line under the heading says what comes
first: "Update the branch before a new pull request.", "Get this branch's new commits before a new pull request."
or "New pull request after the agent finishes." The first does not say that there is new work: the
Runtime also answers `update-first` when it cannot tell. While a rebase is unfinished the pull
requests stay listed and none is created.

When the host does not answer, one line under the heading says why, as on the
[CI/CD page](specification-ci.md#when-the-host-does-not-answer), and the last rows stay. The section
is absent without a pull request, that button or that line, and where there is no host to read: no remote, an
unsupported host,
the host turned off. Two things are said even before any pull request is known: that somebody has to
sign in, and that the host has never answered ("Cannot reach GitHub." with Refresh), as there may be
pull requests then.
The page reads them again as the CI/CD page does. It also does so after Update branch, its Continue and
Abort, Pull, Push, a fetch, a commit, a workflow or Task command and Close, whatever the answer. Saving
a document or a change in the document tree does not by itself, but when SpecFlow commits it, the next
read of the checkout finds the new commit (below). The action does not wait for that read. The Runtime
repeats the host's answer for 15 seconds, so an action by itself sends no request to the host in that
time, except after a push, another write to the host, or a fetch that moved the integration branch.

What another window, an agent or a terminal does has no event. The page reads the checkout every 20
seconds and on focus. When the commit of `HEAD`, the unfinished Git operation or what holds the checkout
(an operation of SpecFlow, an agent) is not what it was, or contradicts what the page shows, the page
reads the branch, its remote and the pull requests again. A changed file alone does not cause that, and
the page's own update leaves the branch as it is until the update answers.

A file changed in the editor can end what holds the branch: a conflict is resolved, an uncommitted file is
gone. So the page also reads the status of the branch each time the user comes back to the window, however
recent the last read is, but not while its own update runs. This sends no more requests to the host than
the pull requests of the page do.

### Creating a pull request

The Runtime decides when there is something to propose (`create` in [Change
requests](../../../reference/api/change-requests.md#when-a-new-one-makes-sense)). While any pull request
of the branch is open, whatever its base is, creating is not offered. One that was opened after the
dialog read the form stops the request only when it goes into the same base. A branch that has to be
pulled first has no button: The same page has the way on: **To pull**, **Pull and merge** on a branch
that diverged, or a merge in Git when the remote changed the records. When somebody pushed after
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

## Branch status before an update

`main` below is the branch the update really merges, by its name: `origin/main` where the remote has
the integration branch, the local `main` where it does not. An open update keeps the source it
started with, so one that Pull and merge opened reads `origin/<branch>`.

Update branch stands at the end of the section's column, centred on the heading, the counts and the
lines under them, in the same place in every state. What Git printed about a failed fetch opens in a
row of its own, so the button does not move. In a column too narrow for both it follows the
text, above the comparisons.

- **Up to date**: "Up to date with `main`" (with a remote, the comparison line alone); no update
  action.
- **Behind**: the number of new commits, View incoming commits, and **Update branch**. The files
  changed on both sides are named here without a remote, and in the confirmation always.
- **Blockers** replace nothing: Update branch stays visible, disabled, with one line per blocker
  saying what to do (uncommitted files, a Git operation in progress, an agent working in the
  checkout, failed document commits, the Specification's records changed on the integration branch),
  with Open changes, Open session or Open documents where it helps. Each kind has its own text in the
  user's language; only a kind the UI does not know shows the Engine's. The changed records are
  behind **Show files**. Only the first has an icon. A blocker that appears while the confirmation is open is named there too and disables its
  action. Queued document saves are named and committed first.
- **Not configured**: no integration branch is set, with the fix (`git.integrationTargetBranch`)
  and the local candidates; or neither the remote nor the repository has that branch ("Fetch it, or
  create it locally.").
- **Read only**: without `spec.update-branch` the status is shown and every action is replaced by
  why.

**Comparisons.** Under the comparison line, in one row with View incoming commits, two text actions
open the Changes viewer on a range of the branch against the integration branch, both from their merge base:

- **View branch changes** (ahead only): the merge base → the branch's head, titled **Branch
  changes**.
- **View incoming changes** (behind only): the same merge base → the integration branch's head,
  titled **Incoming changes**.

They are two separate diffs, never one combined view. Each is pinned to the commits the status
named when the owner chose it ([Changes viewer](changes-viewer.md), "Sources"), so a branch that
moves later never changes what an open tab shows. They show only in the preview states (behind, up
to date, ahead) and never while an update is open or running, and only with `repository.view` on the
project (the status's `canCompare`): a viewer or a Specification-scoped grant sees neither.

**Update branch** opens a confirmation: it merges `main` into the branch and creates a merge
commit; nothing is pushed. The dialog says, in this order:

1. The one status with an icon: the first warning, that is Project Home files under `.nevo/` (with the
   runs that stop because their workflow changed) or stashes that may not apply cleanly afterwards.
   Files, runs and stashes are listed on request; a second warning is a line without an icon. Without
   a warning the merge commit is the status. If the branch changed since the preview, that is the
   status, with Refresh.
2. The facts: the new commits with the files changed on both sides, and the other Specifications in
   the same checkout.
3. **Details**, closed at first: the merge commit, what happens with conflicts, and the saved document
   changes that are committed first.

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

Under **Advanced**, for a branch whose start commit the integration branch may contain by content
(for example after a squash merge). It is never preselected and SpecFlow does not claim to have
detected a squash. The dialog shows the files changed on both sides for both bases and how many
files lose work. On request it lists every file of the start commit whose integration-branch version
wins, marked as "your change is dropped" or "its version replaces yours", with where the branch
started. Under the list, a copyable
`git diff <start commit> <integration commit> -- <path>` lets the owner inspect a file locally.
The owner confirms "I confirm the work of `<commit>` is already in `main`" before it runs.

## Conflicts

A merge that stops shows "Merging `main` into this branch", the number of conflicts and
**Conflicted files**: each path with its kind (content, binary, delete/modify, rename with "Renamed
from …") and its state (Not resolved, Resolved, Choose a version, Kept as Git left it). Up to ten
files the list starts open; a longer one starts closed and stays usable with hundreds of entries.
Full paths wrap and are readable on touch devices, not only in a tooltip.

The owner chooses how to resolve:

- **Resolve locally**: edit the files in an IDE or terminal (Git's own mid-merge state is kept, so
  merge tools work), then Continue. Once a file is resolved the checks and Continue are shown, also
  after a reload.
- **Resolve with agent**: choose **New session** or **Existing session**. A new one takes the agent
  configuration of Run with agent, under the heading **Agent**. An existing one is named only after that choice: its
  agent and title, and with two to choose from a list where one that cannot be continued now says why. If the
  chosen session becomes busy or is removed while the dialog is open, it stays the choice, the dialog
  says why and **Start agent** is disabled; it never moves to another session or to a new one. The
  sessions are read again when the dialog opens and when the owner comes back to the tab. The agent edits the conflicted files and may run the
  project's checks; only the owner continues or aborts. The resolver line names the agent, links
  its Session and shows Working, Stopping, Stopped, Finished or Not confirmed; if the agent's Turn
  ended without finishing, it says why.

While the agent works the actions are **Stop agent** and **Stop agent & abort**. Stop agent & abort
asks for confirmation, stops the agent first and aborts only once its stop is confirmed; if it
cannot be confirmed, the merge stays open with Stop agent again. While the agent stops, the other
actions wait.

### Checks and review

The Engine's checks are shown apart from the owner's judgement:

- **Checks**: no conflict markers; files with no markers to show them resolved (binary,
  delete/modify, rename, or text Git does not merge, such as a lock file marked `-merge`), each with **Keep this version** or **Keep deletion**, or the owner stages
  the version to keep; resolved files are staged on Continue (shown as done on Continue, never as
  passed before it runs).
- **Changes outside the conflicts**: each changed file can be included in the merge commit; staged
  ones must be unstaged; or the owner undoes the change.
- **Review the resolution**: "Checks don't show whether the resolution is right." The owner
  confirms "I reviewed the resolved files". Any change of the files or of the included set clears
  the confirmation.

**Continue** stays visible; while it cannot run, the one reason in the order the owner fixes it is
shown above the actions (markers left, a version to choose, changes outside the conflicts, staged
changes, the agent still working, the review not confirmed, or choices that no longer apply).
A choice the Engine can no longer take, such as a file accepted earlier and staged since, is
dropped before it is sent.

### Abort

**Abort** asks for confirmation and lists what it discards: the resolution of the conflicts, staged
changes outside them and files changed since the merge. New (untracked) files stay. The result says
what the Engine verified: the branch is back at its earlier commit, or that Git could not confirm
it, and the files left in place.

## Recovery

When SpecFlow restarted during the merge or Git shows a state the update did not expect, the
section says "The update was interrupted" and offers **Check again**. Abort is disabled until Check
again confirms the merge is this update's own. A merge committed or aborted with plain Git is
named as such, and Check again records it without changing the checkout.

## Result

A completed update says "Updated with `main`."; without a remote on the page also "Push the branch
to update its pull request." An aborted one says what was restored. The result can be
dismissed and clears once a new update or a branch change follows.

## Commit history

**Commits on this branch (N)**, the history panel, lists `main..HEAD`, read only, 50 entries and
then Show more, on a timeline grouped by day. Each entry shows the Git author apart from the agent
and model and the Task recorded for it (the Task links to the Task page when it exists). An agent
attempt's commit (`Nevo-Action: attempt-commit`) has the agent mark and "Agent: Claude Code · Opus
4.7": its trailers record only the model, so the tool is the provider whose catalogue lists that
model, and the model alone is named when no single provider lists it. Merge commits are shown; an
update merge is titled "Update from `main`" and names each resolver Session with its agent. The
heading line states only the Git fact "Not in `main`'s history": after a squash merge, earlier
commits may already be in `main` by content.

**View changes ›** at the end of an entry's commit line (time, author, short SHA) opens the
[Changes viewer](changes-viewer.md) on that commit, a merge commit compared with its first parent.
It is offered on every entry, or on none: only when the Runtime says the user may read the
project's repository (`repository.view` granted for the whole project, as to a developer or an
admin; a viewer or a grant bounded to the Specification sees no View changes here) and only in the
project Runtime. Like the Activity history's, it is pushed over the history; Back returns to it.
