---
id: product.specflow.ui.specs-overview
type: product
title: Specifications list (Specs Overview)
status: current
scope: specflow
areas: [ui]
tags: [specs, overview, attention, readiness, search, archive, pull-request, ci]
read_when:
  - changing the Specifications list, its sections, rows, search or Current/Archive switch
  - deciding what a Specification row may show or link to
  - adding a state or a responsive rule to the Specifications list
summary: >
  The Specifications list at "/": backend-owned Current sections from where each Specification's
  workflow run stands (Requires attention, In progress, Not started, Ended) or a flat list when the
  Runtime has no work status, the row anatomy (the current step, as the Overview's Now names it) and
  its information budget, Archive rows, search with filtered counts and forced disclosure,
  responsive behaviour and states.
related:
  - product.specflow.ui.interaction-model
  - product.specflow.ui.shell-geometry
  - product.specflow.specification-creation
  - reference.api.specs-overview
  - reference.api.change-requests
  - design-system.principles.information-row-hierarchy
---

# Specifications list (Specs Overview)

The Specifications list (UI title **Specifications**; "Specs Overview" in code and the API) is the
default product entry at `/?collection=current|archive`. It answers, in order: what requires my
intervention now, what is being worked on (and at which step), what has not started, and what has
ended but is not archived yet. It does not own Task evidence, Session transcripts or workflow
inspection; those are reached after entering a Specification.

The read is `GET /api/specs/overview` ([Specs Overview API](../../../reference/api/specs-overview.md)).
Classification, ordering and section membership are Runtime-owned; the UI MUST NOT infer attention
from raw statuses, readiness from lifecycle strings, current execution from historical Session
associations, or a representative Task for a batch.

**Progress is the workflow run.** The manifest has no status (an older manifest's `status` key is
ignored); archived is the `specs/archive` location, the Archive collection. Sections and the
situation follow the Specification's workflow run, the same position its
[Overview](specification-overview.md)'s **Now** shows, in the same words and with the same
components, so the two screens never contradict each other. The Runtime reads every row in one
Engine read without Git (the Overview's own rules: Tasks, attention, start blockers), never one
request per row from the client.

## Current: sections

The Runtime supplies one `classification.section` per Specification and the enabled section ids in
display order (`sections`; a project may configure `specs.overview.current.sections` in
`.nevo/config.yaml`, ids only, no labels or rules). Defaults, in order:

1. **Requires attention** (`requires-attention`) — progress waits on a person: an attention item of
   the workflow (the Overview's Requires attention: a step to start, Tasks to decide, a blocker) or
   an attention signal on the Specification, a Task or a Session. Agent launch settings (a missing
   model or provider) are not attention here: the agent start dialog asks for them (owner, Q2);
2. **In progress** (`in-progress`) — the run is at a step (an attempt works on it, it waits between
   attempts, or it waits for its Tasks), or a Session executes, without higher attention;
3. **Not started** (`not-started`) — the workflow run has not started;
4. **Ended** (`ended`) — the run ended (completed or abandoned) and Close has not archived it yet.

A Specification that is [being closed](specification-overview.md#a-close-that-goes-on) through a pull request
stands in **In progress**, and in **Requires attention** when the Close goes on only after somebody acted. From
the moment the integration branch has the archive it is in the Archive collection.

Precedence is `requires-attention > in-progress > not-started > ended`. `unknown` (**Status
unavailable**) holds a Specification whose workflow cannot be read; it is added after the configured
sections whenever a row needs it. A Specification appears in exactly one section. A section with no
rows is not rendered. The UI maps ids to its own i18n labels.

**Layout follows the data.** When no Specification in the collection has a real section or a
reason its workflow could not be read (a project Runtime that knows the Specifications but not
their work status), the list is **one flat list**: title and facts, an **Updated** column, and a progress column only when some row has
progress. It never shows a "Status unavailable" group with empty columns. The decision is taken
from the whole collection (`overviewCapabilities`), never from a search result, so typing does not
change the layout. A row the Runtime could not read (`unreadable`) is a status, not missing data:
it stays under **Status unavailable** with its reason, and a `busy` read (SpecFlow busy or
recovering from a stop) is the quiet marker **State unavailable · busy** with "Refresh the list in a
moment. If it keeps happening, restart SpecFlow.", not the danger line of files that cannot be read. A `recovery` read (the project lock
is held by a process nothing proves stopped) keeps the danger line and names the exact command
(`nevo-specflow specs documents recover --confirmed-stopped`, after stopping every SpecFlow
process of the project).

A Specification whose checkout cannot be used keeps its row, and the other rows are as always:
`worktree-missing` when the folder of its worktree was deleted or moved, `worktree-mismatch` when the
folder there is not the worktree SpecFlow registered (for example made again with `git worktree add`),
`worktree-unreadable` when the system does not let SpecFlow read that folder (permissions, or a program
that holds it), `manifest-missing` when the checkout is there without the files of the Specification,
`manifest-invalid` when a `specification.yaml` in its worktree is not valid or gone while its folder
stays, as with the conflict markers of a merge (`nevo-specflow specs validate` in that worktree names the
file and the error). The row has the tone of attention, not of
danger, and says what to do in the words its own page uses; in the archive the line stands under
**Closed** and its date. When something of its Close is left, only that is said: the rest of a Close
completes without the folder of the worktree. Title and key come from the last commit of its branch. A Specification
that no commit has is named by its branch, or by its id when the branch is not known either.

An empty collection shows only the empty state, without column headers.

## Row anatomy and information budget

A row is one link to `/specs/:specId` (with the collection as return context) and has one stable
meaning: its destination never changes because another issue became the most important. There is
no trailing arrow and no row actions menu.

- **Title** (`title-sm`), the row's accessible name and primary hit area.
- **Facts line** under the title: key (monospace, muted: less prominent than the state), at most
  two tags plus `+N`, and the [pull request](#pull-requests) with its state: `#82 CI failed`,
  `#84 Draft`, `#78 Merged yesterday`, and "Merged into `x`" when that is not the integration branch.
  The icon before the number says whether it is open, a draft, merged or closed, as on the Repository
  page; only the state of an open one that is not a draft has an icon of its own. Icon and number are
  one link, the only nested target of a row, to the [CI/CD page](specification-ci.md) of that pull request. They stay on one line; a
  long text beside them wraps.
- **Workflow**: where the workflow run stands, with the Overview's Now components in their
  compact list form (`StepProgress`, the hand-off wording of `LastHandoff`) and its words, one
  source for both screens. The compact form has the Now's grammar in body text (owner review,
  2026-11-27): the step title with its position ("Step 6 of 7") on the track's own label line, the
  DS segmented **step track** (compact) across the full width of the cell under it, its steps
  coloured as the Overview's phase bar (owner, 2026-12-11): the steps declared before the current
  one done (green), the current one blue, the rest the empty track; then one line:
  - at a step: who or what the step waits for, as Now says it: the running attempt ("Attempt 1 ·
    agent working since 11:18", "In progress since 11:18 · started by you"), between attempts
    **Ready to start**, the hand-off the next attempt must act on (**Changes requested**,
    **Returned to this step**), and for a wait step with no Task to start "Waiting for N of M
    tasks" (the Tasks that can start are the row's Task progress, below);
  - **Not started**, with "7 steps" on the label line, the not-started track and "First step ·
    <title>" under it when the archetype's workflow resolves;
  - **Work completed** (success check icon), with its Task progress in the Tasks column ("12 of 12"); **Abandoned** (muted archive icon) with when it was abandoned, and no track and no
    Task progress;
  - while it is being closed: **Closing** with its position ("Step 2 of 5"), the track of the Close, and what
    it waits for in the words of the Overview. When somebody has to act, that line leads the cell with the
    warning icon.

  **Requires attention** leads with what to do, from its lead item (the same record as the
  Overview's, `attention.first`): the first item the Overview shows as Needs you, by the one shared
  placement rule (`attentionPlacementOf` in `@nevo/specflow-contracts`), else the first item in
  the Overview's order; so the row never leads with something the Overview folds into a Next row or
  the agent start dialog while a Needs you item exists. The row's sort and attention count are
  unchanged (every item still counts). Like the Overview, an interrupted or unknown agent attempt
  leads before the other items. The Overview orders its Task attempt rows (a result awaiting
  confirmation, an attempt's question) by recent activity, which the list does not have, so the
  lead may differ among those. The lead says its intervention ("Resolve 2 blocking tasks"),
  else its action in the Overview's words ("Start Review the breakdown"; on a Task with the Task's
  title, "Resume · API"), else its reason; warning icon, attention tone. The step track stays under
  it, and its line says how many more items there are ("1 more item requires attention"). The
  items are the Overview's own: besides the workflow's, any associated Session that waits for input
  ("<session> waits for your input"; the row leads with it and never says "agent working since"
  while the agent waits for you) and an agent attempt, of a Task or of the Specification's own
  step, that stopped without a result or whose outcome is unknown (so a step an agent no longer
  works on, for example after a hard kill, never reads "agent working since"). An agent that ended
  its Turn without a result reads "The agent is waiting for your answer.". An attention signal that is not the workflow's (demo evidence only) keeps its passive icon
  (review: document inspection; blocked: warning; input, decision or unknown reason: conversation)
  with the step block as its one concurrent qualifier; without a workflow position a Session count
  ("1 session active") is that qualifier. Summary prose is never a link.

  A Specification whose workflow cannot be read says so in its row, **Could not read this
  Specification**, with why (`unreadable.reason`: its files are not valid, could not be read, the
  project was busy, or something unexpected the Runtime logged); the other rows are unaffected.

- **Tasks**: the Overview's Task progress, compact, in the same grammar as the workflow. While the
  workflow waits for its Tasks it is the Now's (`NowTaskProgress`, owner, 2026-12-11): "Tasks: N
  of M" with "1 running · 2 ready" on the right of the same label line and the Now's Task bar
  under it: done (green), running now (blue: an agent's Turn working or stopping, a person working
  on the attempt), started but not running (the lighter blue: an interrupted attempt, a result to
  confirm, a Session that waits for input, a continuation), the rest the track. The running count is
  the Runtime's (`workflow.tasks.running`, counted from the same reading of the open attempts as the
  row's attempt attention, with no other read); without it no started Task is said to run. "Ready"
  is the Runtime's Ready to start group (the Now's also counts continuations). Away from the wait
  step: `TaskProgress` compact, "Tasks: N of M" with its ended or on hold Tasks on
  the right ("1 on hold") and the bar (a stacked bar above 24 Tasks). In columns the header says "Tasks",
  so the cell says "N of M". The counts wrap under it only where they do not fit. The bar's name has the
  full sentence ("5 of 9 tasks done · 1 running") and the title for assistive technology;
  **No tasks yet** (muted) when the Specification has no Tasks, an explicit unknown/invalid text,
  and nothing for an abandoned run.

Both bars have the compact height and the same alignment, and their empty part is the
`progress-track` token of the DS `Progress`, shared with the Overview's Now. **Narrow rows read as
the Now**: identity (title, muted key), then the workflow, then the Tasks.

**Spacing of a narrow row** (owner, 2026-12-27): title to facts 4 px, facts to workflow 12, a label to
its bar 4, workflow to Tasks 12, 12 above and below the row, 24 between the groups.

The row never lists Task ids, several concurrent signals, raw workflow labels, provider, model,
branch or owner details.

**Columns.** From a 48rem collection width the rows share column tracks with a column header:
Current `Specification | Workflow | Tasks` (`minmax(18rem,32rem) minmax(15rem,22rem)
minmax(11rem,18rem)`), flat `Specification | Updated [| Tasks]` (`minmax(0,40rem) 8rem [12rem]`),
Archive `Specification | Milestone | Pull request`. The current tracks grow together from their
minimum toward their maximum, so at an ordinary width the title gives room to the two full-width
bars instead of pushing them to the edge, and on a wide frame every track stops at its maximum and
the rest of the row stays empty while its surface, hover and focus span the whole list. Text blocks
above the rows (search field, notices) keep the 40rem title-track width
([App Shell geometry](shell-geometry.md)). Below 48rem each row stacks in the same order and the
Updated date moves into a line under the title.

The tracks, the column header and the 48rem switch belong to the shared collection pattern
(`CollectionColumns` in `shared/operational-list`), not to this list: its presets `specification`,
`specificationFlat`, `specificationFlatWithProgress` and `specificationArchive` are the columns
above, and the Tasks page and the Overview Task rows use the `task` preset of the same component
(`Task | Status`, `minmax(0,40rem) minmax(15rem,22rem)`, with an optional column header and one
supporting line under the status, at most two lines with pretty wrapping). A list changes its
geometry by choosing or adding a preset there, never with its own container queries.

**Section headers** are the one group header of every grouped list (`OperationalGroupHeader`, also
the Tasks page's and the Overview's Tasks groups): a filled band, so a header never reads as one of
its rows (owner review, 2026-11-27), not a Card: a leading disclosure chevron, the status dot in
the section's tone, the label and the count, on the rows' content axis. Separation between sections
is larger than between rows. Rows follow
[information row hierarchy](../../../design-system/principles/information-row-hierarchy.md); no Card
per row or section.

**Dates.** An instant (Updated, when an archived one was closed) is shown as the calendar day in
the reader's time zone; a date-only value (`2026-09-01`) is shown as that day in every zone.

## Pull requests

The Current rows show the open pull request of the Specification's branch, also when a newer one is
merged. Without an open one they show the newest, merged or closed, only when all Tasks are done:
before that it belongs to earlier work, and the Branch page has it. All come from one read for the
whole list ([`GET /api/change-requests`](../../../reference/api/change-requests.md)), never one per
row. The words and icons are the
[Branch page](specification-repository.md#pull-requests)'s, so an open one can also say "Waiting
for review" or "Ready to merge"; a draft says only "Draft". Ready is the word of the host here: the list
reads no branch, so what is only on this computer is said on the Overview. The list does not wait for this read, and
nothing is said in the list when it gives nothing: without a Git host, without a sign-in or without an answer
the rows stay as they are, and the CI/CD page says why. After a failed read the rows keep the pull
requests read before and leave out the state ("Open"), which may be old.

It reads when the list opens, when its window gets the focus back and with **Refresh**. Beyond that it
reads once a minute, only while the page is visible and CI runs for one of the listed pull requests
(or for 2 minutes while CI has not started or the host is about to merge one).

While a row shows a Close that goes on by itself, the list of Specifications is read again every 10 s, and at
once on a return to the page.

## Archive

Archive is historical browsing, not steering. Every row says **Closed**, the last closed first (a note
above the list says so), with `archivedAt`, or `completedAt` where only that is known, or without a
date. When something of a Close is left that needs a person, such as the worktree or the local integration
branch, a line with the warning icon says it under the date. The UI never takes that date from another
field. Archive has no sections and no disclosure.

A Specification that was closed through a pull request links the one that brought its archive, as the
Details of its Overview do. Like there, it needs `repository.view`. The place stays empty for one that was
closed without a pull request or in another clone. The list never asks the Git host for it. One
whose files were moved back by hand and that was then closed without a pull request keeps the earlier
link.

## Search, counts and disclosure

- A search field appears once the Current collection has at least 12 rows, in Archive as soon as it
  has one, and stays while a term is typed. It matches title, key, tags and the number of a
  shown pull request (`#82`) within the selected collection.
- One filtered view feeds the rows, the section counts and the empty state. A count is the number
  of matching rows in that section; collapsing never changes it. Sections without a match disappear.
- A one-Specification section keeps the same heading, count and disclosure as a larger section.
  The heading communicates the Runtime classification; keeping its interaction stable avoids a
  different control as rows are added, removed or filtered. No special singleton layout is used.
- Every section starts expanded except **Ended**, the terminal group (completed or abandoned, not
  archived yet), which starts collapsed like the Overview's Done group (owner, 2026-11-30). Without
  a search term the chevron toggles its section
  (`aria-expanded`, "Collapse/Expand {section} section"). Collapse state is local to the mounted
  screen, not in the URL or settings.
- While a term is typed every section with a match is forced expanded: the chevron stays,
  `aria-disabled="true"`, named "{section} section expanded while search is active", and does
  nothing. Clearing the search restores the user's own collapse choices.
- No match is a filtered empty state ("try another title or clear the search") with a clear action,
  distinct from an empty collection.

## Header and actions

The application header names the screen once, at every width, with the Specifications collection
icon and **Specifications** (the Narrow identity, and on Wide and Compact the trail's current item),
with a refresh indicator. The body repeats no visible title: its `h1` is kept for assistive
technology and focus only (owner review, 2026-11-27). Actions: **New specification**
(primary) when creation is available ([Specification creation](../specification-creation.md)) and
**Refresh**, which re-reads only the displayed collection and keeps the current rows while it runs.
An empty Current collection offers New specification in its empty state instead of the header. A
**Current / Archive** segmented control switches the collection (collection state, not workflow
state). The Background operations panel sits above the list when the host provides it.

## Responsive

Wide and Compact keep the same hierarchy in one Primary surface; navigation may be persistent or a
Drawer. Narrow keeps the same sections, summary and order with stacked rows; the whole row stays the
target and no critical state is hidden behind hover. Header and icon are the same on every layout
(see Header and actions).

## States

- **Loading:** header and controls keep their geometry; restrained row skeletons.
- **Empty Current:** empty state with New specification. In project mode, a successful empty
  collection also reads the existing archetype catalogue. If it has no usable archetypes, replace
  the generic prose with the same short missing/invalid-definition blocker and **How to fix it?**
  details action used by
  [Create](../specification-creation.md#user-choices). Pending, failed and forbidden catalogue reads
  keep their distinct explanations; they never claim definitions are missing. New specification
  stays reachable for the full form. The empty state's Refresh re-reads creation availability after
  external repairs; the header Refresh retains its collection scope. Archive, search results and
  nonempty lists do not gain this first-run catalogue read.
  **Empty Archive:** concise empty state.
- **Read failed:** a notice with Retry; with rows already shown they stay (a transient refresh
  failure keeps the last permitted projection). A collection switch hides the previous collection.
  401 enters session recovery; 403 opens the standalone access-denied screen.
- **Closings unreadable:** "SpecFlow could not read which specifications are being closed." above the rows, which
  stay as their workflow says.
- **Demo:** a quiet sample label next to the collection switch when the Runtime serves demonstration
  data.
