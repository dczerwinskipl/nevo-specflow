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
  - changing the Overview Tasks summary or the Tasks page (/specs/:specId/tasks)
  - changing what the Overview shows on a project Runtime (Now, Requires attention, Activity events, description)
summary: >
  Specification Overview as the control center of one Specification: summary, Now, Requires
  attention, the Tasks summary of the configured grouping, Sessions and Documents; the measured
  two-column arrangement from 1408 px of content width with 16 px hysteresis, focus restore across
  a crossing, Activity history as an on-demand Secondary, the preparation block, and the Tasks page
  (/specs/:specId/tasks) with its validated blocking and group filters.
related:
  - product.specflow.ui.shell-geometry
  - product.specflow.ui.interaction-model
  - product.specflow.ui.application-architecture
  - product.specflow.specification-creation
  - reference.api.specification-workspace
  - reference.api.task-reads
  - product.specflow.ui.specification-sessions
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
description. Below it: **Now** (or the preparation block), **Repository** (the current state of
the work: the checkout's Git, ADR 0029; directly under Now, owner review 2026-12-01; absent while Git
is off), **Requires attention**, **Tasks** (work), then **Sessions**, **Documents** and other
context. **Tasks**, **Sessions** and **Documents** always keep their place: an empty
one is its header and the design system's inline empty state (`EmptyState variant="inline"`).
Requires attention appears only with items, or with its unavailable state when a source cannot
answer; it never shows empty (owner decision on the early-state Overview, variant E, 2026-11-15).

Three concerns stay apart and the UI computes none of them: workflow state (the Engine's projection
and neutral Task facts), attention (the attention projection) and grouping (the Runtime's
dashboard configuration). The Overview renders what the reads deliver.

- **Now** — the Specification workflow's position, in this order: the step title; the **step
  track** (the design system's `Progress` position mode): the step's title and its position
  ("Step 2 of 7", the projection's `outline`) on its label line, the track across the full width
  under it, as the Specifications list draws it; both Now bars and their label lines stop at the
  list's Workflow column maximum (22rem) from the wide breakpoint (768 px) up, so a wide Overview
  or Task page never stretches them; below it they span the Now's content, as a narrow list row
  does (owner review, 2026-11-27, the same in a Task's Now); the full position
  ("Step 2 of 7 · next: Design the solution") is the count's tooltip. Then one quiet line "In
  progress since 11:18 · started by you" ("Attempt 2 · …" only from a second attempt on, never
  "Attempt 1"); then the step's purpose. The track and the number show the step's position in the
  workflow definition, not progress (a workflow may loop or branch, and after a return the current
  segment moves back). The track is one image named "Step 2 of 7: Write the specification"; its
  visible count is not read twice. Before the first start the track outlines the first segment and
  the count reads "7 steps", with "First step · Gather requirements" in words under it (as in the
  list, never only in the tooltip); a completed workflow fills every segment ("All 7 steps done"); an
  abandoned one has no track (the outline no longer says where it stopped). For a `wait` step the
  Task progress follows, once: "1 of 6 tasks done" with "5 ready to start · 1 cancelled · 1 on hold"
  on the same line (zero parts omitted; the ready count is the Runtime's Ready to start group) and
  the Task bar under it (owner, 2026-11-30): one segment per Task in the step track's style
  (`ProgressDistribution`), ordered by state so it reads as progress, not Task order: done (green,
  success), in progress (blue, info; the Runtime's In progress group), ready to start (the lighter
  neutral), waiting or blocked (the track), then cancelled and ended (muted); above 24 Tasks one
  continuous stacked bar of the same colours; one image named by its summary ("1 of 11 tasks done:
  1 in progress, 2 ready to start, 7 waiting, 1 cancelled"). Directly under the Task progress, **Active in Tasks** (owner review 2026-11-30, section 3):
  the label with its count and how many need the owner ("Active in Tasks 3 · 2 need you"), then one
  row per Task with an open agent attempt or an agent result that waits for the owner, in the
  Runtime's `activeWorks` order (those that need the owner first, then the most recent activity).
  A row is the state mark, the Task title (at most two lines, the full title as tooltip) and
  "step[ · attempt N] · state · time" with the state in its tone: working is the Now's spinner in
  the active (info) tone, exactly as the Now's executor line ("Agent working · 6 min"); stopping
  keeps the motion in the neutral tone; waiting for your answer (the Session mark), ready for your
  confirmation (the review mark) and interrupted, needs your decision (the pause mark) are in the
  attention tone, with "asked / finished / stopped … ago"; an unknown outcome (the agent's process may
  still run) is the danger tone with the alert mark, worded as the Now's executor line ("The agent's
  outcome is unknown · started … ago"), never "stopped". The agent ("Claude Code · Opus 5.5 ·
  high", the shared formatter) is only in the row's accessible name. The whole row opens that
  attempt's Session (the Task when there is none to open). Four rows, then "Show N more" (with
  "(k need you)" when hidden rows need the owner) expands the list in place. It is absent when
  nothing is active (an In progress Task with nothing happening is not listed), and outside a wait
  step it follows the position's lines. What needs the owner is also in Requires attention, with its
  action: this list is for getting there. While an agent works the Overview reads the whole workspace
  again every 10 s (there is no Tasks-only read) and the list updates in place. Then the quiet line "Continues by itself when
  every task is done or cancelled". The step progress, the Task progress and the Last hand-off's
  wording ([workflow execution](workflow-execution.md)) are shared with the
  [Specifications list](specs-overview.md), which shows them compact: a row says what this Now says,
  and a row that requires attention leads with the action of the first Requires attention item
  below, in the same words. When the wait cannot
  continue, one note names the blocking Tasks as links, by title ("It cannot continue now: Return
  users to where they were is a draft, Audit log of sign-in events is on hold and no other task is
  open."). Now offers the workflow's **main** action: Start
  workflow, Finish step, or Close specification once it ended; none while the workflow waits by
  itself. While a start is being recorded the Start button reads "Starting…" (busy) and the quiet
  line says the same until the new position is read, never a stale "Ready to start". This
  pending state follows the workflow subject across responsive remounts and leaving/reopening its
  Overview in the same application session; changing layout cannot re-enable Start for a request
  still being recorded. Other Specifications keep their independent availability. Under the
  step's purpose, **Done when** lists the active step's exit gates as a neutral checklist (an unmet
  gate is an open circle with "not yet"; the list is shared with the Task Now, see
  [Now block](workflow-execution.md#now-block); a step without document gates has no Done when
  at all). When every
  result of the active step needs an unmet exit gate that names a document, opening it (**Open
  behaviour.md**) is the main action, a line above the actions says what is missing ("Add the
  Acceptance section to behaviour.md to finish.") and **Finish step** stays beside it as the
  secondary action (its dialog shows what is still unmet). Beside the main action there is **at most
  one contextual secondary action**, chosen from projection facts, never from step ids: **New task**
  at an active step that produces Tasks while a Task may be created (`specification.createTask`;
  it opens the New task dialog), else **Open <document>** for an unmet exit gate that is not the
  main action, else nothing. New task is never dropped at such a step: when Finish step is not
  available (and no gate action replaces it) New task is Now's only action, primary-styled; beside
  an unmet gate's action and Finish step it stays as a quiet (ghost) button, one tap away. Now never
  offers "View N tasks", on any step, wait steps included: the Tasks section follows it. The
  **⋯** menu holds Return to an earlier step, Workflow history (Activity history) and one note with
  the step id and workflow revision; neither appears anywhere else in Now. A terminal position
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
- **Requires attention** — the attention items only, at most five, then **Show N more**, in the
  projection's priority order. Each item names what it is about (the Task's title with its type,
  `Backend`, never its key; Specification; `Session · Claude`), its reason (the attention tone,
  danger for a broken Task; an icon on the first text line; worded in the reader's language from
  the item's facts with Tasks by title, `taskTitles`, for a held Task that holds others up, broken
  or ended dependencies, an escalation and broken files; other reasons keep the Engine's message) and the one action its code maps to an existing flow: Review tasks (the Tasks
  page filtered to the blocking Tasks), Edit context and Edit dependencies (the Task's section),
  Start step, Review new revision (the first-start confirmation), Cancel task (its confirmation),
  Open task (restore a broken Task, meet an entry gate), Resume (a held Task), Return to
  an earlier step (the Specification's Return dialog), Answer (the Session). Actions without a UI
  of their own yet (project settings, archetype configuration) are shown unavailable. The actor
  shows only when it is not the viewer. The Specification-level `tasks-stuck` item states the
  intervention ("Resolve 2 blocking tasks · Approve, resume or cancel them so the specification can
  finish"); Now carries the diagnosis. On a narrow row the actions follow the title and reason.
  A Task on hold appears here only when the Engine reports it (never from the status): escalated
  with no Specification step deciding it (`task-escalated` on the Task), or `on-hold-blocking`
  when open Tasks wait on it or the current step cannot finish while it is on hold (`blocks`).
  Its primary action **Resume** (`resume-task`) sets it ready right there (`on-hold → ready`,
  without a confirmation, like the Task page's Resume; a refusal is a notification; a repeated
  click while it runs sends nothing more, and the same holds for Start step), its alternative
  Cancel task. A hold that nothing waits on is not listed; its row shows
  "On hold" with the reason as its supporting line ([workflow kernel, Held Tasks](../../../architecture/workflow/workflow-continuation-and-attention.md#continuation-and-attention)).
- **Tasks** — the Runtime's preview of the configured grouping, rendered as delivered, always as
  Task rows (no mode switch by Task count). Each group the configuration marks `row` shows its first
  Tasks (at most two, `TaskOverview.rows[].tasks`, chosen by the Runtime in importance order:
  Requires attention first, then held or unable to start with a Task waiting on it, then in
  progress, then Task order) as the Tasks page's own **Task row** ([below](#tasks-page)), on the same
  tracks without a column header. The rows switch with the Tasks page's one 48rem container query
  (no second width switch): at a tablet's 834 px the section is wider than 48rem and keeps the
  columns; on a phone the rows stack. Each group opens with the one group header of every grouped
  list (the Tasks page's and the Specifications list's: a filled band with a disclosure chevron, the
  status dot of the Tasks page's tone, the Runtime's name and the count, "Ready to start 5"); groups
  start open and each can be collapsed (owner review, 2026-11-27), so its rows never repeat the
  state: a row shows its title and Task Type, and a status line only where it says more than the
  group's name. The Task's key is left to the Tasks page. A held Task that requires attention
  shows the overlay and its hold reason, one line each. A waiting Task names the one Task it waits
  for by its title ("Waiting for Identity provider sandbox tenant"), several by count ("Waiting for
  3 other tasks"), never a list of keys; "after …" and "holds up …" name Tasks by title too (the
  Runtime's `taskTitles`; the key only when no title is readable). Under a group's last row a link
  in the link colour "Show 2 more" (read out as "Show 2 more tasks: Waiting") opens the Tasks page
  filtered to that group
  (`?group=<groupId>`); a group that fits shows no link. The section therefore never exceeds
  row groups × 2 rows. Compact groups (Done, Cancelled, Ended) are groups like the others, never
  bare links: the same banded group header with the count, **collapsed by default**, that opens in
  place to the group's Tasks as the Tasks page lists them (read with its `?group=<groupId>` filter
  only once opened); each keeps its own collapsed state while the section lives (owner, 2026-11-30;
  replaces the "Done 2 · Cancelled 1" link line of 2026-11-14). A held Task carries its Requires attention overlay on its row
  only when the Engine reports it; the Requires attention item with Resume and Cancel task is the
  section above (its Resume and Start step show busy while their command runs). **All tasks** in the header opens the page; the header's overflow menu holds
  **New task** when the projection allows creating a Task. Without Tasks the section keeps its
  place with one line, `The "Break the solution down" step (4 of 7) creates the tasks.` when
  the run is certain to get to a step that produces Tasks (`outline.tasksStep`, never a step id: no
  branch on the way; the same line before the run reaches that step and while it is at it), else
  "No tasks yet", with a quiet **New task** beside it when allowed; once the workflow ended
  (completed or abandoned) it reads "No tasks were created", never "yet". No checkboxes and no bulk
  actions.
- **Sessions** — the recommended Session first, then the Specification's other Sessions, at most
  three; the same row as in the [Specification Sessions list](specification-sessions.md#rows). A
  Session waiting for the person is in Requires attention instead, never twice. **All sessions** is
  a quiet header action; when the start is offered, the header's overflow menu holds **New
  session**. A Specification without Sessions shows the Sessions page's text, "This specification
  has no sessions yet.", with **New session** (`chat-plus`) as the section's secondary action when
  the start is offered; never beside Start workflow. With Sessions turned off or an unreadable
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
  content only") and the rows carry none. The overflow menu opens all documents. A document opened from
  the Overview takes half of the split workspace, with the Overview in one column beside it. Narrow
  opens a stacked preview with Back to Overview. The header shows the file path when available.
  The document body keeps its
  own headings and uses the shared reading width. **Open full document** opens the Documents editor.

## Tasks page

`/specs/:specId/tasks` is the Specification's full Task inventory and the navigator's **Tasks**
item (a Full Task under it keeps Tasks active). It renders the Runtime's grouping as delivered, in
configured order, with the groups the configuration collapses (Cancelled, Ended) collapsed; the
section count is the progress text and the header offers **New task** when the Specification
projection allows it. No checkboxes and no bulk actions (plan 06 F12 is deferred).

It follows the [Specifications list](specs-overview.md) collection pattern: the `task` preset of
`CollectionColumns` (`minmax(0,40rem) minmax(15rem,22rem)`, `gap-x-6`), with a **Task | Status**
column header from 48rem of list width, group headers (dot, name, count) across both tracks, and
bounded tracks at any width while the row's hover and focus span the whole row. The filter by id
or title (local state) and the filter chip (blocking or group) are as wide as the title track. Below 48rem the
header is hidden and every row stacks: title, "id · Type", status, supporting line.

A row is the **Task row** (`TaskRow`, reused by the Overview Tasks section):

- **Task cell:** the title (`h3`, the link to the Full Task stretched over the row), then the id in
  mono and the Task Type ("`oidc-callback` · Implementation"). The title track is wide enough that
  an id does not break at Wide.
- **Status cell:** the status mark and label ([below](#task-status-presentation); "Waiting for
  T-02", "Draft · needs approval"), then at most two lines of support (pretty wrapping):
  - the **Requires attention overlay** when the Engine reports one for the Task, in the attention
    tone with `triangle-alert`. It is added under the status, never in its place. A Task on hold
    keeps its reason under the overlay (one line each, the full text in their tooltip), except an
    escalated one, whose overlay already quotes it. The row's item is the read's own `attention` field (the Task's own item, or
    the Specification's `task-escalated` naming it, resolved by the Runtime), or the `tasks-stuck`
    its `blocksSpecification` reflects; the row renders it and never derives attention. A broken
    Task gets no overlay line: its status already says it ("Cannot start · files broken"). The
    reason is worded from the item: a held Task that keeps the step from finishing "<step> cannot
    finish while this task is on hold" (it names the finish; its dependents only when it holds up
    no finish), one that holds up others "holds up T-02, T-03 (+N)", an escalated one "escalated
    to the specification: <feedback>", a Task the `tasks-stuck` names "<specification> cannot
    continue until it moves"; other reasons keep the Engine's message;
  - without an overlay, the hold reason of a Task on hold, verbatim (`holdReason` of the read; the label
    already says "On hold"), or the dependencies of a Task that has not run ("after T-02").

The page's search is router-owned and validated; absence is the default:

- `blocking=specification` (the only value) keeps the Tasks the current `tasks-stuck` names, in
  their groups, resolved by the Runtime when read, never from ids in the URL. A filter bar shows
  "Blocking specification · 2 tasks" (or "Nothing blocks the specification now") with a clear
  button, and the count reads "2 of 7 shown". Review tasks pushes the entry; clearing replaces it.
- `group=<id>` (the Overview's "Show N more tasks: <group>", and an opened compact group's rows) lists only that group's
  Tasks, resolved by the Runtime when read (`GET /api/specs/:specId/tasks?group=<id>`), as rows
  without a group header (also a group the configuration collapses); focus stays where the page
  puts it. A filter chip names the group ("Waiting") with a clear button, and the section count
  reads "4 of 12 shown" (the one count); with none left, "No tasks in this group now". The link pushes the entry; clearing replaces it.
- The two never combine: with both in the URL, `blocking` is kept and `group` dropped.

The filter by id or title narrows the rows on screen, and the section count follows it: "N of M
shown", N the rows left after the URL filter and the text filter, M all the Specification's Tasks
(the same M as the URL filter's count), so N always equals the rows listed. Without a URL filter a text filter turns the progress into
that count ("2 of 7 shown"); with no row left it reads "0 of 7 shown" over "No task matches the
filter.". The blocking chip keeps the Runtime's count of the Tasks it names. While a term is
typed every group with a match is shown expanded, also one collapsed by the configuration or by
the person, so every counted row is on screen; as on the [Specifications list](specs-overview.md)
its chevron stays, `aria-disabled="true"`, named "{group} section expanded while search is
active", and does nothing. Clearing the search restores the collapse the page had before it.

Without Tasks the page shows an empty state with the same logic as the Overview's Tasks, from the
same projection, and no filter by id or title (there is nothing to filter):

- While the workflow runs the title is "No tasks yet" and the description names the step that
  creates them (`The "Break the solution down" step (4 of 7) creates the tasks.`); without such a step
  it says "Tasks appear here once the specification is prepared for work."
- Once the workflow ended (completed or abandoned) the title is "No tasks were created", with no
  step line and no "yet".
- When the projection allows creating a Task (`specification.createTask`, independent of the
  stage) the description adds "You can also create them now with New task." after the step line,
  or reads "You can create them now with New task." alone.

The demo Runtime serves the same Tasks page read: it runs the Engine's workflow over in-memory
state ([ADR 0025](../../../architecture/decisions/0025-demo-runs-the-engine-in-memory.md)).

### Task status presentation

Every Task surface (Tasks page rows, Overview Task rows, Close blocker items, the Full Task status
line, Depends on rows) presents a status by its presented id, one mark and tone each:

| Status (label, presented id)           | Mark                                                    | Tone               |
| -------------------------------------- | ------------------------------------------------------- | ------------------ |
| Draft                                  | `edit`                                                  | neutral            |
| Ready to start (`ready`)               | info `StatusIndicator` dot                              | neutral            |
| Waiting                                | `clock`                                                 | neutral            |
| In progress                            | spinning `loader` (static under reduced motion)         | info               |
| On hold                                | `circle-pause`                                          | neutral            |
| Cannot start (`blocked`)               | none, its slot kept (until a Blocked state is designed) | neutral            |
| Done (`completed`)                     | `circle-check`                                          | success            |
| Cancelled, Abandoned                   | `close`, muted label                                    | neutral            |
| Cannot start · files broken (`broken`) | `circle-alert`                                          | danger (label too) |

One name per state: a status label matches the default grouping's group name ("Ready to start",
"Cannot start", "Done"; coordinator decision 2026-11-17).

One owner each in `features/tasks/read-model`: `getTaskStatePresentation` / `taskStatusSupporting`
(the status) and `taskAttentionOverlay` with its predicate `taskRequiresAttention` (the attention
wording, and whether a row has one at all). Requires attention is an overlay added under the
status, never a status, and only when the Engine reports it. The Runtime presents only the ids of
this table; an unknown id is a contract drift that development builds assert. The general rule
(mark + label, tone meanings, attention as an overlay) is the design system's
[Status and attention on a row](../../../design-system/principles/information-row-hierarchy.md#status-and-attention-on-a-row).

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
- **Repository** reads the checkout's Git state (`GET /api/specs/:specId/git`); the Repository and
  Changes pages are not implemented in project mode and are hidden.

## One or two columns

The arrangement follows the Overview's **content width**, not the viewport.

- **Below 1408 px** it is one left-aligned reading column (`content-standard`) in the order above.
- **From 1408 px** the summary spans two columns that fill the pane at the workspace's 16 px inset.
  The **work column** (left, flexible) holds Now (or the preparation block), Repository, Requires attention and
  Tasks. The **context column** (right, `22rem`–`30rem`) holds Sessions, then Documents, then any
  other context. Sessions has its own slot (`resume`), so its place
  never depends on module registration order.
- **No empty bands.** Each column stacks on its own; a missing section leaves no gap and both columns
  start on one line under the summary. Two columns need a section on each side; otherwise the
  Overview stays one column at any width.
- **No oscillation.** Two columns stay until the content is narrower than 1392 px (16 px
  hysteresis), which also absorbs a classic scrollbar appearing with the new arrangement.
- Opening the Secondary narrows the Overview and may return it to one column; that is intended.

Keyboard and reading order follow the visible order in both arrangements (one column in priority
order; two columns: the work column, then the context column). The width is therefore measured on a
zero-height sentinel (`useContainerMinWidth`), not a CSS container query, and the context sections
are not mounted before the first measurement.

**State across a crossing.** Work sections move without remounting. Context sections change parent
and remount; their view state lives outside them (Documents' "show all" is kept per Specification
for the visit). Focus inside them returns to the same control, found by its row's `data-focus-key`
(`document:<id>`, `session:<id>`), but only when the crossing removed the focused control; once the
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
