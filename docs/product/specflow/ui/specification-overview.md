---
id: product.specflow.ui.specification-overview
type: product
title: Specification Overview
status: current
scope: specflow
areas: [ui, workflow]
tags: [specification, overview, tasks, activity-history, responsive, focus]
read_when:
  - changing the Specification Overview at /specs/:specId, its sections or their order
  - changing the one/two-column arrangement, its threshold or focus behaviour
  - changing Activity history placement or its open/closed default
  - changing the Overview Tasks section (the full grouped list) and its links to the Tasks page
  - changing the next action of finished work, a Close that goes on, or what a closed Specification shows
  - changing what the Overview shows on a project Runtime (Now, Requires attention, Activity events, description)
summary: >
  Specification Overview as the control center of one Specification: summary, Now, Sessions and the
  full grouped Task list in Main; Documents, Documentation, Agent notes, Branch and Details in
  Secondary; Main + Secondary from 1040 px of content width (320 px Secondary, 16 px hysteresis),
  focus kept across a crossing, Activity history as an on-demand Secondary and the preparation block.
  The separate Task inventory contract owns full-page filters and shared row status presentation.
related:
  - product.specflow.ui.shell-geometry
  - product.specflow.ui.interaction-model
  - product.specflow.ui.application-architecture
  - product.specflow.specification-creation
  - reference.api.specification-workspace
  - reference.api.task-reads
  - product.specflow.ui.specification-sessions
  - product.specflow.ui.specification-tasks
  - product.specflow.ui.workflow-execution
---

# Specification Overview

`/specs/:specId` is the control center of one Specification. In the order the user needs it, it
lets them remember what the Specification is about, see where its workflow stands and what it is
waiting for, act on what requires them now, see the Tasks at a glance, and continue a Session or
open a document. The full Task inventory is the Tasks page (`/specs/:specId/tasks`). Sections are
contributions of their owning features ([application architecture](application-architecture.md));
the read is the [Specification Workspace API](../../../reference/api/specification-workspace.md),
the Tasks page reads [Task reads, Tasks page](../../../reference/api/task-reads.md#read-tasks).

The Now block, its dialogs, Task authoring, Close and Abandon are described in
[Manual workflow execution](workflow-execution.md); the separation of workflow state, attention and
grouping is [ADR 0023](../../../architecture/decisions/0023-neutral-workflow-coordinator-and-manual-execution.md).

## Sections and order

The summary leads: the title, the line that says what the page is ("[Specification] Specification ·
nevo-2", see [Page identity](interaction-model.md#page-identity-and-product-icons)) and the
description. Below it the page has two regions ([One or two columns](#one-or-two-columns)):

- **Main** — **Now** (or the preparation block), then **Sessions**, then **Tasks**.
- **Secondary** — **Documents**, **Documentation**, **Agent notes**, **Branch** (the checkout's
  Git, ADR 0029; absent while Git is off) and **Details** (the workflow the Specification runs, its
  pinned revision, and the Specification's key; absent when neither is known). The workflow's title
  is a link ("›") to the
  [Workflow inspector](workflow-execution.md#workflow-inspector), as Now's "Workflow ›" is. Of a
  [closed Specification](#a-closed-specification) Details also say when it was closed and where its work is.

One column keeps that order with Secondary last. **Tasks**, **Sessions** and **Documents** always
keep their place: an empty one is its header and the design system's inline empty state
(`EmptyState variant="inline"`). While Now leads with Commit changes… (uncommitted files keep a run
with an agent waiting), the Branch block's Commit is a secondary button, so the page has one
primary action.
Every section header is the one shared section header: the icon, the title, the count only where
the total is exact, a quiet **All …** link when a full view exists, the add operation as a `+` icon
button named by its tooltip, and an overflow menu only for other operations. Its controls keep their
visual size and reach the 44 px touch target by their hit area.
There is no Requires attention section while Now shows: its items are Now's own rows,
placed by one rule ([Attention in Now](#attention-in-now)). Without a workflow's Now (no project
workflow) the attention items keep their Requires attention section.

Three concerns stay apart and the UI computes none of them: workflow state (the Engine's projection
and neutral Task facts), attention (the attention projection) and grouping (the Runtime's
dashboard configuration). The Overview renders what the reads deliver.

- **Now** — the Specification workflow's position, in this order: the step title; the **step
  track** (the design system's `Progress` position mode): the step's title and its position
  ("Step 2 of 7", the projection's `outline`) on its label line, the track across the full width
  under it, as the Specifications list draws it; each Now bar and its label line share one width,
  the labels aligned with the bar's ends. The workspace pane's width decides it, not the viewport
  (a container query on the pane, `@container/app-content`; owner, 2026-12-02): while the pane is
  narrower than 48rem, where the Specifications list stacks its rows (a phone, a 768 px tablet, a
  desktop pane narrowed by the navigation and a detail panel), they span the Now's content, as a
  stacked list row does; in a wider pane they stop at the list's Workflow column maximum (22rem), so
  a wide Overview or Task page never stretches them (the same in a Task's Now); the full position
  ("Step 2 of 7 · next: Design the solution") is the count's tooltip. Then one quiet line "In
  progress since 11:18 · started by you" ("Attempt 2 · …" only from a second attempt on, never
  "Attempt 1"). The step's purpose is not repeated in Now: it is on the Workflow panel's current step card. The track and the number show the step's position in the
  workflow definition (a workflow may loop or branch, and after a return the current segment moves
  back): the steps declared before the current one green (done), the current one blue, later steps
  the empty track, as the phase bar (owner, 2026-12-11). The track is one image named "Step 2 of 7: Write the specification"; its
  visible count is not read twice. Before the first start the track outlines the first segment and
  the count reads "7 steps", with "First step · Gather requirements" in words under it (as in the
  list, never only in the tooltip); a completed workflow fills every segment ("All 7 steps done"); an
  abandoned one has no track (the outline no longer says where it stopped). For a `wait` step the
  Task progress follows, once: "1 of 6 tasks done" with "5 ready to start · 1 on hold"
  on the same line (zero parts omitted; cancelled Tasks are in neither the counts nor the bar, owner,
  2026-12-23; the ready count is the Runtime's Ready to start group) and
  the Task bar under it (owner, 2026-11-30): one segment per Task in the step track's style
  (`ProgressDistribution`), ordered by state so it reads as progress, not Task order: done (green,
  success), in progress (blue, info; the Runtime's In progress group), ready to start (the lighter
  neutral), waiting or blocked (the track), then ended without completing (muted); above 24 Tasks one
  continuous stacked bar of the same colours; one image named by its summary ("1 of 11 tasks done:
  1 in progress, 2 ready to start, 7 waiting"). With phase facts (the projection's
  `outline.current` and exactly one `wait` step among `outline.steps`) the step's title is
  Now's heading and a **phase bar** replaces the step track: one short segment per step declared
  before the wait step (Preparation), one wide segment for the wait step (Execution), one short
  segment per step after it (Finish); done steps green, the current one blue, steps to come the empty
  track, by declared position (definition position, not progress); Preparation, Execution and Finish
  under it, each label centred under its own segments (Finish at the end). Widths are emphasis only. The bar is one image named by
  the step's position and the current phase ("Step 6 of 7: Implement · Execution"). At the wait step the Task
  progress follows under a divider (owner, 2026-12-11): "5 of 12 tasks done" left and "1 running ·
  4 ready" right, then one bar over the full width of Now, the same grid as the phase bar: done
  (green), running now (blue: an agent's or a person's attempt that runs), started but not running
  (the lighter blue: waiting for the owner, ready to continue), the rest the track, then ended
  (muted). "Ready" counts every Task Next may start, continuations included; no
  "continues by itself" line follows it. Without phase facts (no current step,
  or not exactly one wait step) Now keeps the "Now" heading, the step track and the Task progress as
  above; a terminal run has no phase bar.

  **Work groups** (the NOW row grammar; the Specification's own step keeps the Now block the Task
  page also uses, see [Now block](workflow-execution.md#now-block)): under the Task progress, **Needs you**, **In
  progress** and **Next**, in that order; an empty group never renders. Each group is a label with
  its count (a named group, not a landmark: the Tasks list has sections of the same names), then rows of one shape: a state mark, the subject (the Task's title, a link to the Task),
  one facts line "step · state · time" with the state in its tone, the agent's executor line for an
  agent's attempt, and the row's commands beside it (under it on a narrow container; every control
  reaches 44 px on coarse pointers by its hit area).

  - **Needs you** (never capped): the Specification step's own row first (all Tasks settled: "All
    tasks settled" with **Re-evaluate wait**), then the Tasks' open attempts that need the owner in
    the Runtime's `activeWorks` order, then the attention items that are rows of their own
    ([Attention in Now](#attention-in-now)).
  - **In progress**: the other open attempts, in the same order. Four rows, then "Show N more" (with
    "(k need you)" when hidden rows need the owner) expands the group in place.
  - **Next** (at most 3): Tasks whose next step can start (`facts.startable`, pinned workflow
    unchanged), composed from the Tasks list read in the Tasks page's order, continuations (a ready
    step of a started Task) before fresh starts. Every row is the title and one line (owner,
    2026-12-11): a continuation "‹step› · Ready to continue", the Tasks list's words (the step by its
    title from the Specification projection's Task types), or "‹step› · Changes requested" in the attention tone
    when the Task's newest result returned the work or was rejected (its feedback is the Task's history); a
    fresh Task its kind alone, "Backend" (the Engine's entry step of a Task not started is not in
    the read; Next and the start mark already say it can start). No attempt numbers, ids or descriptions. The count is every eligible Task; "View all ›"
    on the label line opens the Tasks page when more than 3 are eligible: filtered to Ready, or
    unfiltered when Next holds continuations (the Ready group does not list started Tasks). When the
    projection says an agent holds the checkout (`checkoutHold`, its agent working or its outcome unknown; the start command refuses as `checkout-busy`), every Run with
    agent stays visible but disabled, and one line above the rows says why: "Start available after
    the current execution finishes." While that agent's status is unknown there may be nothing to
    wait for, so the line says that the start is available once the status is known. The starts also
    wait while a start of automation is under way (`starting`). When the uncommitted work of an
    unfinished step (its agent stopped, or asked and waits) is in the way (`git.waits.runWithAgent`:
    `attempt-open`), the same neutral line says "Other agents wait until the unfinished work is
    committed." and Run with agent stays enabled: that step's own action is the page's primary, and the
    start dialog says when the files are committed and lists them on request. No other
    concurrency rule is derived.

  An open attempt's state words and marks: working is the in-progress spinner in the active (info)
  tone ("Agent working · 6 min"); stopping keeps the motion in the neutral tone; waiting for your
  answer (the Session mark), ready for your confirmation (the review mark) and stopped, needs
  your decision (the pause mark) are in the attention tone with "asked / stopped … ago" (a result waiting for your confirmation
  says no time, so its row stays one line on a phone, owner 2026-12-11);
  a result the owner answered while another agent works ([saved answers](workflow-execution.md#saved-answers)) is
  In progress and neutral (the Waiting clock), "Confirmation saved" or "Rejection saved", without a time, and "Decide again" in the
  attention tone when the answer could not be applied;
  an unknown outcome is in the attention tone too ("Agent status unknown (i) ·
  started … ago"), never "stopped" and never red (owner, 2026-12-25), with one line that says what to
  do: "Check whether the agent has finished.", or "The agent may still be working. Check again in a
  moment." after a check that proved nothing. What SpecFlow waits for, and what to do if checking does
  not help, is behind the (i). Without a record of the attempt the line is "Take the step over if no
  agent works on it in another clone." On a phone the command goes under the text. An
  interrupted row whose attempt records why its agent stopped (`activeWorks[].stop`, issue #249) says
  it in one short sentence under its line, in the row's existing detail, naming the provider when
  it is known ("Claude reached its usage limit. Limit resets at 6:00 PM.", "Stopped by you.",
  "Codex reported an error.", "Interrupted."); the reset only when the provider reported it for that stop and it is still ahead. It never says
  whether the provider is available now: the row's one button does (Resume agent, or Switch agent…
  while the Runtime starts no agent of that provider or that limit still reads 100% in the agent
  picker's limits reading; Resume agent then waits in the ⋯ with "Usage limit · 14:20", disabled only
  in the first case). An agent that ended its Turn without a result (`stop.cause` `no-result`) did not
  fail: its row, here, on the Tasks page and in the Tasks summary, reads "Waiting for your answer"
  with only when the Turn ended and no reason line. While the Runtime starts no agent of its
  provider, the Now row alone reads "Agent stopped", with Switch agent…: the Task lists do not read
  the providers. When the agent has not got a message of the owner, every row reads "Agent stopped".
  A person's own attempt (started in person or taken over, issue
  #252) is In progress, the person mark in the active tone without motion, "You're working on it"
  ("Ann is working on it" for someone else), never counted as needing you.

  The one line of an open attempt is "step · state · time" ("Implementation · Waiting for your
  answer · asked 4 minutes ago"; "Review · Ready for your confirmation" without a time); a running agent's names its tool instead of the state
  ("Implementation · Claude Code · 6 min": how long it runs, short; stopping too), never the model
  (the Session's detail). A moment (asked, finished, stopped, started) is the one relative-time
  formatter of the Sessions list, and a running time ("6 min") uses its units and rounding, so a
  start that reads "6 minutes ago" in Sessions never lasts "5 min" in NOW. The row's content keeps 12rem: when
  the title and that line would get less beside the commands, the commands move under it, so the
  title is never cut and the line stays one line where it fits.

  **Row commands** are the existing operations, by the attempt's state: working — Open session, Stop
  agent (in the row's ⋯ menu); stopping — Open session; waiting for your answer — Open session
  (the question, permission or change of the Task is there), Stop agent (⋯) while a Turn runs; ready for your confirmation, and Decide again — Review result (opens the standalone Review result panel with summary, artifacts, changes, and Confirm/Reject); an answer saved — none (it is applied by itself, and the row opens the Task, where Withdraw is); waiting after the Turn ended without a result — **Answer in the session**, with Resume
  without an answer, Switch agent… and Take over… in the ⋯; stopped — Resume agent (continues the current attempt and opens its Session), or
  Switch agent… while its provider is held or the limit
  that stopped it still reads 100%, which opens the Switch agent dialog here; Switch agent… or
  Resume agent, Take over… (the Task opened at its Now) and Open session in the row's ⋯; unknown outcome — Check outcome (asks the agent's Session again; "Checking…" until it answered),
  Open session; a person's own attempt — Finish ‹step›… (the Task opened at its Now). A Next row
  offers **Run with agent**, which opens the agent start dialog for the step the Task can start (a
  missing default provider or model is chosen there; a manual start is never blocked and stays on
  the Task's Now). A Task whose next step only a person may do (`human-step`: the step has no agent
  executor) offers **Start on the task…** instead, which opens the Task at its Now. A command the
  Task's state no longer allows (it moved on since the read) or the Runtime refuses says so on its
  row, by the refusal's code or "This task moved on since this page was read…", with **Open task**,
  and the page reads again; a command never fails silently. From the
  start until the next read shows the attempt the row says "Creating session…" with a disabled
  "Starting…"; closing the dialog keeps it, and there is no second launch. While any agent's outcome
  is unknown every Run with agent is disabled, the Specification step's own too, and says "Waits
  until ‹Task›'s outcome is known"; no start by hand is available then either. When agents wait for a commit of the owner one note with the file
  count leads the groups, with **Commit changes…** (the Commit panel). That is so after files were changed by
  hand and after the commit of an attempt failed; the checkout's Git state names the reason (`git.waits`).
  Neither this note nor the Branch block asks for a commit while an agent works, while its outcome is unknown
  or while SpecFlow commits by itself. While a Git operation in
  the checkout is unfinished, one note above the groups [names it](workflow-execution.md#while-a-git-operation-is-unfinished)
  with **Open branch**, and neither place offers a commit. The note is shown only when it holds something here: a stopped
  agent, a start in Next or automation. The rows do not repeat it. A stopped agent's row leads with Open session. The
  Overview's Branch block links to the Branch page as always, the Task page's only then. SpecFlow's own update is continued or aborted
  [there](specification-repository.md#conflicts); an operation started in Git is finished or aborted in Git, and that
  screen says so.

  **One primary** per page, by one rule over the rows in order: none while the page is stale; while
  any agent's outcome is unknown the first row whose Check outcome can be pressed, as everything else
  waits for it; else the first command of the first Needs you row that has one
  available; else the checkout note's Commit changes…; else the first available command of In
  progress; else what [automation](#automation) needs to go on; else the first Next row's. A row without an available command passes it on; a disabled
  control is never filled. Away from the wait step the Specification step keeps its own actions (the
  page's primary) and the Tasks' open attempts follow its lines as Needs you and In progress.

  **The pull request** is in Now only when all Tasks are finished or the workflow ended, also without
  Tasks: one neutral line under the Tasks' summary, "Pull request #82 · CI running ›" ("CI failed" or "Waiting for review" the same way, in the
  words of the [Branch page](specification-repository.md#pull-requests)), which leads to the
  [CI/CD page](specification-ci.md). It has no status icon or colour of its own, as Now has a status
  and a primary action already. A merged or closed one is left out while the workflow has steps left.
  When there is work to propose then, the same line is
  "Create pull request ›" and opens [that dialog](specification-repository.md#creating-a-pull-request)
  on the Branch page. What a new one waits for is not said then: Now is about the next step.

  <a id="actions-of-finished-work"></a>**The next action of finished work** (the workflow ended, and
  the Specification has a checkout): Now reads "Work completed", then one line and one primary button.
  The first row that applies wins. The Branch block, the
  [CI/CD page after a merge](specification-ci.md#after-a-merge), the
  [Branch page](specification-repository.md#the-next-step), a refused Close and Now read the same rule
  (`nextAction`).

  | What is known                                               | Line                                                                                          | Button                                               |
  | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
  | a [Close goes on](#a-close-that-goes-on)                    | what it waits for: "PR #83 with the archive is waiting for CI ›"                              | none while it goes on by itself, else what helps     |
  | a Git operation is unfinished                               | its [name](workflow-execution.md#while-a-git-operation-is-unfinished): "Rebase in progress ›" | Open branch                                          |
  | an agent works in the checkout                              | "An agent is working ›"                                                                       | none                                                 |
  | uncommitted files                                           | "2 uncommitted files ›"                                                                       | Commit                                               |
  | a Close merges the branch here, and no pull request is open | none                                                                                          | Close specification                                  |
  | the first reads have not answered                           | its place is held                                                                             | its place is held                                    |
  | the host does not answer, or nobody is signed in            | the reason: "GitHub does not answer ›"                                                        | Check again; none before the time a rate limit names |
  | everything is integrated, and the remote's branch has more  | "The branch on origin has new commits ›"                                                      | Pull                                                 |
  | everything is integrated, and a pull request is open        | "All of the work is already in main ›"                                                        | Close specification, which closes that one too       |
  | everything is in the integration branch                     | "Pull request #82 · Merged today at 08:29 ›"                                                  | Close specification                                  |
  | an open pull request, and newer commits with code           | "Pull request #82 leaves out 20 commits ›"                                                    | Push                                                 |
  | an open one with a conflict, or behind its base             | "Pull request #82 · Conflict with main ›"                                                     | Update branch                                        |
  | an open one whose CI runs or failed                         | "Pull request #82 · CI running ›"                                                             | Open CI/CD                                           |
  | an open one, right after a push                             | "Pull request #82 · Waiting for CI of the new commit ›"                                       | Open CI/CD                                           |
  | an open one whose host status is about another commit       | "The PR status is for another commit than the one on origin. ›"                               | Open branch                                          |
  | an open draft that misses at most a review                  | "Pull request #82 · Draft, CI passed ›"                                                       | Mark as ready, here                                  |
  | an open one that waits for something on the host            | "Pull request #82 · Waiting for review ›"                                                     | Open PR #82                                          |
  | an open one that is ready                                   | "Pull request #82 · Ready to merge ›"                                                         | Merge, the dialog of the CI/CD page                  |
  | the branch on the remote has newer commits                  | "The branch on origin has new commits ›"                                                      | Pull                                                 |
  | not integrated, and the branch has to be updated first      | "7 commits are not in main ›"                                                                 | Update branch                                        |
  | not integrated, and a pull request can be created           | "7 commits are not in main ›"                                                                 | Create pull request                                  |
  | a host that SpecFlow cannot ask                             | "Merge the branch into main on the Git host ›"                                                | Push first, then Check again, which fetches          |
  - A merge that was asked for in this browser comes before what the open pull request waits for, until the
    list shows it: "Pull request #82 · Merging…" and "Checking whether #82 is merged…" without a button, and
    "Pull request #82 · GitHub did not confirm the merge ›" or "… · It is not known whether it was merged ›"
    with **Check again**. Here that only reads. The merge is sent again only from the
    [CI/CD page](specification-ci.md#merging), where the line leads; one that was refused is said there too.
  - Whether everything is integrated is the [comparison](specification-repository.md) of the branch
    with the integration branch, never the identity of a commit. When it cannot tell, the line says why
    and the button is Update branch: Close is not the next action.
  - Only a pull request into the integration branch counts as open here. The Branch page shows the open one
    of the branch, whatever its target, so only for one into another branch the two can name different steps.
  - Newer commits that hold only SpecFlow's records do not ask for a push. Commits that only another
    branch of the remote has do, as the Branch page counts them.
  - An action that the Branch page holds, or that this person may not take, becomes **Open branch**: that
    page says why.
  - A read that failed reads "Couldn't read the state of the branch", with **Check again**: a failed read
    of the checkout before any Close, one of the remote or of the pull requests before a merge. When only
    the pull requests cannot be read, the comparison still proves that everything is integrated.
  - After an operation, and while the checkout has another commit than the one compared, nothing is offered
    until that is read. Push and Pull stay in place meanwhile, disabled, with what they answered.
  - Close specification stays in the page's ⋯ menu in every row.
  - While Push is the next action the Branch block reads "20 unpushed commits" in place of "All changes
    committed", and its pull request says only how CI ended: "Ready to merge" is about the commits the
    host has. While Commit is, the Commit of the block is not primary.
  - "Ready to merge" follows the rule of the [Branch page](specification-repository.md#pull-requests), here
    and in the Branch block, also while Tasks are open: when something is only here, or a commit on origin was
    not pulled, it reads "The version on GitHub is ready to merge", as on the CI/CD page.
  - Nothing moves while the reads arrive: the line and the button come from one answer.

  <a id="a-close-that-goes-on"></a>**A Close that goes on** (a project that merges through pull requests,
  [how it works](../../../architecture/runtime/specification-close-through-pull-request.md)). Now reads
  "Closing the specification", then a bar with its five parts: the pull request with the archive, CI and the
  rules of the repository, the merge, the local integration branch, the worktree. Under it stands one line:
  what it does or waits for. While the pull request has no check yet, it says until when SpecFlow waits for one:
  "PR #83 with the archive: waiting until 23:17 for CI to start". The line is a link only when it names the
  pull request with the archive.
  - Now has only this, also when the workflow has not ended: no step, no Tasks and no Last completed. The
    Runtime refuses every change of the workflow and its Tasks and every start of a Session, so nothing of it
    is offered: New task, New session, automation and the actions of a Task are gone, and the Task's Now reads
    "Closing the specification". They are back once the Close is cancelled: every visible page of the
    Specification reads it again every 10 s until the last step is done or held up, and at once on a return to
    the page. A page that knows of no Close reads the Specification again on a return to it once what it has is
    30 s old, so one that was started elsewhere shows. It also does so, once, when the list of pull requests is
    the first to say that a Close goes on. When it ends, the lists of Specifications and worktrees are read again. The workflow, the Tasks
    and the documents can be read.
  - SpecFlow goes on by itself, and nobody has to keep the page open. There is a button only when somebody has
    to act. Where only that is missing (a review, CI results, a merge by hand, a sign-in, a permission) the icon of
    the line is amber and the bar stays as it was. Where something went wrong (failed CI, a refused push or
    merge, a conflict, an error) the icon and the part it is at are red. The button is **Open PR #83** for what is settled at
    the host, **Cancel closing** when the files of the Specification changed, **Resume closing** when the person
    who started it no longer has permission, **Open Repository** when the local integration branch has
    [unpushed commits](project-repository.md#moving-unpushed-commits-to-a-new-branch) and the user may open it, else
    **Check again**.
  - The ⋯ menu has **Cancel closing** in place of Close specification until the merge of the archive begins.
  - A refused button or cancel says why under the line, until the Specification is closed.

  **Last completed** closes Now: the newest completed result of the Specification or one of its
  Tasks (the workspace's `recentResults`): the Task's title (a link to the Task), then "step ·
  result · executor · age" ("Design · Design approved · You · 1 hour ago"; the executor is the
  agent's tool or the person; a rejection reads "Rejected by ‹person›" without a separate executor,
  a result that returns the work in the attention tone);
  **View result ›** (its feedback, the one Feedback view in place, a Task's read from that Task's
  history) and **Session ›** (the run's Session) at the right, each only when it exists. "N earlier results" on the label line expands the
  others in place. A result that waits for confirmation is never one of them. It replaces the Last
  hand-off on the Overview.

  A run whose **findings repeat** (`findings-repeat`) has its own Needs you row: the Task (or the
  Specification), the step and what repeats, with **View findings**, which opens the run's
  [Review findings](workflow-execution.md#review-findings) beside the Overview, half of the
  workspace, at the finding its sentence names. The Specification's own findings are the last row of Now. The sentence is one of "F2 is still open after 2 reported
  fixes", "In 3 rounds, src/session.ts got blocking findings" and "No progress on F2 and F5 in the last
  round"; with several patterns, the first one "and 2 more signals in the list". Work that was sent back as often
  as its workflow allows says only that: "This task was sent back 3 times. 2 findings are still unresolved
  despite reported fixes." When the reviews recorded no findings the sentence says so, and the action is
  **View result** (the feedback of the result that sent it back). Such a Task has this one row: Next
  does not list it.

  The Tasks list behind Next is the Tasks page's read: on mount, on focus, and again whenever the
  workspace's Task groups (each Task's group, status and attention mark) or its open attempts'
  states change; it is never polled. The checkout is read again when an open attempt changes (on the Task page when an
  agent begins or ends its work there, or its commit does), beside
  its own refresh every 20 s. A Task whose attempt ends with its next step ready leaves In
  progress and appears in Next in the same refresh.

  An open Overview reads the whole workspace and the
  Specification's workflow again every 10 s while the page is visible, whatever is active (there is
  no Tasks-only read): an attempt started, continued, taken over or finished on another device, and
  an agent that finishes or moves the step by itself, reach the groups and the Task progress
  without a reload. These reads are quiet: only the owner's own Refresh shows
  "Refreshing…", and only reads that keep failing (two in a row) say so: one notice, "Shown as read
  ‹time ago›" ("moments ago" under a minute), that the Runtime did not answer the last refresh, and
  "Commands are off until the page is read again", with Retry; a failed Refresh says it at once. When
  something is wrong with the checkout, the title says that instead ("The worktree folder is missing"),
  with what to do and "Older data is shown, and commands are off" under it. When only the
  workflow read keeps failing, Now says that it could not refresh the step. While one of the
  two says so, every state-changing Now command is disabled in
  place, points at it as its reason (`aria-describedby`), none is the primary, and
  navigation (Open session, Review result, the Task links) stays live; one failed read changes
  nothing visible, however old the data is. The workspace read and the Now's workflow read keep
  running while the browser is offline and fail as when the Runtime cannot be reached, so the page
  says "Shown as read …" then, and both read again as soon as the connection is back. Only a first read waits for
  the connection. This is a property of those two reads, not of this page: every screen that reads
  the Specification's workspace (about 15 readers, among them the Specification pages, the Sessions
  navigation and the navigation identity) or its workflow actions now sees a failed re-read offline
  instead of a paused one, and shows whatever it shows when the Runtime is down. The workflow
  history read keeps waiting for the connection. The step progress, the Task progress and the Last hand-off's
  wording ([workflow execution](workflow-execution.md)) are shared with the
  [Specifications list](specs-overview.md), which shows them compact: a row says what this Now says,
  and a row that requires attention leads with the first attention item Now shows in Needs you, in
  the same words. When the wait cannot
  continue, one note names the blocking Tasks as links, by title ("It cannot continue now: Return
  users to where they were is a draft, Audit log of sign-in events is on hold and no other task is
  open."). Now offers the workflow's **main** action: Start
  workflow, Finish step, or Close specification once it ended; none while the workflow waits by
  itself. While a start is being recorded the Start button reads "Starting…" (busy) and the quiet
  line says the same until the new position is read, never a stale "Ready to start". This
  pending state follows the workflow subject across responsive remounts and leaving/reopening its
  Overview in the same application session; changing layout cannot re-enable Start for a request
  still being recorded. Other Specifications keep their independent availability. Under the
  position, **Done when** lists the active step's exit gates as a neutral checklist (an unmet
  gate is an open circle with "not yet"; the list is shared with the Task Now, see
  [Now block](workflow-execution.md#now-block); a step without document gates has no Done when
  at all). When every
  result of the active step needs an unmet exit gate that names a document, opening it (**Open
  behaviour.md**) is the main action, a line above the actions says what is missing ("Add the
  Acceptance section to behaviour.md to finish.") and **Finish step** stays beside it as the
  secondary action (its dialog shows what is still unmet). An unmet gate on the drafts of a step
  that produces Tasks (the breakdown's "each draft has its scope") lists the failing drafts under its
  line in Done when as links, one per line (the first three, then "Show N more"), and opening the
  first of them is the main action (**Prepare scope** on the Task scope, **Open task** for another
  document type); New task then stays the quiet button. Use as scope and a save of `task.md` mark
  the Specification's projection stale, so it is read again as soon as the Overview shows (besides
  the Overview's own refresh): a draft prepared on its Task screen has left the list on the way
  back, without a reload. Beside the main action there is **at most
  one contextual secondary action**, chosen from projection facts, never from step ids: **New task**
  at an active step that produces Tasks while a Task may be created (`specification.createTask`;
  it opens the New task dialog), else **Open <document>** for an unmet exit gate that is not the
  main action, else nothing. New task is never dropped at such a step: when Finish step is not
  available (and no gate action replaces it) New task is Now's only action, primary-styled; beside
  an unmet gate's action and Finish step it stays as a quiet (ghost) button, one tap away. Now never
  offers "View N tasks", on any step, wait steps included: the Tasks section follows it.
  **Workflow ›** in the phase heading opens the
  [Workflow inspector](workflow-execution.md#workflow-inspector) (the Secondary on split layouts,
  a stacked screen on Narrow): Return to an earlier step, the step id and the workflow revision are
  there, never in Now. Workflow history is the header's Activity history. The **⋯** menu holds only
  the operations that are not Now's actions and is absent when there are none. A terminal position
  shows a summary of the Tasks ("All 6 tasks done · 1 cancelled"); an abandoned one its reason
  under the title. **Narrow containment:** below a 40rem page content container Now is a flush band
  across the body padding (`AccentBlock bleed="narrow"`, a container query, never a viewport
  check), not a card inside the sheet: its text lines up with the page gutter, the section after it
  drops its divider, and the tint and the 3 px bar stay. From 40rem (834 included) it is the card.

- **Preparation block** — in Now's place when the Specification has no workflow, no Tasks and no
  Session. Heading **Prepare specification for execution**. When `actions.startSession` is
  available (or its reason is `no_provider`) it offers **Start session**, which opens
  `/specs/:specId/sessions/new`; otherwise it explains the preparation path without a button
  (`sessions_disabled`, `forbidden`, any other reason).
  The `sessions_disabled` case uses the shared [Sessions-off guidance](specification-sessions.md#states)
  naming project policy and how a project maintainer enables it; it remains distinct from a
  forbidden action or failed read.
- <a id="attention-in-now"></a>**Attention in Now** — the
  workspace's attention items are unchanged; Now places each by one rule
  (`attentionPlacementOf`, `@nevo/specflow-contracts`): an item is its own **Needs you** row only
  when it blocks every way forward for its subject until a person acts, agent and manual start
  alike. `owner-action` and `human-step` are not rows: the step is ready and its Next row offers
  the start. `provider-not-chosen`, `model-missing`, `session-unavailable` and
  `archetype-missing` are not rows: the agent start dialog asks for or explains them, and manual
  start is unaffected; the Task keeps its attention mark in the Tasks list. An item another row
  already shows is not repeated: a Task's `awaiting-confirmation`, `attempt-interrupted` and
  `attempt-outcome-unknown` are its open attempt's row, an attempt's `session-input` is its
  "Waiting for your answer" row, and the Specification's own step states (`awaiting-confirmation`,
  interrupted, unknown outcome, `wait-ready-to-settle`, `wait-transition-missing`) are its step
  row. Any other code, and an item without one, is a Needs you row: what it is about (the Task's
  title with its type, `Backend`, never its key; Specification; `Session · Claude`), its reason in
  the attention tone (danger for a broken Task) and the action its code maps to an existing flow:
  Review tasks (the Tasks page filtered to the blocking Tasks), Edit context and Edit dependencies
  (the Task's section), Review new revision, Cancel task, Open task, Resume (a held Task, at once,
  busy while it runs), Return to an earlier step, Answer (an ad hoc Session). Actions without a UI
  of their own (project settings, archetype configuration) have no button: the reason says what
  is needed. A source that cannot answer says so in Now ("Some items that may need you could not be
  read"), never an empty Needs you. The Specification-level `tasks-stuck` item states the
  intervention ("Resolve 2 blocking tasks"); Now's note carries the diagnosis. A Task on hold is a
  row only when the Engine reports it (`task-escalated`, or `on-hold-blocking` when open Tasks
  wait on it or the current step cannot finish while it is on hold); an escalated Task whose decision
  request is answered is such a row, with Resume, until it is resumed or cancelled; a hold that nothing waits on
  is not listed and its Tasks row shows "On hold" with the reason
  ([workflow kernel, Held Tasks](../../../architecture/workflow/workflow-continuation-and-attention.md#continuation-and-attention)).
- **Tasks** — the full list in the Runtime's configured grouping, read with the Tasks page's own
  read (`GET /api/specs/:specId/tasks`, the read Now's Next comes from; it is read again when the
  polled workspace's Task groups, statuses, attention marks or open attempts change, never polled
  on its own). Every non-empty group shows under the shared group header of every grouped list (a
  band with the disclosure chevron, the group's tone, name and count, as on the Specifications
  list; owner, 2026-12-11) with all its Tasks as
  the Tasks page's own **Task row** ([Tasks page](specification-tasks.md#tasks-page)). A group
  starts collapsed when the grouping says so (the default grouping collapses Done and Cancelled); the user's
  toggle of a group is remembered for the visit, so coming back to the Overview keeps it. A row shows
  its state mark, its title, "‹type› · ‹step›" ("UI · Design"; an In progress Task's started work instead,
  "Implementation · Agent working" or "Review · Ready to continue", with its mark) and a chevron,
  and a status line only
  where it says more than the group's name; the Task's key is left to the Tasks page. A held Task that requires attention shows the overlay and its
  hold reason, one line each; waiting, "after …" and "holds up …" name Tasks by title (the Runtime's
  `taskTitles`). The header's count is the exact total; **All tasks** opens the page; **New task** is
  the header's `+` add control when the projection allows creating a Task. Before the list's first
  answer the section is its header (no false empty state); an unreadable list says so in place with
  **Retry**. Without Tasks the section keeps its place with one inline line,
  `The "Break the solution down" step (4 of 7) creates the tasks.` when the run is certain to get to
  a step that produces Tasks (`outline.tasksStep`), else "No tasks yet"; once the workflow ended, or the Specification is closed or being closed, it
  reads "No tasks were created", never "yet". No checkboxes and no bulk actions.
- **Sessions** — the Specification's newest four Sessions by last activity, as the workspace read
  orders them; the same row as in the [Specification Sessions list](specification-sessions.md#rows). A
  Session waiting for the person is a Needs you row in Now instead, never twice. **All sessions** is
  the header's quiet link; when the start is offered, **New session** is the header's `+` add
  control, with or without Sessions; never beside Start workflow. The header shows no count (the
  section is bounded). A Specification without Sessions shows the Sessions page's text, "This
  specification has no sessions yet." With Sessions turned off or an unreadable
  Sessions read the section is left out.
- **Documents** — the Documents page's own row (type glyph and file name, the type in the tooltip
  and read with the name) in a flat list, every row the same height, at most eight before **Show
  all**. Each row carries the shared document state label
  ([document state](documents-tree.md#document-state-label)): **Initial content only**
  while the file is still the initial content the Engine wrote (the workspace read's
  `contentState: baseline`), and how the workflow uses the document now, from the Specification
  projection's `documentRelations`, with "this step" for the active step that Now shows (**Needed to
  finish this step**, in the attention tone only while it refuses Finish now). Both facts are named
  together only when both apply (**Initial content only · needed to finish this step**). When every
  listed document would carry the same content-only label, the header says it once ("4 · initial
  content only") and the rows carry none. **All documents** in the header opens the Documents page. A document opened from
  the Overview takes half of the split workspace, with the Overview in one column beside it. Narrow
  opens a stacked preview with Back to Overview. The header shows the file path when available.
  The document body keeps its
  own headings and uses the shared reading width. **Open full document** opens the Documents editor.

### A closed Specification

The line under the title ends with "Closed", with the green check icon. The Overview is in the archive
collection and has no Now. CI/CD stays in the navigation. Once its worktree is gone there is no Branch block
and no Branch in the navigation, the address of the Branch page opens the Overview, and the Documentation
workspace row says "Open the documentation". When the local integration branch cannot follow, a
[notice](workflow-execution.md#closed-and-something-is-left) says what holds it.

Details begin with these rows, each only when it is known:

| Row            | Says                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------ |
| **Closed**     | when the integration branch got the archive                                                      |
| **Merged PRs** | the merged pull requests of the branch, "#80 › #82 ›", each a link to it on the CI/CD page       |
| **Work PR**    | the pull request that was still open at the Close, with a link to the host and what became of it |
| **Archive PR** | the pull request with the archive, with a link to the host                                       |

- "Merged PR" is singular for one, and "Merged MR" on a host that calls it a merge request. The row waits
  until the worktree is gone: before that the Branch block names the pull request.
- **Work PR** says "Closed", "Open, it has new commits" with the warning icon, or "Not
  confirmed as closed" when the host did not answer or refused. The row goes when the host's list says
  something else by now: merged, reopened, or closed since.
- The numbers need `repository.view`.

## Automation

The Runtime can start the recommended agent for the next step of the Tasks the owner chose, one at a
time. The Overview and the [Tasks page](specification-tasks.md) show its state; both open the same
panel. Where the Runtime has no automation (the demo) nothing about it is shown, and without
`spec.manage` (`capabilities.manage` of its state) it shows without any switch.

- **The way in.** While it is off and the Specification waits for its Tasks, **Automate tasks…** ends
  the line of the Task progress (narrow: the counts go under it).
- **Its row** leads the groups of Now: the state, "2 of 6 chosen tasks done" and, when something holds
  it, what. Pause automation is a button in every state in which automation is on, also while it
  waits or has stopped; it follows the command that leads, if one does. Change tasks… and Switch
  automation off are in its `⋯`.
  What stopped it keeps its own row (a question, a decision request, a usage limit with its reset
  time), so the automation row neither repeats it nor holds a button that repairs it. While an agent's
  status is unknown it is only "Automation waits for you · 2 of 6 tasks". A cause without
  such a row has Check now, which looks again; Continue is only for a paused automation. Check now does
  not lead where the Runtime checks by itself (an unavailable agent, a usage limit). A cause the client
  does not know reads "Automation has stopped", that the cause is not known and that SpecFlow can check
  again, or "Automation is waiting". When the Specification could not be read the Runtime tries again by
  itself, so the row says that it waits and Check now is in the `⋯`.
- **Settings that could not be read** (`unreadable`) never look like automation that is off. The row takes the
  place of Automate tasks…: "Automation is not running: its settings could not be read", neutral, not in Needs you.
  When they are damaged it asks to choose the Tasks again: Choose tasks… (the primary when no row above has one)
  opens the panel with nothing ticked, Switch automation on replaces them, and Remove this message in the `⋯`
  saves that automation is off. At another step of the Specification the row has only that. When
  the file only could not be opened just now there is no command: the Runtime tries again by itself, the state is
  read every 4 s, and the Tasks page has no button for it meanwhile.
- **An unfinished Git operation**: the row reads "Automation is waiting" in its neutral form, without the
  cause: the note above the groups names the operation. Automation goes on by itself when it ends, without a
  notification. What the Runtime refuses meanwhile is not offered, and the row never holds the primary:
  Continue automation, Check now, Add and start this task and Dismiss are left out, and in the panel
  [the line of the operation](workflow-execution.md#while-a-git-operation-is-unfinished) stands where Save or
  Switch automation on stood, under a list that stays readable. Pause and Switch automation off stay.
- **One start left to the owner** (`owner-action`): the Task's row reads "Automation leaves this start
  to you" in place of "Ready to continue". When it is all that automation waits for, its row says that
  it waits for the owner to do one step. It does not promise to continue after it: the workflow may
  leave the next start to the owner too, or another chosen Task may need one that is not chosen.
- **An agent without a record here**: the row says that automation starts nothing until the owner takes
  the step over, because no check can tell more. The same cause with a record waits for the agent's status.
- **With an open decision request** the row does not say that the other Tasks go on: after the
  working agent finishes, the next steps may wait for the decision.
- **Paused by the owner.** While a start is under way that can still end in a working agent (`starting`)
  the row reads "Pausing automation"; it is read every 4 s until that start ended. Then it says
  that the current agent finishes its step, or only that automation starts no further ones: an agent started by hand
  may work, so it never says that none does. Outside a Git operation Continue automation is there all the time, but
  it is not the primary, and the starts in Next wait, until that start ended.
- **Finished.** "Automation has finished" (Review changes with Git, Choose more tasks… while Tasks are
  left) asks nothing of the owner: the row stays in its place over the groups, is not counted in Needs
  you and never holds the primary.
- **The owner is next.** "Automation cannot go on" is the last row of Needs you. When one Task that was
  not chosen is missing, Add and start this task adds it; for several, Choose tasks… opens the panel with
  them ticked and marked. The choice never grows without the owner's command.
- **Queued for automation** is the state of a chosen Task that could start, in Next and on the Tasks
  page. While automation is on, no chosen Task has a start button in Next, also not just before a start or
  between two steps; paused or off, the buttons are back. A Task that waits for the decision on another
  one keeps its button while automation stands. The buttons are also back when automation stopped and
  the owner can get past that with a start of their own: no agent is available, a usage limit no Task
  shows, an agent of another Specification whose outcome is unknown, a person who may not run agents, a
  refused start, or a cause the client does not know. The time a limit resets is then only in the start
  dialog, since the Tasks list knows no limits. After uncommitted changes the buttons stay away, since a
  start by hand is refused too. An unavailable agent is checked again every few minutes; the row says so.
- **A Task left to the owner** that could start (`needsYou`, such as one the owner returned or whose agent
  has to be chosen) stands under Needs you with its start button, not in Next. One with a row there
  already, such as repeated findings or a decision request, gets no second one. A chosen Task that is on
  hold or a draft again, or that a person works on, is counted by the row but has no row in Needs you.
- **After a return of the Specification** to an earlier step automation is paused. The row says so at
  that step, and once the Tasks can start again Choose tasks… asks to check the choice.
- **The panel** has the layout of the Commit panel. Its introduction says what automation does and
  after how many returns a Task is left to the owner (the number of the workflow, or "too many times"
  when the Tasks differ). A Task whose dependency is not chosen says that it will not start and
  offers to choose it too. A chosen Task that cannot start until something about it is repaired says
  so and links to it; Tasks that cannot be chosen yet are listed with the reason. Nothing is sent
  before Save or Switch automation on. When somebody changed it meanwhile nothing is saved: the Tasks the owner added or
  took out are ticked or unticked on the other person's choice, and the panel asks to check it and save
  again. When the other choice names a Task that the list does not have and the list cannot be read
  again, Save waits and the panel offers Retry: the Task is never dropped unseen. A later change is
  refused again in the same way. When the other person paused it, Save keeps it
  paused; when they switched it off, the button reads Switch automation on.

While it is on, its state is read every 4 s in a visible tab, and a change in it reads the workspace,
the Tasks and the state of the checkout again. Each end and start of a step is such a change (`queued`,
`starting`, `starts`), so both pages
follow it within one read. A Task that is worked on is never in Next, also while the two reads end one
after the other, and "3 other tasks are left" waits for a read made after the last Task was completed. Off or paused, an open Overview reads it with its refresh every 10 s, so it shows
what somebody else switched on; the Tasks page reads it when the tab gets the focus again.

The Runtime answers Continue, Check now and Switch automation on before it looks at the Tasks. Until the first
look the row says only that automation is on, and the chosen Tasks in Next have no start button. The
answer has no standing until then, also for somebody else who opens the page, and the state is read
every second while it has none. A first look that fails is said as one, so the waiting always ends.

## Task inventory and row presentation

The [Tasks page and shared Task row contract](specification-tasks.md) owns the full inventory,
URL/text filtering and status/attention presentation used by Overview Task rows. The Runtime's
[grouping owner](../../../architecture/runtime/task-read-pagination-and-grouping.md) remains the
authority for classification, group order and which Tasks are returned.

## What the sections show today

The Overview shows what the Engine and the Session store hold. The demo Runtime renders the same
screens from the same reads: its Engine runs in memory over seeded state (Now, Requires attention,
Tasks and Full Task are a project's; Start, Finish and Task commands change that state until the
Runtime stops), and its documents, Sessions and history are the demo data
([Specification Workspace API, Data source](../../../architecture/runtime/specification-workspace-composition.md#identity-source-and-failure)):

- **Description** — the first paragraph of the overview document's **Goal** section (else its
  first paragraph) as plain text (at most 320 graphemes),
  rendered as delivered, never parsed as Markdown again; empty when there is no readable overview.
  It is held to three lines; **Show more** (the shared disclosure, chevron down) expands the
  overview document when the description was cut (it ends with `…`) or there is none, else the
  description beyond its three lines; a description that fits has no Show more. Without a description,
  **Show description** is offered only when the overview holds more than its initial content (a
  template's empty headings are no description).
- **Now, Requires attention and Tasks** — the Engine's workflow projection and one execution read
  presented in the Runtime's dashboard grouping; an execution the Engine cannot read makes the
  Tasks summary say the Tasks are unavailable.
- **Activity history** is one chronological timeline, newest first and grouped by day (**Today**,
  **Yesterday**, then the date), the same beside Overview and on the phone's stacked screen. It shows
  what was achieved, not everything the system recorded. One place in the UI merges two reads:
  - the Specification's **workflow history**: the agent's attempts at its own steps, the owner's own
    attempts (Start, Finish, the attempt after a take over, Hand to agent), the owner's **Confirm** or
    **Reject** of a result held for confirmation (its own entry at the time it was decided, with who
    decided) and a return while no attempt ran. A wait step's attempt is the workflow's lifecycle
    and is not listed. See
    [Run with agent](workflow-execution.md#take-over-and-the-attempts-history) for an entry's lines;
  - the workspace **activity** events: **Specification created** (the manifest's creation date, at
    the start of its day) and **Session started** for a Session no attempt represents (a chat
    Session outside the workflow), at its time. The Session of an attempt is reached through the
    attempt's **Open session** and has no "Session started" entry of its own; the event stays in the
    data (at most 50 events, bounded by the workspace Sessions section's 100 rows).
    An event shows its time of day (a date-only event only its day heading). The owner's commits
    outside an attempt (the commit SpecFlow makes after an owner's Finish or Confirm) are not recorded
    in any read model yet and are not listed. Task attempts of an agent are in each Task's history.
- **Documents** and **Sessions** come from the Engine's document registry and the Session
  association registry, independently of Tasks.
- **Agent notes** (after Tasks, in the same slot as before; only when the Specification has
  notes) is a preview of the [Notes page](specification-notes.md): "N of M need attention" (only M when none does), **All
  notes** and at most three rows in the Notes page's order, what needs the owner first.
  Rows are the Notes page's simplified rows, the title held to two lines. No actions, no disclosure.
- **Branch** reads the checkout's Git state (`GET /api/specs/:specId/git`). One line, the
  same here and on the Task page, says what the files wait for ([below](#what-the-branch-block-says)). Its header's
  **Open branch** opens the [Branch page](specification-repository.md). Under "N uncommitted files" one
  quieter line says whose they are, only the kinds there are: "15 by the agent · 2 saved by
  SpecFlow · 3 changed outside SpecFlow" (ADR 0029 kinds `attempt`, `saved`, `outside`). The agent's
  files are the ones the take-over dialog lists; "1 uncommitted file · 1 saved by SpecFlow" after a
  take-over is SpecFlow's own record, not the agent's work.
  After Name and Base, in every phase, **Pull request** says "#82 · CI running ›" and leads to the
  CI/CD page; it is absent without a pull request or a host that can be read. The open one is named,
  also when a newer one is merged; without an open one the newest ("#80 · Merged yesterday"). While
  the host cannot be read, its state is left out here and in Now ("#82 · Open"): the CI/CD and
  Branch pages give the time of the old one. Both places share one read, which follows the checks
  as the CI/CD page does, and keep the place of their line until its first answer.

### What the Branch block says

The reason comes from the checkout's Git state. Commit is filled only while the owner is asked to
commit, and here it is secondary while Now has Commit changes… for the same files.

| The files                                        | The line                                                                            | Commit    |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- | --------- |
| An agent works in the checkout                   | "Commit waits for the agent"; whose the files are is not said until its Turn ends   | Disabled  |
| It is not known whether an agent still works     | The same, with an (i)                                                               | Disabled  |
| SpecFlow commits an attempt's work               | "Attempt 2’s work is being committed. Commit waits for it."                         | Disabled  |
| The same, for another specification's attempt    | "SpecFlow is committing another agent’s work"                                       | Disabled² |
| SpecFlow commits its own saves                   | "SpecFlow is committing these files"                                                | Disabled  |
| The commit of a save failed                      | "A document commit failed. Retry it in Documents."                                  | Disabled  |
| An agent's suspension waits                      | "An agent’s suspension waits for your decision"                                     | Disabled¹ |
| An open attempt left its work (stopped, asked)   | "The agent’s files are committed when the step ends"                                | Secondary |
| Another specification has to commit them³        | "Commit required in another specification"                                          | Disabled² |
| They are another specification's, nothing waits⁴ | "These files belong to another specification"                                       | Disabled² |
| The commit of an attempt failed                  | "Commit required to confirm or reject"                                              | Filled    |
| Changed by hand, or SpecFlow's own saves         | "Commit required to run with an agent and to close", or "Commit required to close"  | Filled    |
| The commit of your Confirm or Reject failed⁵     | "The commit of your confirmation failed" (or "rejection", "decisions"), with an (i) | Filled⁶   |
| That commit left files out⁵                      | "Your confirmation needs a commit" (or "rejection", "decisions"), with an (i)       | Filled    |

¹ Secondary when other files can be committed beside those of the suspension.

² Secondary when this specification has files of its own to commit.

³ Specifications that share the checkout: the commit of its attempt failed, or it saved files and has
not committed them, and they hold an agent's start or Close here.

⁴ Its saved files hold neither, such as the workflow state of a step it has started: neutral, nobody has to act.

⁵ Now says the same beside Commit changes…. The line ends with the commit, wherever it is made. The (i), named "Why",
gives the cause. A failed commit is said once SpecFlow tried it again; the (i) says that it tries every minute and, when
Git could not make it, to check `.git/index.lock`, because a commit of yours is refused by the same file. Files are left
out when they also hold other uncommitted changes: that is said at once, and only your own commit ends it.

⁶ Disabled with automatic commits, where the files stay SpecFlow's to commit.

## One or two columns

The arrangement follows the Overview's **content width**, not the viewport.

- **Below 1040 px** it is one left-aligned reading column (`content-standard`): the summary, Main,
  then Secondary.
- **From 1040 px** the summary spans the page and **Main** (left, fluid) and **Secondary** (right,
  320 px) stand side by side, 48 px apart, filling the pane at the workspace's 16 px inset. Now and
  Main's sections start on the line of Secondary's first section. Each region has its slots
  (`resume`, `main`; `related`, `context`, `status`, `details`), so a place never depends on module
  registration order.
- **No empty bands.** Each column stacks on its own; a missing section leaves no gap. Two columns
  show only while Secondary renders something: a Specification whose Secondary sections all render
  nothing stays one column at any width.
- **No oscillation.** Two columns stay until the content is narrower than 1024 px (16 px
  hysteresis), which also absorbs a classic scrollbar appearing with the new arrangement.
- Opening the Secondary narrows the Overview and may return it to one column; that is intended.

The [Task screen](workflow-execution.md#full-task-specsspecidtaskstaskid) follows the same rule.

Keyboard and reading order follow the visible order in both arrangements (Main, then Secondary). The
width is therefore measured on a zero-height sentinel (`useContainerMinWidth`), not a CSS container
query, and Secondary is not mounted before the first measurement.

**State across a crossing.** Main and Secondary stay the same elements in both arrangements (only
their boxes change), so a crossing moves every section without remounting and its view state stays.
Should a crossing remove the focused control, focus returns to the same control, found by its row's
`data-focus-key` (`document:<id>`, `session:<id>`); once the
user moved focus, clicked inside the Overview or blurred to empty space, a later crossing leaves
focus alone. A Secondary opened from such a row returns focus to it the same way.

## Activity history

Activity history is the Overview's Secondary on split-capable layouts, not part of the Primary.

- It is open by default only when the history has entries; an empty, unavailable, forbidden or
  not-provided history never reserves the Secondary and is shown on demand only. The "Specification
  created" event alone does not count as a reason to open it; a Session (later Task or document)
  event does. An empty history says "No history for this specification"; one with only
  "Specification created" lists that entry under its day.
- The Primary header toggle **Activity history** (clock icon, `aria-pressed`) shows and hides it;
  the open Secondary also has its own Close. Now's **Workflow history** opens it as well. While a
  Task or document preview covers the history, the toggle brings the history forward (after the
  preview's leave guard).
- **The user's choice wins.** Once the user shows or hides the history of a Specification, that
  choice holds for that Specification for the rest of the app session (in memory; a reload forgets
  it), including after leaving for Documents or a Session and coming back. Other Specifications are
  unaffected.
- Without a choice the default is taken when the Overview mounts, so a refresh or a first event
  never opens or closes the panel.
- On Narrow the **Activity history** action opens the history as a contextual flow.
