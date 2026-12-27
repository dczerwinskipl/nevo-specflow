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
  - changing which checks are shown or folded, or how a failed check names its error
  - changing when the UI reads pull requests or checks from the Git host again
summary: >
  The CI/CD page of one Specification: when it is in the navigation, the select for the pull
  request, the result with its bar, the line that says whether it can be merged, the checks that
  always show and the folded ones, the error of a
  failed check, the note about unpushed code, what an unreachable host, a limit or a missing sign-in
  look like, the hint about CI runs for specs/ alone, and when the page reads again.
related:
  - adr.0046-pull-requests-of-the-git-host
  - adr.0048-what-the-git-host-merges
  - product.specflow.ui.specification-repository
  - product.specflow.ui.application-navigation-and-auth
---

# Specification CI/CD page

`/specs/:specId/ci` shows the checks of the pull requests of a Specification's branch. It only
reads: re-running a check and merging stay on the Git host
([ADR 0046](../../../architecture/decisions/0046-pull-requests-of-the-git-host.md)). The provider
decides the words: GitHub has pull requests (`#82`), GitLab merge requests (`!82`).

**CI/CD** is in the Specification's navigation from its branch's first pull request on. Without a
Git remote, with an unsupported host or with the host turned off, nothing of this page shows.

## Which pull request

`?number=82` names it, as a row of the Repository page does. Without it the page shows the newest
open one, else the newest. A select changes it when the branch has more than one; a single one is
named without a control.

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

| `merge.state`         | Says                                                                                                                | Action                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `ready`               | "Ready to merge"                                                                                                    | none                        |
| `allowed-without-ci`  | "GitHub allows the merge", with "The checks have not finished.", "Some checks failed." or that CI could not be read | none                        |
| `blocked`, one reason | The reason itself: "Conflict with `main`", "Waiting for review" with "1 of 2 approvals"                             | The one of the reason       |
| `blocked`, several    | "Cannot be merged yet", then a row for each reason                                                                  | One at the end of a row     |
| `checking`            | "GitHub is checking whether it can be merged…"                                                                      | none                        |
| `queued`              | "In the merge queue" and the position                                                                               | none                        |
| `auto`                | "Auto-merge is on"; "GitHub merges once CI passes." only when nothing else is missing                               | none                        |
| `not-permitted`       | "The account `x` cannot merge"                                                                                      | none                        |
| `stacked`             | "Part of a stack", "Merge it on GitHub."                                                                            | **View stack**, on the host |

Where the result is "CI passed", the line under "GitHub allows the merge" says which checks it did not
count: "Some optional checks failed." or "Optional checks are still running."; in a repository that
requires none, "Not every check has finished."

The reasons and their actions:

| Reason                                         | Action                                      |
| ---------------------------------------------- | ------------------------------------------- |
| Conflict with `main`, the branch behind `main` | **Update branch**, once also when both hold |
| Changes requested                              | **View review**, on the host                |
| Unresolved conversations                       | **View conversations**, on the host         |
| Another rule of the host                       | **View**, on the host                       |
| Draft, waiting for review                      | none                                        |

**Update branch** opens the Repository page with the confirmation of its
[update](specification-repository.md#branch-status-before-an-update). It is left out when the pull
request goes to another branch than the integration one, as the update would merge the wrong one.

When required CI is the only thing missing the line is absent, because the result above says it. It
is absent too on a merged or closed pull request, and while the data is old.

## Checks

Always shown, in this order: failed required checks, failed optional ones (marked "optional"; a
cancelled one is grey, "cancelled, optional"), running ones, those that have not started, and those that wait for a person or a service, with
**Open**. Passed, skipped and optional waiting checks are one line ("9 passed, 2 skipped, 1
waiting") that opens. The workflow is named only where two checks have the same name.

A failed check that has an error opens on it: the message, the file and line, the test, and
**Log**. Without one its row has Log. Everything the host sent is plain text; only its addresses are
links.

**Unpushed code.** On an open pull request a line says how many commits with code wait for a push,
as CI has not seen them, and leads to the Repository page. Under "Ready to merge" the same words stand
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
that a path filter leaves out never reports, and the pull request cannot be merged. Dismissing the
line is remembered for the project in the browser.

## When it reads again

The page reads when it opens and when its window gets the focus back. Beyond that it reads every 15
seconds, only while visible and only while a check is queued or running, or for 2 minutes after a
push or while a required check is still expected, the host works out whether it can be merged, or a
merge queue or auto-merge has it; then it stops. The navigation item reads once and
never on an interval (`changeRequestRefresh.ts`).
