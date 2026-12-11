---
id: ideas.specflow-ui.overview-work-orchestration.implementation-spec
type: engineering
title: Specification and Task Overview redesign — implementation specification
status: draft
scope: specflow
areas: [ui, workflow, ai]
tags: [overview, now, tasks, sessions, task-md, brief, specification, implementation]
read_when:
  - planning or implementing the redesigned Specification or Task Overview
  - changing the workspace read, workflow results, outline or Session activity order for the Overview
  - changing how task.md is treated as a Task's scope (brief, context, agent scope, breakdown finish)
summary: >
  Bounded, decision-complete implementation specification of the accepted Overview redesign (design
  v4): verified contract gaps G1–G9 with the backend read contracts they need, a refresh budget,
  observable UI acceptance per region and state for both subjects, the task.md scope rules (O5),
  Session activity ordering, the authoritative docs to update, review units and the owner questions
  still open. Revised after the independent spec review.
related:
  - ideas.specflow-ui.overview-work-orchestration
  - ideas.specflow-ui.overview-work-orchestration.design
  - ideas.specflow-ui.overview-work-orchestration.review
  - ideas.specflow-ui.overview-work-orchestration.task-scope
  - ideas.specflow-ui.overview-work-orchestration.spec-review
  - product.specflow.ui.specification-overview
  - product.specflow.ui.workflow-execution
  - product.specflow.ui.interaction-model
---

# Overview redesign: implementation specification

Profile: `nevo-agents:spec-writer`. Verified on branch `docs/overview-work-orchestration-idea` at
`c80e734dc` (main `6f16c4449`; main has since gained only #358, a notes detail fix). Revised after
the independent review ([spec-review.md](spec-review.md), see the last section). This is an idea
document: it does not change current product rules. The normative docs change in the implementation
PR (§8).

The design is accepted ([design.md](design.md), owner decisions O1–O6 in
[the idea](../overview-work-orchestration.md#owner-decisions-on-the-storybook-mock-2026-12-10)).
This document does not redesign it. Where the design is silent and evidence decides, this spec
decides and says so. Where only the owner can decide, §11 asks.

**Readiness: partially ready for decomposition.** Everything except the parts named in §11
(Q1–Q6) is decided. Each question names the work it gates. The rest can be planned now.

## 1. Goal and boundary

Goal: the owner returns to a Specification or a Task and, within seconds, sees where the run is,
what last actually happened, what can be done now (with the real command beside its facts), and how
to resume the related Sessions. The Task screen is a focus view: its scope (task.md), its NOW, its
Sessions and results. Every command maps to an action that exists today.

In scope (one PR, per the owner's one-PR-per-feature rule; §9 gives review units):

- Specification Overview and Task screen composition: Main + Secondary from 1040 px, regions, Sessions
  before Tasks, full grouped Task list, shared section headers.
- One NOW grammar (`TaskNow`, `NowBlock`, Specification Now) for both subjects: progress (O4 = D
  phase bar), work groups Needs you / In progress / Next (at most 3), Last completed, primary rule,
  pending, stale.
- Backend reads that the grammar needs (§4): recent results, next work with command availability,
  outline phases and the workflow definition, Session activity order, within a stated refresh
  budget.
- Task scope (O5): task.md shown as the scope, brief and context changes, creation paths, the agent's
  write restriction (§6).
- Navigation: Task Back to its origin, routes from a finished Task Session to the Specification and
  the Task.
- The authoritative docs (§8).

Out of scope (idea §8, unchanged): Git diff/Push/Revert/Discard per attempt; the document review
workspace; provider recommendation by quota; cross-Task or cross-Specification Session reuse;
parallel writes; automation; batching; an unread inbox; a multi-Specification dashboard; extra
launch instructions. Also out: missing actions G2a–G2d (answering a question from the Overview,
provider-neutral resume #218, deciding an unknown outcome, bulk Stop). The Overview does not render
them as buttons. It navigates to where the action exists today.

## 2. Decided inputs

| Input                                                          | Source                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------- |
| O1 = A: Run with agent primary, manual secondary               | design.md §0                                              |
| O2 = A: full grouped Task list on the Overview, Done collapsed | design.md §0                                              |
| O3 = A: Main + Secondary from 1040 px content, 320 px column   | design.md §0, §4 (verified boundary)                      |
| O4 = D: phase bar from step kinds, fallback without a wait     | idea, owner decisions table; design.md §6                 |
| O5 = B: task.md is the scope, summary one line                 | idea, owner decisions table and its consequences          |
| O5: no automatic sync, no migration, no one-time copy          | idea, owner decisions table (was SD4)                     |
| O6 = A: at most 3 Next suggestions, continuations first        | design.md §0                                              |
| Empty NOW groups never render                                  | idea, owner decisions table                               |
| Sessions keep their newest rows even when NOW links them       | idea, owner decisions table                               |
| Last completed spans the Specification and its Tasks           | idea, owner decisions table; idea §3 "Recent work"        |
| State → real action map                                        | design.md §5 table                                        |
| Handoff minor items                                            | review.md "Minor items" (all closed except carry-overs 7) |
| Quiet-read stale threshold (two failures in a row)             | `product.specflow.ui.specification-overview` (current)    |
| Touch targets by hit area, never the visual                    | `design-system.implementation.react.component-guidelines` |

Spec decisions taken here from evidence (reversible, not owner questions; SD1 is mentioned to the
owner):

- **SD1. Rejected results appear in Last completed.** A rejected result is a finished execution whose
  step did not complete. The row reads "Rejected by you" (or by the person who rejected it) with
  View feedback, never with a completed or done mark. The same rejection also appears in Next as
  "Changes requested · View feedback" (a rejection is a return hand-off,
  `packages/workflow/src/execution/replay.ts:412-414`). This duplication is accepted: the two rows
  answer "what happened" and "what can I do". Pending results never appear (design §5).
- **SD2. Summary display:** one line with line clamp and Show more, never silently truncated. The
  4000-character limit stays (task-scope analysis Q4, Q5).
- **SD3. task.md stays the first Documents row** of the Task (states, editor tab). The Task scope row
  is the reading view (task-scope analysis Q7; the mock keeps it).
- **SD5. Unavailable agent on a Specification row.** The row shows no Run with agent button.
  Shared causes show once in NOW, never per row: checkout causes as the checkout blocker note
  (design §5), and the agent limit, provider not ready and Sessions disabled with today's
  `AgentBlocker` wording, as one note. Only row-specific holds show per row ("Waits until ‹Task›'s
  outcome is known"). Missing provider or model is not a cause: the option stays available and the
  dialog resolves it.
- **SD6. Phase-bar segment state is declared position** relative to the current step, the same
  semantics as today's "Step N of M" outline (definition position, not progress). On a branching
  workflow a skipped step can show as done (§12, R5).

## 3. Capability map (verified)

Status: **exists**, **partial** or **missing**, at `c80e734dc`. Paths are repo-relative.

### 3.1 Contract gaps G1–G9

| Gap                                    | Status                                | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Consequence                                                                                                                                              |
| -------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1 Last completed across spec + Tasks  | **partial**                           | Per-subject `GET .../workflow/history` (`specflow-engine/src/workflow/agent/history/workflow.ts`, max 200). The workspace `tasks` contribution already holds one Engine reading with every run (`readExecution` `tasks: 'all'`, `operations/execution-read.ts:153-187`; `features/tasks/workspace/engine-contribution.ts:131-201`). The attempt record has step, actor (agent `details.sessionId` / person `actorId`), outcome, `endedAt`, confirmation (`packages/workflow/src/execution/run.ts:42-125`). | Missing only as a composed list. It is composed from the reading the workspace already holds, with no extra read: B1.                                    |
| G2 Work rows with commands             | **partial**                           | `activeWorks` (state, needsOwner, actor, activityAt, sessionId) from the same reading (`tasks/workspace/active-works.ts`). The reading has every Task's `ActionProjection`. Runtime agent facts are judged per subject (`agent-execution/step-execution/operation.ts:502-565`, `availability.ts:132`). No `nextWork` list. No per-row command availability.                                                                                                                                                | Missing: next work (ordered, capped, counted) and row command availability: B2.                                                                          |
| G2a–d                                  | **missing, out of scope**             | No Overview answer, no provider-neutral resume (#218), no unknown-outcome decision, no bulk Stop.                                                                                                                                                                                                                                                                                                                                                                                                          | Navigation only, as today (§1).                                                                                                                          |
| G3 Workflow definition with step kinds | **partial**                           | Spec projection `outline` = stepCount/current/next/tasksStep only (`specflow-contracts/src/workflow/projection.ts:1293-1314`). `WorkflowStep.kind` exists for the next step only. The Task read carries its definition's steps and transitions without `kind` (`specflow-contracts/src/tasks/task-read.ts:231-237`). No Specification definition read. A wait step has exactly one `tasks-finished` transition (`definitions/workflow-rules.ts:64-92`).                                                    | Phases need outline steps with kind (B3a). The inspector needs one definition shape for both subjects (B3b). Visited path: existing `/workflow/history`. |
| G4 Checkout blocker for agent starts   | **exists**                            | `GET /api/specs/:specId/git` → `waits.runWithAgent` and `files[]` with kind (`specflow-contracts/src/documents/checkout-git.ts:66-92`), used by `RepositoryBlock` `blockerLine`.                                                                                                                                                                                                                                                                                                                           | Frontend only: the NOW blocker shows when `waits.runWithAgent` is true. "Commit changes…" opens the real Commit panel.                                   |
| G5 Ad hoc Session → Task association   | **partial; not needed**               | Creation-time association exists: `POST /api/specs/:specId/sessions` accepts `taskIds` (`specflow-contracts/src/sessions/associations.ts:32-34`). Attaching an existing Session later: missing.                                                                                                                                                                                                                                                                                                            | New Session from the Task screen passes `taskIds: [taskId]`. Attaching later stays out of scope.                                                         |
| G6 Meaningful activity order           | **missing** (incidental field exists) | `updated_at` moves on every non-telemetry change (`sessions/persistence/worker.ts:201-208`), including rename/archive/unarchive (`session-management.ts:104-113`). The list orders by `a.created_seq` under a `specId` filter, served by `session_associations_spec(spec, created_seq)` (`catalogue.ts:121-150`, `schema.ts:76`). The workspace scan also produces the Activity history's "Session started" events from the same 100 rows (`session-associations/workspace/contribution.ts:271-360`).      | B4 (bounded sections only; §7). The Activity history keeps created order.                                                                                |
| G7 Task scope authority                | **missing** (direction decided)       | Brief inlines summary, never names task.md (`agent-execution/brief/render.ts:999-1008`). An explicit context is used as is (`task-policy.ts:45-52`). A Task-subject attempt holds `documents.save` / `documents.classify` on its own Task (`agent/scope/scope.ts:101-109`). A direct file edit is refused only by the finish-time attribution (`agent/boundary/attribution.ts:320-385`, called from `agent/boundary/index.ts:206,241`).                                                                    | §6 and B5.                                                                                                                                               |
| G8 Launch progress stages              | **exists (client)**                   | `tasks/execution/agent/agentStartProgress.ts` (checking → recording → opening-session → starting-agent), `startedSessionIntent`.                                                                                                                                                                                                                                                                                                                                                                           | Frontend only (F5): the row follows the in-flight start, not the dialog.                                                                                 |
| G9 Checkout hold per row               | **partial**                           | `checkoutHold` on one subject's projection. `activeWorks` `outcome-unknown`. Runtime `busy` facts with `holder-outcome-unknown` (`availability.ts:15-75`).                                                                                                                                                                                                                                                                                                                                                 | Part of B2: row availability carries the hold, so the UI never guesses which rows an unknown outcome blocks.                                             |

### 3.2 Frontend items F1–F8 and implementation notes

| Item                                                     | Status                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 NOW grouping, O6 order and cap, primary rule          | Missing in production; consumes B2. Order and cap come from the Runtime; the grouping, merge order (§5.4) and primary rule are one presentation function.                                                                                                                                      |
| F2 Task Sessions via `GET /api/sessions?specId=&taskId=` | Endpoint exists (`sessions/http/list.ts:36-70`), unused by any Task screen. With activity order: B4.                                                                                                                                                                                           |
| F3 Workflow inspector / Activity history as a screen     | Missing (inspector). Secondary push stack exists (`AppWorkspace`, interaction-model "Narrow").                                                                                                                                                                                                 |
| F4 One row / Last completed component                    | Missing. `NowExecutor`'s content moves into the row (design §10). The same row function serves Task rows, Task step rows and Specification step rows (§5.3).                                                                                                                                   |
| F5 Row pending follows the start mutation                | Missing; G8 exists.                                                                                                                                                                                                                                                                            |
| F6 Stale page disables state-changing commands           | Partial: `workflowExecution.now.readStale` alert exists in `SpecificationNow.tsx:75`. No page-level disabling. Trigger: the current two-failures threshold (§5.6).                                                                                                                             |
| F7 `RepositoryBlock` `commitEmphasis`                    | Missing (mock used a class swap, `QuietCommit`).                                                                                                                                                                                                                                               |
| F8 `TaskProgress` "N in progress · N ready to start"     | Missing (today "ready to start" only).                                                                                                                                                                                                                                                         |
| Touch targets of compact controls                        | Defect against the current rule: `Button size="sm"` (`packages/nevo-ui/src/components/actions/Button/Button.tsx`) and `TextAction` (`packages/specflow-ui/src/shared/actions/TextAction.tsx`) lack the hit-area recipe (`hitAreaClassName` / `hitAreaBlockClassName`). Visual sizes unchanged. |
| Shared section header and add control                    | `SectionAddButton` lives in `features/tasks/authoring/`. It moves with the shared header actions to specflow-ui `shared/` (per `engineering.shared.code-organization`), next to `shared/workspace-section`.                                                                                    |
| Breakpoint                                               | Today 1408 px, `useContainerMinWidth` with hysteresis 16 (`features/specs/workspace/WorkView.tsx:20-26`). Becomes 1040 / 320 px.                                                                                                                                                               |
| Task screen layout                                       | Today a single reading column (`tasks/pages/FullTaskView.tsx`, `authoring/TaskAuthoringView.tsx`). Becomes Main + Secondary with the same rule (#291).                                                                                                                                         |
| Done collapsed                                           | Exists: default grouping `done.collapsed: true` (`specflow-runtime/src/features/tasks/presentation/default-grouping.ts:141-146`).                                                                                                                                                              |
| Task Back                                                | Always the Tasks page (`tasks/routes.tsx:94-95`), as documented (interaction-model "Back and Close"). The "document promoted from the Overview" history-index precedent exists in the same doc.                                                                                                |
| Finished Session routes                                  | Only "Open task" or "Open specification" by subject (`features/tasks/contributions/session-conversation/sessionStepState.ts:187-219`). No route from a Task Session to the Specification.                                                                                                      |
| Feedback destination                                     | `FeedbackView` opens in the subject's Secondary stack (`tasks/execution/feedback/feedbackStack.tsx:123`). There is no history anchor per hand-off and no history across subjects.                                                                                                              |
| "Always first" label                                     | Production labels task.md "Always first" only when it happens to be entry 0 (`tasks/.../context/contextModel.ts:57`).                                                                                                                                                                          |
| Plan order                                               | **No plan order is stored.** The Tasks page orders a group by importance, then id (`presentation/importance.ts:44-52`, `board.ts:85-97`). Dogfood ids are slugs, so the id tie-break is alphabetical (Q1).                                                                                     |

## 4. Backend contract changes

Exact schemas belong in the reference docs and the contract code (§8). This section fixes the
semantics, the owner, the bounds and the acceptance. All new reads are **read-only and lock-free**,
add **no Engine snapshot read** to the Overview refresh beyond the budget in §4.6, do **no per-Task
reads** beyond the bounds named below, and run unchanged in the demo Runtime (ADR 0025, same Engine
logic in memory).

### B1. Recent results (G1)

- **Owner:** Engine (selection and order, one pure function over a run set), composed by the Runtime.
- **Specification-wide: inside the workspace.** `sections.tasks.data.recentResults: { items, hasMore }`,
  at most 10 items, composed by the Engine function from the reading the `tasks` section already
  holds (the Specification's run and every readable Task's run). No extra read. NOW and Last
  completed therefore come from one reading and never disagree.
- **Task screen:** `GET /api/specs/:specId/tasks/:taskId/workflow/results?limit=<n>` (default 10, at
  most 20), the same function filtered to that Task. `spec.view`. `Cache-Control: no-store`. Errors:
  the typed `WorkflowError` codes of the existing workflow routes. It costs one snapshot read and
  replaces nothing the Task screen polls today (§4.6).
- **Which records count:** an attempt of a **work** step that ended with outcome `transition`,
  whose confirmation is absent, `confirmed` or `rejected`. Excluded:
  - pending confirmation (it is a NOW row);
  - wait-step attempts (no actor);
  - `returned`, `abandoned` and `taken-over` attempts;
  - owner returns.
- **Order:** by `at` descending. `at` is the confirmation time when a confirmation was decided,
  otherwise `endedAt`. Ties: Specification before Tasks, then Task id ascending, then the run's
  `sequence` descending. Within one run, `sequence` decides even when clocks repeat.
- **Item facts:**
  - subject (Specification, or Task with id and title);
  - step id and title (the step id when the pinned definition is missing);
  - attempt number and `sequence`;
  - `at`;
  - transition id, label and definition `result` (no `tone`: the UI's `isFailResult`,
    `tasks/execution/presentation.ts:108-115`, stays the single presentation rule);
  - confirmation state, time and actor, when decided;
  - actor: agent (provider, model and their titles, effort) or person (`actorId`);
  - `sessionId` for an agent attempt;
  - `hasFeedback` (the outcome's feedback, or a rejection's).
- **Commit (optional):** the item MAY carry the attempt commit (short sha) when the journal is read
  for the returned items only. If that bound cannot be kept cheaply, omit the field.
- **Authorization:** Session references follow `authorizeSessionReferences`
  (`specs/workspace/authorize-projection.ts`), extended to `recentResults`. An unreadable Session is
  omitted from the item; the item stays, without a Session link.
- **Acceptance:**
  - Engine unit tests over a memory store: Specification and Tasks interleaved; manual completion
    (person actor, no session); confirmed and rejected results ordered by decision time; pending
    excluded; equal timestamps resolved deterministically; Task filter; limit and `hasMore`;
    definition changed.
  - Runtime tests: the workspace field is filled from the existing reading (no additional store
    read, §4.6 guard); the Task route's 403/404 and Session redaction.

### B2. Next work and row command availability (G2, G9)

- **Owner:** Runtime tasks workspace contribution (`features/tasks/workspace/engine-contribution.ts`)
  composing the existing single Engine reading. Agent judgement reuses `withRuntimeReasons`
  (`agent-execution/step-execution/availability.ts`). The decision point for availability stays the
  Engine projection plus that one Runtime judgement. Nothing is re-derived in the UI.
- **`sections.tasks.data.nextWork`** (new): `{ items, total, continuations }`.
  - Eligible: a readable, approved Task with `facts.startable` (position `ready`, or `not-started`
    with no start blocker), not definition-changed.
  - `kind: continuation` when the Task's run exists and is `ready` at a step. `kind: fresh` when not
    started. `reason` for a continuation: `changes-requested` when the Task projection's hand-off is
    a `fail` result or a return (this covers a rejected result), else `next-step`. Both Task workflow
    transitions to the next step are `continuation: auto`, so continuations mainly appear when the
    automatic start was refused or the owner works manually.
  - Order: continuations first, then fresh, each in **plan order (Q1)**.
  - `items` holds at most 3. `total` counts every eligible Task. `continuations` counts the eligible
    continuations.
  - Each item: task id and title; step id and title; `kind`, `reason`; `since` (the hand-off time
    for a continuation, absent for fresh); `human` (the step accepts a person); `agent`: available
    (with `providerRequired` / `modelRequired`) or unavailable with the existing `reason` / `cause` /
    `detail` / `holder`. The Runtime reasons are applied, except that the baseline stays unchecked
    and no Session reuse options are included: the dialog and `GET .../agent-execution/check` judge
    those, as today.
- **`activeWorks[].commands`** (new):
  - **Shape:** availability per command the row may show (design §5): `finish` (owner-working),
    `stop` (working, waiting-for-owner), `resume` (Continue) and `takeOver` (interrupted). Each is
    `{ available: true }` or `{ available: false, reason }`, with the existing projection reason
    codes (for example `checkout-busy` with `holder-outcome-unknown`, `attempt-commit`,
    `attempt-outcome-unknown`).
  - **Sources:** `finish` from the Task's `actions.finish` in the reading plus the Runtime hold.
    `resume` and `takeOver` from the same Runtime judgement the Task projection's `agentAttempt`
    uses.
  - **Bound:** the judgement is bounded by the number of open attempts, which the read already
    visits for their Turn state.
- **On-hold rows** come from the existing attention items `on-hold-blocking` / `task-escalated`
  with their existing `action` / `secondaryAction` (`resume-task`, `cancel-task`). No new field. A
  hold that blocks nothing is not attention. It stays visible in the Tasks list and in the progress
  line ("N on hold"), not in NOW.
- **Specification's own attempt** is not an `activeWorks` row. Its states come from the
  Specification projection (§5.3, M3), which the Overview already reads.
- **Shared facts and bounds:** sessions-enabled, the busy writer, agent slots and provider readiness
  are read once per request, memoized per provider. At most 3 next items. No Engine read per Task.
- **Writes are unchanged:** a row command opens the same dialog or calls the same operation as the
  Task page. The dialog reads that one Task's projection when it opens (one read per user action)
  and sends the expected step and attempt. A stale availability is refused by the Engine or Runtime
  with its existing typed error, which the dialog shows.
- **Authorization:** the workspace is `spec.view`. Commands for a caller without `spec.manage`
  behave as today's NOW does. No new permission mechanism.
- **Acceptance:**
  - Runtime unit tests on `workspaceTasksOf`: continuations before fresh; cap 3 with `total`;
    unknown outcome on one Task makes every other row's agent start and `finish` unavailable with
    the hold reason; provider not ready; agent limit; provider/model required stays available;
    definition-changed excluded; the ordering comparator is the Tasks page's (Q1 = a).
  - The §4.6 guard: one Engine reading per workspace request, whatever the Task count (#333).

### B3. Workflow outline phases and definition read (G3)

- **B3a, outline steps (Engine, `operations/outline.ts`; projection `outline`).**
  - `WorkflowOutline` gains `steps`: every declared step, in declared order, with id, title, `kind`
    (`work` | `wait`), `position` and `phase` (`preparation` | `execution` | `finish`).
  - The execution phase is the wait step. Steps declared before it are Preparation, after it Finish.
  - `phase` is present only when the definition declares exactly one wait step. Otherwise it is
    absent and the UI falls back (O4). Never derived from names or indexes.
  - Specification projection only. The Task projection keeps no outline (intentional today).
  - Acceptance: Engine tests (one wait, none, two), and a contract test.
- **B3b, one definition shape for both inspectors.**
  - `GET /api/specs/:specId/workflow/definition` and `.../tasks/:taskId/workflow/definition`
    (Runtime route subject loop, `routes.ts`). `spec.view`. Read on demand when the inspector opens,
    never polled.
  - Returns the pinned definition, or the one a first start would pin: workflow id, title, version,
    revision, description; steps in declared order with id, title, kind, purpose, executors; per step
    the transitions (id, label, result, target step and title or terminal outcome, `on` for a wait
    transition, automatic continuation); the declared returns.
  - Definition changed or missing: the existing typed refusal.
  - Both inspectors use this route. The Task screen stops using `sections.work.definition` for the
    inspector; the Task read keeps that section for its other consumers, unchanged. The visited path
    is the existing `/workflow/history`, attempts in sequence order.
  - Acceptance: route tests for both subjects; contract test.

### B4. Session activity order (G6, bounded; §7)

- **Owner:** Sessions store and catalogue (`features/sessions/persistence`), the workspace Session
  contribution, the list route.
- **Store:**
  - New column `activity_at` on `sessions`, **copied into `session_associations`** in the same
    transaction, with an index `session_associations(spec, activity_at, created_seq)`. This mirrors
    the existing `a.created_seq` and serves the association-scoped order without a sort over all
    of the Specification's Sessions.
  - Moves on the writes listed in §7 (not on rename, archive, unarchive or telemetry).
  - Initialized to `createdAt`. Existing rows are backfilled from `updated_at` (pre-production, no
    compatibility ceremony).
- **Read model:** `lastActivityAt` on `WorkspaceSession` and on the list item.
- **Workspace `sessions` section:**
  - `items`: non-archived associated Sessions ordered by `activity_at` desc, then `created_seq`
    desc, at most 100 (`hasMore` as today). The Overview renders the first 4, with no exclusion of
    Sessions NOW links or that attention names.
  - `sessionStarts` (the Activity history's "Session started" events) **keeps created order**: a
    second, index-only scan by `a.created_seq` limited to the same 100. With more than 100 Sessions
    the history still lists the 100 newest, as today.
- **List:**
  - `GET /api/sessions` accepts `order=activity` (default `created`) **only without `cursor`**.
    The page then carries a new field **`hasMore`** on `SessionListPage` (present only with
    `order=activity`; `nextCursor` absent). A cursor with `order=activity` is refused
    `SESSION_INPUT_INVALID` (400).
  - Authorization still runs after the scan, within the existing scan budget of 500 rows
    (`http/list.ts:182-196`): the activity page is exact among the first 501 rows by activity. For a
    Task-filtered page of 10 this is not a practical limit; `hasMore` is true when the budget ran
    out.
  - The Task screen reads `?specId&taskId&order=activity&limit=10`.
  - The full Sessions page keeps created order and keyset paging (unchanged contract).
- **Acceptance:**
  - Store tests: rename/archive do not move `activity_at`; a Turn does; the association copy
    matches.
  - Catalogue tests: order and tie-break; `sessionStarts` stays created order with more than 100
    Sessions.
  - Route tests: `order=activity` page with `hasMore`, and the refusal with a cursor.

### B5. Task scope enforcement (G7; rules in §6)

- **Owner:** Engine (context rule, agent scope, breakdown finish, Take over and Commit panel facts),
  Runtime (brief), UI (dialog, flags).
- **Contract points:**
  1. Effective context always starts with the Task's main document (§6 R2).
  2. `admitAgentOperation` receives the target document id and refuses the protected write
     (§6 R4, if Q3 = a). New refusal reason `task-scope-protected` under `AGENT_SCOPE_REFUSED`.
  3. A "changed outside SpecFlow" fact for task.md (§6 R4 prevention).
  4. Produces-tasks finish refusal `WORKFLOW_TASK_SCOPE_MISSING` naming the Tasks (§6 R5, if
     Q4 = a).
  5. Brief `task` section (§6 R3).
- **Acceptance:** in §6.

### 4.6 Refresh budget

Every read the two screens make, and when. "Snapshot" = an Engine `store.read` of the Specification.

| Screen   | Read                                                       | When                                                                                                                           | Snapshots   |
| -------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Overview | workspace (`tasks` incl. `nextWork`, `recentResults`, ...) | 10 s while visible (unchanged), focus, after a write                                                                           | 1           |
| Overview | Specification workflow actions (projection, `outline`)     | 10 s while visible (unchanged), focus, after a write                                                                           | 1           |
| Overview | Tasks list `GET /api/specs/:specId/tasks` (full list)      | **not polled**: on mount, on focus, and whenever the workspace `tasks.groups` change (task id → group, status, attention mark) | 1 when read |
| Overview | git state                                                  | 20 s (unchanged), focus                                                                                                        | 0           |
| Overview | definition                                                 | only when the inspector opens                                                                                                  | 1 when read |
| Task     | Task read, Task workflow actions                           | as today                                                                                                                       | as today    |
| Task     | Task results `.../workflow/results`                        | on mount, focus, and when the Task projection's position or hand-off changes                                                   | 1 when read |
| Task     | Task Sessions `?order=activity&limit=10`                   | on mount, focus, after creating a Session; not polled                                                                          | 0           |

Per 10 s Overview refresh: **2 snapshot reads, unchanged from today**. A Runtime test guards the
workspace at one Engine reading regardless of Task count. The Overview Tasks section MAY render from
the workspace `groups` instead of the Tasks list read if the implementation proves the rows identical
(same projection); then the extra read disappears.

## 5. UI behavior (observable acceptance)

All copy in EN and PL, light and dark. Phone shots with touch emulation. Every NOW control reaches
44 px on coarse pointers through the hit-area recipe, never by enlarging the visual. No new design
language, no bands, no empty side columns, no labels "Main" / "Secondary". Glass materials are
unchanged (`design-system.implementation.theming`).

### 5.1 Layout and order

- The measured content width decides (`useContainerMinWidth(1040, { hysteresis: 16 })`):
  - growing: 2 columns from 1040;
  - shrinking: 2 columns down to 1024, 1 column at 1023;
  - growing again: no flicker.
- Two columns: Main fluid, Secondary 320 px, gap 48 px. One column: capped at `content-standard`.
- Two columns render only when Secondary has content. Opening the Workflow inspector or Activity
  history narrows the content and may return to one column.
- Focus survives a crossing (existing `usePreserveFocusAcrossLayout`). No horizontal overflow at
  320, 375, 768, 1039, 1041, 1500 or 1920, with long names too.
- **Specification Overview:**
  - Main: identity → NOW → Sessions → Tasks.
  - Secondary: Documents → Documentation → Agent notes → Repository → Details (workflow with
    "Workflow details", revision, key).
  - One column keeps that order with Secondary last.
- **Task screen:**
  - Main: identity → NOW → Sessions.
  - Secondary: Depends on → Documents → Context → Notes → Repository.
- The Requires attention section is removed from the Overview only if Q2 = a.

### 5.2 Identity

- **Specification:** unchanged (`SpecificationSummarySection`).
- **Task:**
  - title; "Task · type" with the copyable key; the summary (SD2);
  - a **Task scope** row: document icon, link-style label, edit pencil, disclosure chevron (down;
    up while open, `aria-expanded`). It expands in place to task.md rendered as markdown with a
    small "task.md" caption.
  - Baseline task.md shows "Initial content only" with the edit action. A task.md changed outside
    SpecFlow shows that fact (§6 R4).
  - The pencil opens the existing Secondary editor. A refusal (busy agent Turn, archived) is
    explained in place with the existing reason.
  - Draft / on-hold / cancelled notes and the refusal alerts stay as today.

### 5.3 NOW anatomy (both screens, one component set)

- **Header:**
  - Specification: the current step's title is the card header, with "Workflow ›" on the right.
  - Task: the step title and "Workflow ›".
  - The ⋯ menu's items move: Return goes to the inspector; Workflow history to the page header's
    history action; step id and revision to Details (Specification) and the inspector header.
- **Progress, Specification only (O4 = D):**
  - Shown when `outline.current` and `outline.steps[].phase` are present.
  - Preparation steps are short segments: done ones green, the current one blue. Execution is one
    wide segment. Finish steps are short segments with the empty track until current.
  - Labels Preparation / Execution / Finish. Widths are emphasis only.
  - While a wait step is current: a divider, "**N** of M tasks done", then "N in progress · N ready
    to start" (then "N on hold"), then the Task bar (F8). The counts are Tasks.
  - **Fallback** (no phase facts): the phase-less header with the Task bar when Tasks exist.
  - Not rendered on a terminal run.
- **Checkout blocker:** when `git.waits.runWithAgent`, one note with the file count and "Commit
  changes…", which opens the Commit panel. The Repository Commit is then secondary (F7). Other
  shared agent causes: one note (SD5).
- **Groups:** Needs you, In progress, Next, in that order. An empty group never renders.
- **Row sources, one row function** for every subject:
  - **Specification at the wait step:** Task rows from `activeWorks`, the attention items (§5.4)
    and `nextWork`. The title opens Task Overview. "All ready tasks ›" on the Next label line links
    the Tasks page filtered to Ready when `total > items.length`. The Next count is `nextWork.total`.
  - **Specification at an ordinary step, and at acceptance:** the Specification's own step rows from
    the Specification projection (`position`, `agentAttempt`, `actions.start/finish/confirm/reject`,
    `attemptCommit`, `checkoutHold`), with the **same row function and commands as the Task screen's
    step rows**. Ready: one Next row with "Ready to start · since …", the step's purpose, Run with
    agent and Start myself.
  - **Task:** the Task's step rows from its projection.
- **Last completed** (B1):
  - The newest item, with its outcome (SD1 for a rejection). Facts line: subject · step · actor ·
    time · commit when known.
  - Links only when they exist: Open session (when `sessionId`); View feedback (when `hasFeedback`),
    which opens the existing `FeedbackView` for that item's subject in the Secondary stack (for a
    Task item on the Overview: the Task page with its `FeedbackView` open).
  - "N earlier results ⌄" on the label line expands the returned items in place. On the
    Specification there is no `hasMore` link (no history across subjects); each row's subject link
    leads to its history. On the Task screen `hasMore` links the Task history.
  - A person's result names them as today's hand-off does ("You" for the caller).
  - Not rendered when there is no item. Never duplicates a pending result.
- **Details on demand:** purpose, gates and the full history stay reachable (inspector, history).
  No default wall of step instructions.

### 5.4 State → content → command (real actions only)

"Nav" = navigation. Facts come from the named projections. The commands are design §5's. "Spec
step" = the Specification's own attempt on an ordinary step or acceptance.

| State (idea §5)                        | Facts source (Task rows / Task screen)                                   | Facts source (Spec step)                                              | Group / content                                                                                                                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft / not started / ready            | Task projection `position` / `next`; `nextWork`                          | Spec projection `position` `not-started` / `ready`, `next`            | Next. Run with agent primary when `agent` is available, Start myself secondary (Task screen, Spec step). Draft Task: lifecycle Approve as today.                                                                                        |
| Missing default, manual available      | `agent.kind: available` with `providerRequired` / `modelRequired`        | same on the Spec projection                                           | Run with agent enabled. The `AgentStartDialog` asks for the choice. No warning on the Overview.                                                                                                                                         |
| Creating session / starting            | client start operation (G8)                                              | same                                                                  | The row shows "Creating session…" and a disabled "Starting…" from start until the operation settles and the next read shows the attempt. Closing the dialog keeps it. No second launch.                                                 |
| Agent working / stopping               | `activeWorks` `working` / `stopping`; Task `agentAttempt`                | `agentAttempt` turn state                                             | In progress, with executor line and "since". Open session and Stop agent (direct, no confirmation, as today). Stopping: Open session only.                                                                                              |
| Owner working                          | `activeWorks` `owner-working`; Task `actions.finish`                     | `position` active with a person; `actions.finish`                     | In progress, "You're working on it". Finish ‹step›… (`FinishStepDialog`). Not Needs you.                                                                                                                                                |
| Waiting for answer                     | `activeWorks` `waiting-for-owner`                                        | `agentAttempt` owner wait                                             | Needs you. The question. Answer the question (Nav → Session), Stop agent.                                                                                                                                                               |
| Confirmation required                  | `activeWorks` `awaiting-confirmation`; Task `actions.confirm` / `reject` | `actions.confirm` / `reject`; `agentAttempt` proposal                 | Needs you. The proposed result and its next transition (step or end, from the existing `agentAttempt` proposal facts). Task screen and Spec step: Confirm, Reject…. Spec Task row: Review result (Nav → Task).                          |
| Changes requested                      | `nextWork` continuation `changes-requested`                              | Spec `position` ready after a `fail` hand-off or return               | Next, ahead of fresh starts. "Changes requested" with View feedback. Run with agent.                                                                                                                                                    |
| Interrupted / failed                   | `activeWorks` `interrupted`; `commands.resume` / `takeOver`              | `agentAttempt` interrupted; `continue` option; take-over availability | Needs you. Its known cause (the existing `agentAttempt` facts: turn ended without a result, Session missing, quota, refusal) and Resume agent (Continue), Take over… (`TakeOverDialog`), each only while available.                     |
| Unknown outcome                        | `activeWorks` `outcome-unknown`; B2 holds                                | `agentAttempt` unknown; `checkoutHold`                                | Needs you. Check outcome (`managedSessionsApi.reconcile`), Open session. **No primary on the page.** Other rows show "Waits until ‹subject›'s outcome is known" from their unavailable availability.                                    |
| Attempt commit pending / failed        | Task `attemptCommit`                                                     | `attemptCommit`                                                       | Today's commit-pending note and Retry commit with the operation's error; writes unavailable meanwhile.                                                                                                                                  |
| Task execution                         | wait position; `nextWork`; `activeWorks`; `taskOverview.stuck`           | —                                                                     | Zero eligible: no Next. Nothing runnable and nothing in progress: say what is awaited (the stuck Tasks or the dependency wait) and what unlocks it. All settled: today's quiet line, and Re-evaluate wait when `attention.waitAttempt`. |
| Gate / Git blocker                     | `git.waits`; step gates (`nowActionPlan`)                                | same                                                                  | Checkout blocker note with Commit changes…. Unmet gate: today's "Open ‹document›" main action.                                                                                                                                          |
| On hold / escalated                    | attention `on-hold-blocking` / `task-escalated`                          | —                                                                     | Needs you. The reason (hold reason), Resume task, Cancel task….                                                                                                                                                                         |
| Terminal / abandoned                   | Task `position.kind: terminal`                                           | `position.kind: terminal`; `specification.exit`                       | Outcome; Close specification as today; no work groups; Last completed stays.                                                                                                                                                            |
| Stale / loading / forbidden / disabled | query state; section `state`                                             | same                                                                  | §5.6.                                                                                                                                                                                                                                   |

**Row order and bounds (deterministic):**

- **Needs you:** the Specification step's own row first (when it needs the owner), then the
  `activeWorks` rows that need the owner in their existing order (need the owner first, then most
  recent activity, then Task id), then the attention rows in the Engine's attention order (Q2
  decides which kinds). **Never capped.**
- **In progress:** the Specification step's own row first, then the remaining `activeWorks` rows in
  their existing order. **Bounded as today:** 4 rows, then "Show N more" (with "(k need you)" when
  relevant) expands in place.
- **Next:** at most 3, the `nextWork` order (Task rows), or the one Specification step row.

**Primary rule** (both screens, one function over the ordered rows):

1. none while the page is stale or any agent outcome is unknown;
2. else the first command of the first Needs you row that has an available command;
3. else the checkout blocker's Commit changes…;
4. else the first available command of the first In progress row that has one;
5. else the first Next row with an available command (continuations first).

A candidate without an available command passes the primary to the next candidate. At most one
filled button on the page. A disabled control is never filled.

### 5.5 Sections and section headers

- **Shared header** (moved to specflow-ui `shared/` with `SectionAddButton`): icon, title, count
  where the total is exact, a quiet "All …" ghost link when a full view exists, the add control as
  `SectionAddButton` (a `+` icon with its name as tooltip), and ⋯ only for other operations. This
  applies to Tasks, Sessions, Documents, Agent notes, Task Context and Depends on.
  - The Sessions count is omitted: the section is bounded at 100.
  - Documents' "All documents" moves out of ⋯ to the ghost link.
  - New task moves out of ⋯ to the add control.
  - New session moves from below the list to the add control.
  - The controls respect permissions, wrapping and 44 px hit areas on touch.
- **Overview Tasks:** the full grouped list with the Tasks page's rows and group headers, the same
  component (same data, same component), read per §4.6. Done is collapsed by the group's
  `collapsed`, the others open. The toggle is remembered for the visit. The empty state is inline.
- **Overview Sessions:** the newest 4 by activity (B4) with the shared Session row. All sessions;
  New session.
- **Task Sessions:** the Task's Sessions by activity, 10 (B4). Empty: "No sessions for this task
  yet". New session creates it with `taskIds: [taskId]` (G5). "All sessions": Q6.
- **Task Notes:** the Task's notes (existing notes read with the Task target), the shared note row.
  Hidden when there are none (as the Overview preview).
- **Details** (Specification Secondary): workflow (opens the inspector), revision, key.

### 5.6 Pending, stale, forbidden, disabled

- **Stale** (the current threshold, `product.specflow.ui.specification-overview`): two quiet
  refreshes of the workspace read or the subject's projection failed in a row, or the owner's
  explicit Refresh failed, while earlier data is shown.
  - One page notice says when it was read and why, with Retry.
  - Every state-changing command is disabled in place.
  - Navigation (Open session, Review result, links) stays live.
  - There is no primary.
  - One transient failure changes nothing visible.
- **Loading:** sections keep their layout. No false empty state before the first answer.
- **Forbidden / unavailable sections:** they keep their existing distinct states (forbidden ≠ empty
  ≠ failed). Sessions unreadable shows its alert with Retry, not an empty list.
- **Disabled:** an unavailable command renders only where the design keeps it visible, and its
  reason is shown. Otherwise it is not rendered (G2 rule, SD5).
- **Pending operations:** "Creating session…", "Starting…", "Stopping…", completed, failed and
  unknown are distinct.
  - A hand-off is never shown as final while another operation is still pending.
  - A failure names the operation's reason and the repair target (Commit panel, document, Session).
  - Secrets are never shown.

### 5.7 Navigation

- **Task Back to origin**, the same mechanism as "a document promoted from the Overview":
  - Opening a Task from the Overview records that history entry's index. Back (and the breadcrumb's
    parent crumb, named "Overview") then steps back, and the Overview returns at its scroll with
    focus on its title.
  - Opened from the Tasks page: Back steps back to that visit, its filter included.
  - Deep link, reload into a replaced entry, or any other origin: the Tasks page, unfiltered (as
    today).
  - The Narrow Back label names the same parent ("Back to Overview" / "Back to Tasks").
  - No history loops.
- **Finished Task Session** (Session workflow notices,
  `features/tasks/contributions/session-conversation/sessionStepState.ts`):
  - For a Task attempt whose notice has no pending decision: "Open specification" (button-styled,
    first) and "Open task" (link).
  - When the notice carries a decision or resume action, that action stays primary and both routes
    are links.
  - Specification attempt: "Open specification" only.
  - Ad hoc Sessions keep their existing association navigation.
  - Each route lands on the subject's NOW heading.
- **Inspector:** "Workflow ›" opens it as the Secondary on split layouts, and as its own stacked
  screen with "Back to ‹screen›" on Narrow (F3). The same holds for Activity history.
  - Content: where now (step, "Step N of M", task-execution mark, purpose); what can happen next
    (transitions with automatic / by you, and Return when `actions.return` allows it, with today's
    dialog and confirmation); the path so far (history, repeats numbered); the definition's steps.
  - It never draws the steps as progress.

### 5.8 Stories

Production stories with coherent fixtures cover every row of §5.4 on both screens, **including each
Specification-step state on an ordinary step** (agent working, stopping, question, awaiting
confirmation, interrupted, unknown outcome, owner working, commit pending, commit failed), the
primary-rule cases (unavailable first candidate passing on), the In progress bound, stale after two
failures, and, if Q2 = a, one story per attention item kind (including permission and read-failure
variants).

## 6. Task scope (O5)

**R1. Presentation.** The Task screen shows the summary (SD2) and the Task scope row (§5.2). The
production "Always first" label stays, because R2 makes it true.

**R2. Context guarantee.** The effective context of every Task starts with its main document
(`task.md`, the `task` document, `TASK_MAIN_DOCUMENT`), required.

- An explicit list without it gets it prepended. A list naming it elsewhere has it moved first,
  `required: true`.
- One Engine function (`task-policy.ts` `effectiveContextOf`) is the only decision point. Task
  create and edit store explicit lists normalized by the same function. Lists stored before are
  normalized on read.
- Context issue indexes refer to the effective list, as today.
- The context editor shows task.md first and cannot remove or move it.
- Acceptance: Engine tests (missing, elsewhere, default, `required: false` input), and a UI test for
  the label and the locked entry.

**R3. Brief.** The `task` section of a Task step's brief (`agent-execution/brief/render.ts`):

- names task.md as **the Task's scope**, with its path, revision and content state, read first;
- keeps the summary as a one-line label;
- says so when task.md holds only its initial content;
- states that task.md is read-only for this attempt (if Q3 = a) and where execution notes go.

The breakdown brief's finish help and the canonical task-planner instruction
(`.nevo/agents/instructions/task-decomposition.md`) say: summary = one line; scope, acceptance
criteria and out of scope go in task.md, through `tasks create --content-file` or
`specs documents save --task`. Regenerate the provider skills (do not edit them).

Acceptance: brief render tests for the default and explicit context, and for baseline task.md. A
snapshot of the section text.

**R4. Executing agents and acceptance criteria (Q3).**

- **Today:**
  - A Task-subject attempt (implement **and** review) holds `documents.save` / `documents.classify`
    on its own Task, task.md included (`scope.ts:101-109`). The broker passes one `documentId` per
    save and classify (`broker/dispatch.ts:330-362`), and the main document id is a constant.
  - A direct file edit of task.md is refused only by the finish-time attribution
    (`WORKFLOW_ENGINE_FILE_EDITED`, `boundary/attribution.ts:320-385`), which runs only on an
    **agent finish**. An attempt that is stopped, interrupted or has an unknown outcome can leave a
    direct edit in the checkout. From there it can reach a commit through **Take over** and the
    owner's finish, or through the owner's Commit panel. Neither runs the attribution check.
- **Recommended rule (Q3 = a), two parts:**
  1. **Broker refusal.** Every Task-subject agent attempt is refused `documents.save` and
     `documents.classify` of that Task's main document (`AGENT_SCOPE_REFUSED`, reason
     `task-scope-protected`). Pure check in `admitAgentOperation` on
     `(scope.taskId, documentId === TASK_MAIN_DOCUMENT.id)`. The message points to Agent notes
     (`notes.add`) or a new Task document (`documents.create`). The owner's edits are unchanged; the
     breakdown step still writes its drafts' task.md.
  2. **Direct edits are made visible before anything commits them.** With (1) and the finish-time
     attribution, every agent-recorded change to task.md is impossible. A direct edit left by an
     attempt that did not finish is prevented from passing unnoticed: the Engine exposes, for the
     Task's task.md, the fact "changed outside SpecFlow" (bytes dirty and not the Engine's latest
     post-image, the same `isEngineAttributed` fact attribution computes, `attribution.ts:100-106`).
     The Task scope row and the Commit panel flag it ("task.md was changed outside SpecFlow"), and
     **Take over of that Task is refused** while it holds (stable code, naming task.md and the
     remedy: restore it, or the owner saves it through SpecFlow). No recovery code.
- **Assumption, stated:** agents do not call the Runtime's owner HTTP API directly. Under auth
  `none` that is the owner's responsibility (owner's auth-mode rule), not a SpecFlow guarantee.
- **Gate consequence (precise):** an exit gate with `requiredSections` on the `task` document stays
  satisfiable when task.md already has those sections (for example written at breakdown). It is
  unsatisfiable by the agent only when the agent is expected to add them.
- **Acceptance:**
  - scope tests: refusal for implement and review attempts; allowed paths (other documents, notes,
    breakdown draft);
  - broker dispatch test;
  - **"stopped attempt edited task.md directly → Take over"** is refused with the stable code, and
    the Commit panel and Task scope row show the flag (Engine test plus a UI test);
  - the brief rule text.

**R5. Creation paths (Q4).**

- **Today:** `initialTaskDocument({title, summary})` (`specflow-engine/src/tasks/resource/codec.ts:228-245`)
  is recorded as baseline (`contentState: baseline`). The baseline task.md comes from: UI New task
  (never sends `document`); `finish --tasks-file` (no document field); CLI/HTTP create without
  `--content-file` / `document`.
- **Recommended rule (Q4 = a):**
  - (i) the finish of a produces-tasks step is refused `WORKFLOW_TASK_SCOPE_MISSING` while a kept
    owned draft's task.md is still baseline. The refusal names the Tasks and the command that saves
    task.md. It binds agent and owner alike: an owner finishing breakdown by hand with
    `finish --tasks-file` writes each draft's task.md first.
  - (ii) the New task dialog gets an optional "Task scope" markdown field, sent as `document`
    (already in `CreateTaskInputSchema`). This is an addition beyond the mock, gated by Q4.
  - (iii) CLI create is unchanged and its help names `--content-file`.
  - (iv) the Task scope row shows "Initial content only" with Edit (R1).
  - No finish-schema field: a 64 KiB finish body cannot carry many full task.md files.
- **Acceptance:** Engine finish tests (baseline refused, authored passes, revised draft keeps its
  task.md, owner finish refused too). A dialog test (field sent; empty field not sent). CLI help
  snapshot.

## 7. Session activity ordering (S5)

**Feasible. Specified as B4, bounded.**

- "Meaningful activity" is defined by the writes that move `activity_at`, all through `emit` with
  the kinds `conversation`, `turn`, `interaction` and `work`:
  - a Turn starting, settling, failing or being cancelled (including Stop's `cancelling`,
    `worker.ts:1236-1247`);
  - Runtime-restart recovery settling an unsettled Turn (`worker.ts:540-586`): accepted as activity,
    it is the Session's last real state change;
  - conversation entries (owner messages, agent output);
  - interaction requests and answers (questions, permissions);
  - tool work items of a Turn.
  - Not: rename, archive, unarchive (`session` kind), telemetry.
- **In scope:** the bounded sections (Overview 4, Task 10). They read one ordered, limited page,
  sorted before the limit, so the result is exact without a cursor.
- **Unchanged:** the Activity history's "Session started" events keep created order (B4).
- **Deferred:** activity order with paging on the full Sessions page. A keyset over a mutable key
  skips a Session that becomes active while the owner pages (it jumps above the cursor). That needs
  its own semantics decision; the idea asked for it but the accepted design does not require it.
  The page keeps the documented newest-created order. Q5 confirms this narrowing.

## 8. Authoritative docs to update in the implementation PR

Normative docs change with the behaviour, in the same PR. The ideas stay as the decision record.

| Document                                                                                | Change                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product.specflow.ui.specification-overview`                                            | 1040/320 px rule replacing 1408; region order; NOW grammar for both subjects, groups, order and bounds, Next cap; Last completed; phase bar and fallback; stale (threshold unchanged); full Task list and its refresh; header pattern; Requires attention per Q2; Activity history unchanged. |
| `product.specflow.ui.specs-overview`                                                    | The list row leads with the first attention item's action; its order stays identical to Needs you's (Q2).                                                                                                                                                                                     |
| `product.specflow.ui.workflow-execution`                                                | Task page: identity with Task scope row and its flags; shared row grammar; manual start secondary (O1); "Resume task" on a row; Main + Secondary; Task Sessions and Notes; ⋯ items moved; inspector; Take over refusal for a task.md changed outside SpecFlow.                                |
| `product.specflow.ui.interaction-model`                                                 | Task Back to its origin, breadcrumb names the same parent; Stop stays with the attempt; a disabled primary is never filled; inspector as a stacked screen on Narrow.                                                                                                                          |
| `product.specflow.ui.specification-sessions`                                            | Section ordering by last activity (bounded) vs the list's created order; Task Sessions section (fixes the "Task screen's Sessions section lists Engine attempts" drift); New session placement (fixes the overflow-menu drift); Task filter if Q6 = a or d.                                   |
| `product.specflow.ui.specification-tasks`                                               | The Overview reuses the Tasks page rows and groups.                                                                                                                                                                                                                                           |
| `product.specflow.ui.full-session`                                                      | Finished Task Session routes to the Specification and the Task.                                                                                                                                                                                                                               |
| `product.specflow.ui.specification-notes`                                               | Task screen Notes section.                                                                                                                                                                                                                                                                    |
| `reference.api.specification-workspace`                                                 | `tasks.nextWork`, `tasks.recentResults`, `activeWorks[].commands`, `sessions` order, `lastActivityAt`, `sessionStarts` order.                                                                                                                                                                 |
| `reference.api.specification-workflow`                                                  | Task `/workflow/results`, `/workflow/definition` for both subjects, `outline.steps`.                                                                                                                                                                                                          |
| `reference.api.sessions`                                                                | `lastActivityAt`; `order=activity` without a cursor; `SessionListPage.hasMore`.                                                                                                                                                                                                               |
| `reference.cli.specflow-specification-commands`                                         | `WORKFLOW_TASK_SCOPE_MISSING`; create help; `task-scope-protected`; the Take over refusal code.                                                                                                                                                                                               |
| `architecture.runtime.specification-workspace-composition`                              | Next work, recent results and command availability from one reading; the refresh budget.                                                                                                                                                                                                      |
| `architecture.workflow.action-projections`                                              | Outline phases.                                                                                                                                                                                                                                                                               |
| `architecture.workflow.workflow-tasks`                                                  | task.md is the scope; context guarantee; breakdown finish refusal.                                                                                                                                                                                                                            |
| `architecture.runtime.agent-step-execution` and `adr.0026-agent-step-execution` (scope) | Brief `task` section; the protected task.md write; the direct-edit path and its flag.                                                                                                                                                                                                         |
| `architecture.ai.session-association-and-list`                                          | Activity order semantics; the association copy of `activity_at`.                                                                                                                                                                                                                              |
| New ADR (recommended)                                                                   | "task.md is a Task's scope; a Task's own agent attempts cannot change it". It closes part of ADR 0024's open "context resolution for agents". ADR 0024 itself is not rewritten.                                                                                                               |
| Component docs of `Button` / `TextAction`, if they list recipes                         | Hit-area recipe applied. `design-system.implementation.react.component-guidelines` already holds the rule and does not change.                                                                                                                                                                |
| `docs/reference/api/openapi.generated.json`                                             | Regenerated.                                                                                                                                                                                                                                                                                  |
| Ideas (`design.md`, this spec)                                                          | Mark as implemented; drop mock code references once the mock is removed.                                                                                                                                                                                                                      |

The disposable mock (`packages/specflow-ui/src/mocks/overview-work-orchestration/`) is removed in
the same PR once production stories reproduce its scenarios and the owner approved the screens.

## 9. Review units within one PR

The owner prefers one PR per feature. These are review and task-planning units, in dependency
order. They are not separate PRs.

1. **U1 Backend reads:** B1, B2, B3, B4 and the §4.6 guard, with contracts, routes, demo parity and
   reference docs. No UI dependency.
2. **U2 Task scope:** B5 and §6 (Engine, brief, broker, Take over and Commit panel facts, dialog
   field, instructions, ADR). This is the only **genuinely independent** unit (own surfaces, useful
   alone, no Overview dependency). It may ship as its own PR if the owner wants it earlier.
   Default: in this PR.
3. **U3 NOW grammar:** F1, F4, F5, F6, F8, phase bar, row order and bounds, primary rule, Last
   completed, Specification-step rows. Depends on U1.
4. **U4 Composition:** layout, sections and headers (moved to `shared/`), Task screen, inspector
   (F3), F7, hit-area recipe, navigation. Depends on U1 (Sessions order, definition read) and U3.
5. **U5 Docs, stories and screenshots:** product docs, production stories (§5.8) replacing the mock,
   before/after screenshots in the PR body, mock removal.

## 10. Verification

Follow `engineering.shared.testing` (Linux-first) and the test budget: mocked services, small
fixtures, no new e2e.

- **Engine and Runtime:** unit tests as named in B1–B5 and §6. Real-Git files only where the change
  touches checkout behaviour (R4 broker dispatch, Take over refusal, R5 finish), on Linux
  (`tools/dev/linux-test.sh`) or CI.
- **Contracts:** contract tests for every new schema field. Regenerate OpenAPI.
- **Refresh budget:** the one-reading guard for the workspace (§4.6).
- **UI:**
  - component tests for the row order, the In progress bound, the primary rule (including passing
    on from an unavailable candidate), group rendering (no empty group), stale only after two
    failures, the pending row, the Task scope row and its flags, and the Back origin;
  - production Storybook stories per §5.8;
  - the 1039/1040/1041 sweep with panels open, and 320/375/768/1500/1920;
  - EN/PL, light/dark;
  - hit areas of neighbouring compact controls at 375 with touch emulation (no overlap).
- **Owner-facing:** before/after screenshots in the PR body. An independent UX review compares the
  production screens side by side with the accepted mock shots ([screenshots/](screenshots/)) and
  covers the whole screen in error, empty and 375 states.
- **After merge:** watch the main CI run (Runtime suite deferred on PR CI).

## 11. Open owner questions

Each question is self-contained. The work it gates is named. Everything else proceeds.

**Q1. What is "plan order" for fresh Next suggestions?** "Plan order" is your wording (idea §3), and
no plan order is stored. The Tasks page orders a group by importance, then by id, and dogfood ids are
slugs, so the id part is alphabetical, not the breakdown's order. Both Task workflow transitions to
the next step are `continuation: auto`, so continuations mostly reach Next only when the automatic
start was refused: the order matters mainly for fresh starts. Gates: B2 ordering only.

- (a) The Ready group's order on the Tasks page (`byImportance`, then id), reusing that comparator so
  the two are identical by construction. No new data. Breakdowns that want an order name ids
  accordingly.
- (b) Dependency depth (longest path from Tasks with no dependencies), then id. Derived, no new data,
  closer to "the plan", but differs from the Tasks page.
- (c) Persist the breakdown's order (a new ordinal in the Task manifest, written by finish/create).
  New Engine data and an edit path.
- **Recommendation: (a)** now. It matches the list you already read, and only startable Tasks are
  suggested, so dependencies are respected. Revisit (c) if dogfooding shows wrong suggestions.

**Q2. What happens to Requires attention items that are not one of NOW's row states?** The design's
regions have no Requires attention section, and NOW's Needs you covers question, interrupted, unknown
outcome, awaiting confirmation and on hold. The Engine and the workspace also raise: task-broken,
definition-changed, start blockers that need a person, tasks-stuck, task-escalated,
wait-ready-to-settle / wait-transition-missing, archetype / provider launch blockers, an ad hoc
Session waiting for input, and Git attention. Gates: Overview composition (U4) and the attention part
of U3.

- (a) Every attention item becomes a Needs you row with its existing action mapping
  (`attentionEntries.ts`), after the `activeWorks` rows (§5.4 order). Items with no UI flow show
  their reason with no button. The Requires attention section is removed from the Overview.
  Provider/model "not chosen" stays non-blocking for manual work. The Specifications list row keeps
  leading with the first attention item's action, so its order stays the same as Needs you's. Every
  item kind, with its permission and read-failure variants, gets a story.
- (b) Keep a compact Requires attention section under NOW for the items that are not Task work.
- **Recommendation: (a).** One place for decisions, matching "integrate actionable decisions into
  NOW", and no item is lost.

**Q3. May the agents executing a Task change its task.md?** Today they can: implement **and review**
attempts may save the Task's documents. An agent can also edit the file directly; that is refused at
its finish, but an attempt that stops without finishing leaves the edit, which Take over or the
Commit panel could then commit. Gates: R4 and the brief rule text.

- (a) No. The Engine refuses a Task's own agent attempts (implement and review) writing its task.md.
  A direct edit left behind is flagged "changed outside SpecFlow" on the Task scope row and the
  Commit panel, and Take over of that Task is refused until it is restored or saved through
  SpecFlow. Execution notes go to Agent notes or another Task document. Consequence: a project
  workflow whose agent Task step is expected to add sections to task.md for a gate could only be
  satisfied by you. The repository's own workflows have no such gate.
- (b) Yes, except the scope sections: the Engine refuses a save that changes "Scope", "Acceptance
  criteria" or "Out of scope". Fragile (free-text, localized headings).
- ~~(c) Allow it but flag the change.~~ Not offered: it detects but does not prevent, so it does not
  meet your constraint "must not be able to change its own acceptance criteria".
- **Recommendation: (a).** The only option that meets the constraint by enforcement.

**Q4. How do Tasks created with only a title and summary get real scope?** Gates: R5.

- (a) A produces-tasks finish is refused while a kept draft's task.md is still initial content. This
  binds agents and you alike: when you do breakdown by hand with `finish --tasks-file`, you write
  each draft's task.md first. The New task dialog gets an optional Task scope field (an addition
  beyond the mock). The CLI is unchanged (`--content-file`). The Task scope row shows "Initial
  content only" with Edit.
- (b) Any Task's first start is refused while its task.md is initial content (all paths, uniform).
  This also blocks quick manual Tasks whose summary is enough, even though the baseline contains the
  summary.
- (c) Visible "Initial content only" plus instructions, no refusal.
- **Recommendation: (a).** It enforces where Tasks are produced in bulk and leaves quick manual
  Tasks to you.

**Q5. How far does activity ordering of Sessions go in this PR?** The idea asked for stable paging
under changing activity; the accepted design only needs the newest Sessions by activity in the two
sections. Gates: B4 scope.

- (a) The Overview (4) and Task (10) sections by meaningful activity (new `activity_at`). The full
  Sessions page keeps newest-created order and paging. The Activity history's "Session started"
  events keep created order.
- (b) Also the full Sessions page by activity, with a defined behaviour for Sessions that become
  active while paging. The Activity history's events still keep created order (separate scan).
- (c) Defer. Keep today's recommendation order (attention, active, then `updatedAt`, which renames
  and archives also move). The Activity history is unchanged.
- **Recommendation: (a).** It delivers the accepted "newest by activity" exactly, with bounded
  reads.

**Q6. Where does "All sessions" on the Task screen lead?** The mock left it as a no-op. The list API
already filters by Task, but the Sessions page has no Task filter. Gates: a small part of U4.

- (a) Always shown; opens the Sessions page filtered to the Task (a removable "Task: ‹title›"
  filter; the existing API filter). New Sessions-page UI.
- (b) Always shown; opens the Specification's Sessions page, unfiltered.
- (c) No "All" link.
- (d) Shown only when the Task section has `hasMore` (more than 10 Sessions), and then it opens (a).
- **Recommendation: (d).** With 10 rows by activity a Task seldom overflows, so the new filter is
  rarely seen and never a dead end. Choose (c) if you want no new Sessions-page UI.

## 12. Risks

- **R1. Workspace read cost.** Next work, recent results and command availability add Runtime work
  to every 10 s Overview refresh, without adding a snapshot read (§4.6). Mitigation: shared facts
  once per request, at most 3 next items, availability only for open attempts, the one-reading
  guard (#333).
- **R2. Full Task list on the Overview.** It is not polled; it refetches on focus and when the
  workspace `tasks.groups` (task id → group, status, attention mark) change, so a group change
  triggers a refetch in the same refresh that updates NOW (§4.6). If the workspace `groups` rows
  prove identical to the full list rows, render from them instead.
- **R3. Context guarantee changes existing digests.** nevo-1 Tasks with explicit lists gain task.md.
  Their next Turn gets the context-changed brief. Intended.
- **R4. Protected task.md vs gates.** Only a gate the agent is expected to satisfy by adding task.md
  sections becomes unsatisfiable by the agent (Q3 = a). Documented limitation.
- **R5. Phase-bar "done" on branching workflows** (SD6) can show a skipped preparation step green.
  The repository's Specification workflow is linear up to the wait step.
- **R6. Hit areas.** Applying the hit-area recipe to `Button size="sm"` and `TextAction` can make the
  touch hit areas of neighbouring compact controls overlap. Visual sizes do not change. Check at 375
  with touch emulation.
- **R7. Scope size of one PR.** U1–U5 is large. The review units and the U2 option keep reviews
  bounded. Do not add further polish rounds on nits (closing-stage rule).
- **R8. Removing Requires attention** (Q2 = a) must not lose permission and read-failure
  distinctions. Every current item kind needs a story and a test (§5.8).
- **R9. Direct task.md edits** are flagged and block Take over, but the owner can still commit them
  from the Commit panel after seeing the flag. That is the owner's informed decision.

## 13. Handoff

- **Decided:** §2, §4 (B1–B4 fully; B5 shape; refresh budget), §5, §6 R1–R3, §7 bounded scope, §8,
  §9.
- **Open:** Q1 (ordering in B2), Q2 (attention in U3/U4), Q3 (R4), Q4 (R5), Q5 (B4 extent), Q6 (Task
  "All sessions"). Owner: the repository owner. Unblock: one answer each.
- **Continue without answers:**
  - B1, B3 and B4 with Q5 = a as the assumed default;
  - B2 except its ordering function;
  - R1–R3;
  - the layout, header pattern, Task screen, inspector and navigation;
  - the NOW grammar for the states the design maps, for both subjects.
- **Next profile:** `nevo-agents:task-planner`, with this document, [design.md](design.md),
  [review.md](review.md), [spec-review.md](spec-review.md) and the idea's owner decisions as
  entrypoints. UI tasks: `nevo-agents:implementer-ui`. Engine/Runtime tasks:
  `nevo-agents:implementer`. Independent review per unit: `nevo-agents:reviewer`.

## Changes after review

Review: [spec-review.md](spec-review.md) (changes-required).

- **M1:** Specification-wide results moved into the workspace `tasks` section (no extra read, old
  R2 removed). The route stays for the Task screen only. Added §4.6 refresh budget (every read,
  cadence, snapshots per refresh) and its guard test.
- **M2:** `activity_at` is copied into `session_associations` with its own index. `sessionStarts`
  keeps created order via a separate scan. `SessionListPage.hasMore` is named. The 500-row scan
  budget is stated.
- **M3:** Specification-step rows come from the Specification projection with the shared row
  function. §5.4 has a Spec column and a commit-pending row. §5.8 requires stories per state.
- **M4:** R4 restated with the direct-edit, Take over and Commit panel path. Added the "changed
  outside SpecFlow" flag, a Take over refusal and the acceptance test. The HTTP assumption is
  stated.
- **M5:** the touch item is now the existing hit-area recipe, with visual sizes unchanged.
  `TextAction`'s location is corrected and R6 rewritten.
- **M6:** deterministic Needs you / In progress order. In progress keeps the 4 + "Show N more"
  bound. Rule 5 is "with an available command", and passing on is stated. Stale uses the current
  two-failures threshold.
- **Minors:**
  - m1: Q1 (a) wording.
  - m2: SD1 wording and the accepted duplication.
  - m3: SD5 placement of shared causes.
  - m4: `tone` dropped from B1.
  - m5: one definition shape (B3b).
  - m6: `FeedbackView` as the destination, and no cross-subject `hasMore` link.
  - m7: §7 lists the writes.
  - m8: gate consequence made precise.
  - m9: `specs-overview` added, paths corrected.
  - m10: shared header moved to `shared/`.
  - m11: next transition and known cause added in §5.4.
- **SD4** moved to §2 as part of O5.
- **Q1–Q6** reframed per the review:
  - Q1: comparator reuse and the `continuation: auto` note.
  - Q2: Specifications-list order and a story per kind.
  - Q3: (c) struck, covers review attempts, names the direct-edit path.
  - Q4: binds the owner's `finish --tasks-file`.
  - Q5: Activity history consequence in every option.
  - Q6: option (d) added and recommended.
