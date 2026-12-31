---
id: product.specflow.ui.specification-ci
type: product
title: Specification CI/CD page
status: current
scope: specflow
areas: [ui]
tags: [ci, cd, checks, pull-request, merge-request, github, gitlab, git, polling]
read_when:
  - changing the CI/CD page of a Specification at /specs/:specId/ci
  - changing how the CI/CD page says whether a pull request can be merged
  - changing how a pull request is merged or marked as ready, or what a merge that got no answer says
  - changing what the CI/CD page offers after a merge
  - changing which checks are shown or folded, or how a failed check names its error
  - changing when the UI reads pull requests or checks from the Git host again
summary: >
  The CI/CD page of one Specification: when it is in the navigation, the select for the pull
  request, the result with its bar, the line that says whether it can be merged, the
  merge with its confirmation and results, what is next after it, the checks that always show and the folded ones, the error of a
  failed check, the note about unpushed code, what an unreachable host, a limit or a missing sign-in
  look like, the hint about CI runs for specs/ alone, and when the page reads again.
related:
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - product.specflow.ui.specification-repository
  - product.specflow.ui.application-navigation-and-auth
---

# Specification CI/CD page

`/specs/:specId/ci` shows the checks of the pull requests of a Specification's branch, marks a draft
as ready and merges. Re-running a check stays on the Git host
([ADR 0046](../../../architecture/decisions/0046-pull-requests-of-the-git-host.md)). The provider
decides the words: GitHub has pull requests (`#82`), GitLab merge requests (`!82`).

**CI/CD** is in the Specification's navigation from its branch's first pull request on. Without a
Git remote, with an unsupported host or with the host turned off, nothing of this page shows.

## Which pull request

`?number=82` names it, as a row of the Branch page does. Without it the page shows the newest
open one, else the newest. A select changes it when the branch has more than one; a single one is
named without a control.

A user without `spec.view` or `repository.view` who opens the address sees "Access denied" and nothing to
try again.

## Result

One band with the state as its title and **Open on GitHub**:

| State                      | Title                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| Open, the host gives CI    | CI running, CI passed, CI failed, CI has not started, CI is waiting for another service            |
| Open, the host gives no CI | Open or Draft; no result is guessed                                                                |
| Merged or closed           | "Merged yesterday", "Closed today"; into another branch than the integration one "Merged into `x`" |

Under it a bar with one segment for each check that counts, and "5 of 7 required checks · 10 min".
Only required checks count; where the repository requires none, all do. Red is for a failure alone.
A pull request without any check says "No checks" and has no bar.
A time of an hour or more keeps its minutes: "1 hr 29 min".

The result comes with the list of pull requests and the checks a moment later. Until then the bar and
the checks are placeholders. A host that gives the result without the checks has no bar, unless
everything passed.

## Whether it can be merged

An open pull request has one more line in the band, 16 px under the result: whether the Git host
would merge it now, or what is missing. The Runtime works it out
([ADR 0048](../../../architecture/decisions/0048-what-the-git-host-merges.md)) and the page repeats
it. The line has the only status icon of the band.

| `merge.state`         | Says                                                                                     | Action                        |
| --------------------- | ---------------------------------------------------------------------------------------- | ----------------------------- |
| `ready`               | "Ready to merge"                                                                         | **Merge** or **Add to queue** |
| `allowed-without-ci`  | "GitHub allows the merge", with "CI is not required." when no check is, or what CI lacks | The same, not in blue         |
| `blocked`, one reason | The reason itself: "Conflict with `main`", "Waiting for review" with "1 of 2 approvals"  | The one of the reason         |
| `blocked`, several    | "Cannot be merged yet", then a row for each reason                                       | One at the end of a row       |
| `checking`            | "GitHub is checking whether it can be merged…"                                           | none                          |
| `queued`              | "In the merge queue" and the position                                                    | none                          |
| `auto`                | "Auto-merge is on"; "GitHub merges once CI passes." only when nothing else is missing    | none                          |
| `not-permitted`       | "The account `x` cannot merge"                                                           | none                          |
| `stacked`             | "Part of a stack", "Merge it on GitHub."                                                 | **View stack**, on the host   |

"CI is not required." stands under "CI running" or "CI failed", which say the rest, and only where no check
is required. Where the result is
"CI passed", the line says which checks it did not count: "Some optional checks failed." or "Optional
checks are still running."; in a repository that requires none, "Not every check has finished."

The reasons and their actions (on touch each row is 32 px tall, as is the target of its action):

| Reason                                         | Action                                      |
| ---------------------------------------------- | ------------------------------------------- |
| Conflict with `main`, the branch behind `main` | **Update branch**, once also when both hold |
| Changes requested                              | **View review**, on the host                |
| Unresolved conversations                       | **View conversations**, on the host         |
| Another rule of the host                       | **View**, on the host                       |
| Draft                                          | **Mark as ready**                           |
| Waiting for review                             | none                                        |

**Update branch** opens the Branch page with the confirmation of its
[update](specification-repository.md#updating-the-branch). It is left out when the pull
request goes to another branch than the integration one, as the update would merge the wrong one.

A user without `spec.merge-change-request` sees "You do not have permission to merge in SpecFlow" in
place of a line with **Merge**. Without `spec.push-branch` a draft has no button, and the line says so.
While the Specification is being closed an open pull request has only the line of the closing in this
place, as [Now has it](specification-overview.md#actions-of-finished-work) ("PR #83 with the archive is
waiting for CI"), and **Open Overview**, where the closing is followed. A spinner means that it goes on by
itself, amber that it waits for somebody, red that something failed. **Mark as ready** asks nothing. When it did not work, the reason stands under "Draft" and the button
stays.

When required CI is the only thing missing the line is absent, because the result above says it. It
is absent too on a merged or closed pull request, and while the data is old.

## Merging

**Merge** opens one confirmation. Its status says "Ready to merge", or what CI lacks: "CI has not
finished", "CI failed" and "The CI result cannot be read" are separate, each with a button of its own
("Merge without waiting", "Merge anyway", "Merge without a CI result"). The Runtime gets the one the user
accepted and refuses the merge when CI is in another state by then. Under it stand the base branch and how
the commits land there, then the title of the pull request; a squash commit gets it with the number. "Into
`main` through the queue." has no title, because the queue chooses the text itself. A row to change the
method shows only where the host allows several. While a rebase of the checkout is unfinished, a row says "A local rebase is
in progress. The merge takes the commits on GitHub, not the local changes."; other Git operations do not
replace commits and say nothing here. Where the base branch has a merge queue, the same dialog adds to it.
SpecFlow never merges what the host blocks, and does not turn on auto-merge.

The dialog has one icon, and its texts and lists start on one edge beside it. It is green, with "PR ready
to merge", by the rule of the Branch page: only when the merge takes everything there is. The dialog keeps
the pull request as it was when it opened, so when somebody pushes meanwhile it says "The PR status is for another commit
than the one on `origin`" instead, and **Merge** is not blue any more. Work that stays out is said with the words of the Branch page, commits and files together:
"The PR leaves out 5 commits and 2 files." It then stands first, with the amber icon, over "The version on
GitHub is ready to merge". It has no icon of its own under a state that already has one, such as "CI has not
finished", and when the commits have only files of SpecFlow. While the branch and
its files are read for the first time, the row says "Checking whether all changes will go into `main`…". When they
could not be read, it says "Can't tell whether all changes will go into `main`", and the merge can still go
on. While an agent works in the checkout, a quiet line says "The agent is working and may add more
changes."; it blocks nothing.

**Show** opens the unpushed commits and the uncommitted files, and **Hide** closes them. A list of eight
or more shows its first five rows, then up to twenty on request. After the twentieth it says how many
more there are, with a link to all of them on the Branch page. Commits that could not be listed are counted,
with the same link. The files are in the order of the Branch page. The dialog that [creates a pull
request](specification-repository.md#creating-a-pull-request) has the same lists.

Under the title of a squash commit one row, "Commit description" with **Show**, has the rest of the
commit: the whole body as plain text with its line breaks, at most twelve lines high with a scroll of its
own. A commit with only a title has no such row. When a co-author can be missing in it, a muted line under
the row, or under the title of a commit without one, says "The list of co-authors may be incomplete." It
is announced with the status, and the merge does not wait for it. The title and the body come from one
read (`message` in the [API](../../../reference/api/change-requests.md#the-text-of-a-squash-commit)), made
at each opening of the dialog and not repeated while it is open, and the request sends them as they are
shown. Until they are read the row says "Loading…" and the button waits, not in blue. When the text is of
other commits than the dialog shows, because somebody pushed, the dialog reads the pull request and the
text again in the same waiting state, and closes when the pull request cannot be merged now. If they still
differ after that, it says "Pull request has new commits" with **Check again**. When they cannot be read,
the dialog says "The commit description could not be read" with the reason and **Check again**. Another
method, where the host allows one, needs no text and can be chosen then.

A merge can take two minutes. "Merging…" with a spinner takes the place of the state that was ready, over
the text of the commit, and only **Close window** is left. The dialog can be closed meanwhile: the line on the page then says that
it runs, and the browser remembers it for 15 minutes, also through a reload (`merge/mergeRun.ts`).

Once the Runtime answers that it is merged, the dialog closes and nothing offers a merge any more. The
band says "Merged today". Until a read of the pull request shows it, the line says "#82 is merged"
instead, however long that takes, and the page goes on reading. Only an open pull request with another
newest commit ends it: the remote has a new address, and this is the number 82 of another repository. An answer that it is in the queue
works the same ("In the merge queue"), but a read two minutes later that does not find it there counts:
the queue can put it out again.

Every tab ends a merge by its own read. The browser keeps when the first of them read the end, and the
others then read the pull request at once, before they offer a merge again.

Everything else stays in the dialog, or in the line of the page when the dialog is closed:

| What is known                      | Says                                                                                                      | Action          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------- |
| No answer reached the browser      | "Checking whether #82 is merged…", and the page reads it again                                            | none            |
| Still open after that              | "GitHub did not confirm the merge", "#82 is still open."                                                  | **Retry**       |
| The host or SpecFlow does not tell | "It is not known whether it was merged"; the dialog adds who does not answer                              | **Check again** |
| Another merge of it runs           | "#82 is already being merged"                                                                             | none            |
| The Specification is being closed  | "Not merged", "The specification is being closed."                                                        | none            |
| It changed since the confirmation  | "Pull request has new commits", "Pull request has changed" or "The CI result has changed", nothing merged | **Check again** |
| The host blocks it                 | "Not merged" and the reasons                                                                              | none            |
| The host refused it                | "GitHub refused the merge" with a link to the reason                                                      | none            |
| No access, a limit, a moved remote | "Not merged" and the reason; a sign-in command is closed at first                                         | **Retry**       |

A lost answer is never told as a merge that failed. **Check again** opens the confirmation as the pull
request is now, so the user decides again; when it cannot be read, the dialog says why. **Retry** on
the page needs the right to merge. After its dialog is closed a refusal stands in the place of
"Ready to merge", until the pull request changes (its newest commit, whether it can be merged, or the
result of CI) or another merge is asked for. When the host was still checking the pull request at the refusal, its first
answer after that is no change. The line always has one of the two buttons: **Check again** where the table has none. When
something else is against a merge by then, that is the line, with the refusal under it. When another commit was merged than the confirmed one, a plain line
under the result names it.

A closed dialog gives the focus back to **Merge**, and to the heading of the result when that button is
gone.

## After a merge

The Specification's current pull request, merged into its integration branch, has one line about what
is next. When the workflow ended, it is the line and the action that
[Now has](specification-overview.md#actions-of-finished-work). With everything integrated it is "Next
step: Close specification", a link to the Overview, and while the Specification is being closed the line
of the closing with **Open Overview**. While the workflow goes on:

| Branch                                                 | Says                                   | Action                         |
| ------------------------------------------------------ | -------------------------------------- | ------------------------------ |
| Behind the integration branch                          | "The branch is 1 commit behind `main`" | **Update branch**              |
| Update comes first, and the last fetch lacks the merge | Fetches once, then as above            |                                |
| Has newer commits on the remote                        | "The branch on origin has new commits" | **Open branch**, where Pull is |
| Has new work that includes the merge                   | "The branch has new changes"           | **Create pull request**        |
| Nothing new and not behind                             | nothing                                |                                |

**Update branch** and **Create pull request** open the Branch page with their dialog.

An unfinished rebase in the checkout holds nothing on this page: the host's pull request can still be
marked as ready and merged. [The confirmation of a merge](#merging) says which commits that takes.

## Checks

Always shown, in this order: failed required checks, failed optional ones (marked "optional"; a
cancelled one is grey, "cancelled, optional"), running ones, those that have not started, and those that wait for a person or a service, with
**Open**. Passed, skipped and optional waiting checks are one line ("9 passed, 2 skipped, 1
waiting") that opens. The workflow is named only where two checks have the same name.

A failed check that has an error opens on it: the message, the file and line, the test, and
**Log**. Without one its row has Log. Everything the host sent is plain text; only its addresses are
links.

**Unpushed code.** On an open pull request a line says how many commits with code wait for a push,
as CI has not seen them, and leads to the Branch page. Under "Ready to merge" the same words stand
in the band instead, since a merge now would leave those commits out.

## When the host does not answer

One line above the result; what was read last stays, with its time:

| Cause                       | Says                                                                                  | Action                          |
| --------------------------- | ------------------------------------------------------------------------------------- | ------------------------------- |
| No connection               | "Cannot reach GitHub. Data from 14:02."                                               | Refresh                         |
| Rate limit                  | "GitHub rate limit reached. New data at 14:30."; without that time "Data from 14:02." | none, the page reads again then |
| Not signed in               | "Sign in to the GitHub CLI to see them."                                              | **Command**, closed at first    |
| Token missing or invalid    | "Set a valid GitHub token to see them."                                               | **Variable**, closed at first   |
| No access                   | "The GitHub account cannot read this repository. Data from 14:02."                    | Refresh                         |
| The Runtime does not answer | "The data could not be read. Data from 14:02."                                        | Refresh                         |

Where nothing was read yet there is no time. How long a check has been running is left out while the data is old.

## CI for `specs/` alone

When a pull request changed only files in `specs/` and CI still ran for long, a closed line says so.
Opened, it shows what to add to which workflow file. Required checks need a condition on the job: one
that a path filter leaves out never reports, and the pull request cannot be merged. For optional ones
a path filter is enough, and the line adds that a Close then merges the archive by itself after 3
minutes without a check. Dismissing the line is remembered for the project in the browser.

## When it reads again

The page reads when it opens and when its window gets the focus back. Beyond that it reads every 15
seconds, only while visible and only while a check is queued or running, or for 2 minutes after a
push or while a required check is still expected, the host works out whether it can be merged, or a
merge queue, auto-merge or a merge without an answer has it; then it stops. It also fetches when it opens
and gets the focus back, at most once a minute, as the [Branch page](specification-repository.md) does:
only then it is known whether the commit on the host is newer. The navigation item reads once and
never on an interval (`changeRequestRefresh.ts`).
