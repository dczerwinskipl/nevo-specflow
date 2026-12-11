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
  - changing the workspace read, the workflow outline or Session activity order for the Overview
summary: >
  Bounded, decision-complete implementation specification of the accepted Overview redesign (design
  v4): verified contract gaps G1–G9 with the backend read contracts they need, a refresh budget,
  observable UI acceptance per region and state for both subjects, the attention classification,
  Session activity ordering as an independent unit, the authoritative docs to update and the review
  units. Reduced on 2026-12-11 to the Overview UX: read contracts and existing commands only; no
  change to workflow, permission, task.md or task creation rules.
related:
  - ideas.specflow-ui.overview-work-orchestration
  - ideas.specflow-ui.overview-work-orchestration.design
  - ideas.specflow-ui.overview-work-orchestration.review
  - ideas.specflow-ui.overview-work-orchestration.task-scope
  - ideas.specflow-ui.overview-work-orchestration.spec-review
  - ideas.specflow-ui.overview-work-orchestration.task-scope-proposal
  - product.specflow.ui.specification-overview
  - product.specflow.ui.workflow-execution
  - product.specflow.ui.interaction-model
---

# Overview redesign: implementation specification

> **Status: implemented in PR #357** (2026-12-11), including the visual round that answered the
> [owner's visual review](owner-visual-review.md) (the Workflow panel stepper and the Task screen's
> Now were reworked there). The shipped behaviour is
> described by the product docs ([Specification Overview](../../../product/specflow/ui/specification-overview.md),
> [Manual workflow execution](../../../product/specflow/ui/workflow-execution.md),
> [Interaction model](../../../product/specflow/ui/interaction-model.md),
> [Specification Sessions](../../../product/specflow/ui/specification-sessions.md)); this document stays as the decision
> record. The disposable Storybook mocks are removed; their rendered screens stay as the record
> ([current screens](screenshots/current/README.md),
> [visual round](screenshots/visual-round/README.md)); the shipped screens, before and after, are
> in [final screens](screenshots/final/README.md). The task-scope topics
> are not part of this work: issues #359 (agent brief and task.md), #360 (scope edit permission) and
> #361 (scope readiness).
>
> Accepted deviations from this document, from the implementation reviews:
>
> - The workflow title in the Specification's Details links to the Workflow inspector.
> - The "result was not saved" notice of a finished Session keeps **Open the Task** as its button
>   (Retry commit is on the Task's Now) and **Open the Specification** as a link.
> - The Activity history is unchanged (the page header's history action; Secondary or a stacked
>   screen).
> - The Overview's Sessions are the newest four by last activity, without a "recommended first"
>   Session.
> - In Polish at 375 px, the Now row commands ("Odpowiedz na pytanie", "Zatrzymaj agenta") may wrap
>   onto two lines.
> - Known and not caused by this work: the `DialogTrigger must be used within Dialog` console error
>   in `routes.test`.

Profile: `nevo-agents:spec-writer`. Verified on branch `docs/overview-work-orchestration-idea` at
`c80e734dc` (main `6f16c4449`; main has since gained only #358, a notes detail fix). Revised after
the independent review ([spec-review.md](spec-review.md)) and the owner's answers to Q1–Q6
(2026-12-11, §11; both have a change section at the end). This is an idea
document: it does not change current product rules. The normative docs change in the implementation
PR (§8).

The design is accepted ([design.md](design.md), owner decisions O1–O6 in
[the idea](../overview-work-orchestration.md#owner-decisions-on-the-storybook-mock-2026-12-10)).
This document does not redesign it. Where the design is silent and evidence decides, this spec
decides and says so. The owner's decisions are in §11.

**Readiness: ready for decomposition.** Everything in this document is decided.

**Architectural boundary (owner, binding, 2026-12-11).** This spec may change **read contracts and
data projections** and may **expose existing commands in new places** (for example starting a Task
from NOW). It does **not** change workflow execution rules, agent permissions, task.md editing rules,
scope-completeness validation, breakdown finish conditions or task creation rules. The task-scope
topics that would need such changes are moved to separate issues (see "Scope reduction
2026-12-11").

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
- The two read additions the grammar strictly needs (§4): recent results across the Specification
  and its Tasks, and the outline's step kinds; everything else composes existing reads, within a
  stated refresh budget.
- The Requires attention section's items reclassified into Needs you rows or the place they belong
  (§5.4a, Q2).
- The Task-filtered Sessions page behind the Task's "All sessions" (Q6, existing list filter).
- Direct access to task.md: the Task scope row expands the existing task.md and edits it through the
  existing document editing (§6).
- Session activity order on the Overview, the Task screen and the full Sessions page (B4, Q5), as an
  **independent unit** off the critical path.
- Navigation: Task Back to its origin, routes from a finished Task Session to the Specification and
  the Task.
- The authoritative docs (§8).

Out of scope (idea §8, unchanged): Git diff/Push/Revert/Discard per attempt; the document review
workspace; provider recommendation by quota; cross-Task or cross-Specification Session reuse;
parallel writes; automation; batching; an unread inbox; a multi-Specification dashboard; extra
launch instructions. Also out (moved to issues, see "Scope reduction 2026-12-11"): the agent
brief and context treatment of task.md, a task scope edit permission for executing agents, and task
scope readiness before breakdown completes. Also out: missing actions G2a–G2d (answering a question from the Overview,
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
| Q1 = A: Tasks page order, continuations first                  | owner, 2026-12-11 (§11)                                   |
| Q2 = A: no Requires attention section; classified items        | owner, 2026-12-11 (§11, §5.4a)                            |
| Q3, Q4: moved to issues, out of this spec                      | owner, 2026-12-11 (scope reduction)                       |
| Q5 = B: activity order on sections and the full Sessions page  | owner, 2026-12-11 (§11, B4)                               |
| Q6 = A + D: "All sessions" only on overflow, Task-filtered     | owner, 2026-12-11 (§11)                                   |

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
- **SD5. Agent availability on a Task's Next row (Specification Overview).** No per-row
  availability read is added. The row offers Run with agent, which opens the existing
  `AgentStartDialog`; the dialog reads that Task's projection and the existing
  `GET .../agent-execution/check` when it opens and explains any refusal (agent limit, provider not
  ready, Sessions disabled, a step no agent may do) before submit, as it does on the Task page today.
  Two shared causes are known on the Overview without a new read and show once in NOW, never per row:
  the checkout blocker (`git.waits.runWithAgent`) and an unknown outcome (`activeWorks`
  `outcome-unknown`): then every Next row's Run with agent is disabled with "Waits until ‹subject›'s
  outcome is known" and there is no primary. Missing provider or model is not a cause: the dialog
  resolves it.
- **SD6. Phase-bar segment state is declared position** relative to the current step, the same
  semantics as today's "Step N of M" outline (definition position, not progress). On a branching
  workflow a skipped step can show as done (§12, R5).

## 3. Capability map (verified)

Status: **exists**, **partial** or **missing**, at `c80e734dc`. Paths are repo-relative.

### 3.1 Contract gaps G1–G9

| Gap                                    | Status                                | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Consequence                                                                                                                                                                                                                                           |
| -------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1 Last completed across spec + Tasks  | **partial**                           | Per-subject `GET .../workflow/history` (`specflow-engine/src/workflow/agent/history/workflow.ts`, max 200). The workspace `tasks` contribution already holds one Engine reading with every run (`readExecution` `tasks: 'all'`, `operations/execution-read.ts:153-187`; `features/tasks/workspace/engine-contribution.ts:131-201`). The attempt record has step, actor (agent `details.sessionId` / person `actorId`), outcome, `endedAt`, confirmation (`packages/workflow/src/execution/run.ts:42-125`). | Missing only as a composed list. Composed from the reading the workspace already holds, no extra read: B1. The Task screen uses its existing `/workflow/history`.                                                                                     |
| G2 Work rows with commands             | **partial**                           | `activeWorks` (state, needsOwner, actor, activityAt, sessionId) from the same reading (`tasks/workspace/active-works.ts`). The reading has every Task's `ActionProjection`. Runtime agent facts are judged per subject (`agent-execution/step-execution/operation.ts:502-565`, `availability.ts:132`). No `nextWork` list. No per-row command availability.                                                                                                                                                | Next is composed in the UI from the Tasks list read the Overview already makes (row `facts`: `position`, `startable`, `definitionChanged`, in Tasks page order) and B1. Row commands follow `activeWorks` states. No backend change (§4 "Not added"). |
| G2a–d                                  | **missing, out of scope**             | No Overview answer, no provider-neutral resume (#218), no unknown-outcome decision, no bulk Stop.                                                                                                                                                                                                                                                                                                                                                                                                          | Navigation only, as today (§1).                                                                                                                                                                                                                       |
| G3 Workflow definition with step kinds | **partial**                           | Spec projection `outline` = stepCount/current/next/tasksStep only (`specflow-contracts/src/workflow/projection.ts:1293-1314`). `WorkflowStep.kind` exists for the next step only. The Task read carries its definition's steps and transitions without `kind` (`specflow-contracts/src/tasks/task-read.ts:231-237`). No Specification definition read. A wait step has exactly one `tasks-finished` transition (`definitions/workflow-rules.ts:64-92`).                                                    | Phases need outline steps with kind (B3). The Specification inspector lists `outline.steps`; the Task inspector keeps the Task read's definition section. Visited path: existing `/workflow/history`.                                                 |
| G4 Checkout blocker for agent starts   | **exists**                            | `GET /api/specs/:specId/git` → `waits.runWithAgent` and `files[]` with kind (`specflow-contracts/src/documents/checkout-git.ts:66-92`), used by `RepositoryBlock` `blockerLine`.                                                                                                                                                                                                                                                                                                                           | Frontend only: the NOW blocker shows when `waits.runWithAgent` is true. "Commit changes…" opens the real Commit panel.                                                                                                                                |
| G5 Ad hoc Session → Task association   | **partial; not needed**               | Creation-time association exists: `POST /api/specs/:specId/sessions` accepts `taskIds` (`specflow-contracts/src/sessions/associations.ts:32-34`). Attaching an existing Session later: missing.                                                                                                                                                                                                                                                                                                            | New Session from the Task screen passes `taskIds: [taskId]`. Attaching later stays out of scope.                                                                                                                                                      |
| G6 Meaningful activity order           | **missing** (incidental field exists) | `updated_at` moves on every non-telemetry change (`sessions/persistence/worker.ts:201-208`), including rename/archive/unarchive (`session-management.ts:104-113`). The list orders by `a.created_seq` under a `specId` filter, served by `session_associations_spec(spec, created_seq)` (`catalogue.ts:121-150`, `schema.ts:76`). The workspace scan also produces the Activity history's "Session started" events from the same 100 rows (`session-associations/workspace/contribution.ts:271-360`).      | B4 (sections and the full Sessions page; §7). The Activity history keeps created order.                                                                                                                                                               |
| G7 Task scope authority                | **missing** (direction decided)       | Brief inlines summary, never names task.md (`agent-execution/brief/render.ts:999-1008`). An explicit context is used as is (`task-policy.ts:45-52`). A Task-subject attempt holds `documents.save` / `documents.classify` on its own Task (`agent/scope/scope.ts:101-109`). A direct file edit is refused only by the finish-time attribution (`agent/boundary/attribution.ts:320-385`, called from `agent/boundary/index.ts:206,241`).                                                                    | Out of scope (moved to issues). This spec only shows task.md (§6).                                                                                                                                                                                    |
| G8 Launch progress stages              | **exists (client)**                   | `tasks/execution/agent/agentStartProgress.ts` (checking → recording → opening-session → starting-agent), `startedSessionIntent`.                                                                                                                                                                                                                                                                                                                                                                           | Frontend only (F5): the row follows the in-flight start, not the dialog.                                                                                                                                                                              |
| G9 Checkout hold per row               | **partial**                           | `checkoutHold` on one subject's projection. `activeWorks` `outcome-unknown`. Runtime `busy` facts with `holder-outcome-unknown` (`availability.ts:15-75`).                                                                                                                                                                                                                                                                                                                                                 | Not added: an unknown outcome holds the whole checkout for agent starts, so NOW disables every agent start while any `activeWorks` row is `outcome-unknown`; the operation re-judges.                                                                 |

### 3.2 Frontend items F1–F8 and implementation notes

| Item                                                     | Status                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 NOW grouping, O6 order and cap, primary rule          | Missing in production. Composed from existing reads and B1 (§4 "Not added"); the grouping, Next order and cap, merge order (§5.4) and primary rule are one presentation function.                                                                                                              |
| F2 Task Sessions via `GET /api/sessions?specId=&taskId=` | Endpoint exists (`sessions/http/list.ts:36-70`), unused by any Task screen. With activity order: B4. The Sessions page has no Task filter yet (Q6).                                                                                                                                            |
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
| Plan order                                               | **No plan order is stored.** The Tasks page orders a group by importance, then id (`presentation/importance.ts:44-52`, `board.ts:85-97`). Dogfood ids are slugs, so the id tie-break is alphabetical. Q1 = A reuses that comparator.                                                           |

## 4. Backend contract changes

Only read contracts and projections change (boundary above). Each change states whether it is
**strictly necessary** to render the accepted mock and why. B2 and B5 of the earlier revision are
removed (see "Not added" at the end of this section); the numbering of B1, B3 and B4 is kept so that
earlier review notes still match.

| Change                          | Strictly necessary for the mock? | Why                                                                                                                                                                                             |
| ------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 `recentResults` in workspace | **Yes**                          | Last completed spans the Specification and all its Tasks. No existing read gives that without one history read per Task; the workspace already holds every run in one reading.                  |
| B3 `outline.steps` with `kind`  | **Yes**                          | The phase bar (O4 = D) needs every step's kind and position, and the Specification inspector lists the steps. No Specification read carries them (`outline` has only `stepCount`/current/next). |
| B4 Session `activity_at` order  | **No** (owner decision Q5)       | The mock renders with today's order. Kept as an independent unit (U5) because the owner decided it; nothing else waits for it.                                                                  |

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
  Each item also carries the **target step title** of its transition (history already computes it),
  so a continuation row in Next can name its step (for example "Ready for review"); fresh Tasks have
  no step yet and their Next row reads "Ready to start".
- **Task screen: no new route.** The Task's Last completed comes from the existing
  `GET .../tasks/:taskId/workflow/history`, with the same record rule below applied by one UI
  presentation function. Shared test fixtures keep the two applications of the rule identical.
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
- **Authorization:** Session references follow `authorizeSessionReferences`
  (`specs/workspace/authorize-projection.ts`), extended to `recentResults`. An unreadable Session is
  omitted from the item; the item stays, without a Session link.
- **Acceptance:**
  - Engine unit tests over a memory store: Specification and Tasks interleaved; manual completion
    (person actor, no session); confirmed and rejected results ordered by decision time; pending
    excluded; equal timestamps resolved deterministically; limit and `hasMore`; definition changed.
  - Runtime tests: the workspace field is filled from the existing reading (no additional store
    read, §4.6 guard); Session redaction.
  - UI test: the Task screen's rule over a history response matches the Engine fixtures.

### B3. Workflow outline step kinds (G3)

- **Engine** (`operations/outline.ts`; Specification projection `outline`). `WorkflowOutline` gains
  `steps`: every declared step in declared order, with id, title, `kind` (`work` | `wait`) and
  `position`. That is all: no `phase` field and no new route.
- **UI derivation (presentation):** when exactly one step has `kind: wait`, steps before it are
  Preparation, the wait step is Execution, steps after it are Finish. Otherwise the O4 fallback.
  Never derived from names.
- **Inspector:** the Specification inspector lists `outline.steps`; the current step's purpose, its
  available transitions and Return come from the existing projection (`position`, `actions`), and the
  path so far from the existing `/workflow/history`. The Task inspector uses the Task read's existing
  definition section. No `/workflow/definition` route.
- The Task projection keeps no outline (intentional today).
- **Acceptance:** Engine tests (one wait step, none, two), a contract test.

### B4. Session activity order (G6, Q5 = B; §7)

Its own unit (U5). The Overview and the Task screen ship with today's order if U5 lands later;
nothing else depends on it.

- **Owner:** Sessions store and catalogue (`features/sessions/persistence`), the workspace Session
  contribution, the list route, the Sessions page.
- **Store:**
  - New column `activity_at` on `sessions`, **copied into `session_associations`** in the same
    transaction. Indexes mirror the existing `created_seq` ones, one per scan the list serves:
    `sessions(activity_at, created_seq)` for the unfiltered and standalone lists, and
    `session_associations(spec, activity_at, created_seq)` for the Specification and Task filters.
  - Moves on the writes listed in §7 (not on rename, archive, unarchive or telemetry). It never
    decreases: a write stores `max(previous, now)`, so a clock step back cannot move a Session down.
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
- **List `GET /api/sessions`:**
  - New query `order=activity` (default `created`, so the CLI and other callers keep today's order).
    Every filter (`specId`, `taskId`, `standalone`, `archived`) works with both orders.
  - **Keyset paging under a moving key.** The cursor encodes the order, the filter and the last
    scanned row's `(activity_at, created_seq)`; the next page reads strictly below it. A cursor of
    one order or filter used with another is refused `SESSION_INPUT_INVALID` (400).
  - **Defined behaviour while paging:** activity never decreases, so a Session already shown can
    only move up: no page repeats it. A Session that becomes active while the owner pages moves
    above the first page and is not on later pages; it appears at the top when the list refreshes
    from its first page (focus, after a create, the page's existing refetch). No dedupe code and no
    "new activity" notice are needed.
  - **Authorization** runs after the scan within the existing budget of 500 rows
    (`http/list.ts:182-196`), as today; `nextCursor` comes from the last scanned row, as today.
  - **Archiving:** `archived=exclude|include|only` as today. Archive and unarchive do not move
    `activity_at`, so an unarchived Session returns to its activity position.
- **Consumers:** the Overview section (workspace), the Task screen
  (`?specId&taskId&order=activity&limit=10`, its `nextCursor` decides "All sessions", Q6) and the
  Sessions page (`order=activity`, paging as today, plus the Task filter of Q6).
- **Unchanged:** the Activity history's chronology (`sessionStarts` and every other history event).
- **Acceptance:**
  - Store tests: rename/archive/unarchive do not move `activity_at`; a Turn does; it never
    decreases; the association copy matches.
  - Catalogue tests: order and tie-break per filter; `sessionStarts` stays created order with more
    than 100 Sessions.
  - Route tests: paging by activity across two pages; a Session that becomes active between pages is
    not repeated and is first on a fresh first page; a cursor of the other order is refused; Task and
    archived filters; authorization within the budget.

### Not added (composed from existing reads instead)

- **Next work (former B2 `nextWork`).** Composed in the UI from the Tasks list read the Overview
  already makes for its Tasks section (`GET /api/specs/:specId/tasks`): eligible rows have
  `facts.startable` and not `facts.definitionChanged`; `facts.position.state: ready` is a
  continuation, `not-started` is fresh; continuations first, then fresh, each in the list's order,
  which is the Tasks page's order (Q1 = A by construction). At most 3; the count is the number of
  eligible rows. "Changes requested · since …" comes from that Task's newest B1 item when it is a
  `fail` result or a rejection. Run with agent opens the existing dialog (SD5).
- **Row command availability (former `activeWorks[].commands`).** Commands follow the existing
  `activeWorks` state (design §5): `working` → Stop; `owner-working` → Finish ‹step›…;
  `interrupted` → Resume agent and Take over…; `outcome-unknown` → Check outcome; plus the
  unknown-outcome rule of SD5. The operations and dialogs re-judge and show their existing typed
  refusal if the state moved on.
- **Task results route, definition route (former B1 Task route, B3b).** Existing history and Task
  read are enough (B1, B3).
- **Task scope for agents (former B5).** Out of scope (moved to an issue).

### 4.6 Refresh budget

Every read the two screens make, and when. "Snapshot" = an Engine `store.read` of the Specification.

| Screen   | Read                                                               | When                                                                                                                           | Snapshots   |
| -------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Overview | workspace (`tasks` incl. `recentResults`, ...)                     | 10 s while visible (unchanged), focus, after a write                                                                           | 1           |
| Overview | Specification workflow actions (projection, `outline`)             | 10 s while visible (unchanged), focus, after a write                                                                           | 1           |
| Overview | Tasks list `GET /api/specs/:specId/tasks` (Tasks, Next)            | **not polled**: on mount, on focus, and whenever the workspace `tasks.groups` change (task id → group, status, attention mark) | 1 when read |
| Overview | git state                                                          | 20 s (unchanged), focus                                                                                                        | 0           |
| Task     | Task read, Task workflow actions                                   | as today                                                                                                                       | as today    |
| Task     | Task history `.../workflow/history` (existing route)               | on mount, focus, and when the Task projection's position or hand-off changes                                                   | 1 when read |
| Task     | Task Sessions `?specId&taskId&limit=10` (`order=activity` with U5) | on mount, focus, after creating a Session; not polled                                                                          | 0           |

Per 10 s Overview refresh: **2 snapshot reads, unchanged from today**. A Runtime test guards the
workspace at one Engine reading regardless of Task count. The inspector adds no read (B3).

**Consistency.** NOW's Next rows and the Tasks section come from the same Tasks list read, so they
never disagree. A Task becoming startable, starting or finishing changes its group or status line in
the polled workspace `tasks.groups`, which triggers the Tasks list refetch in the same refresh. The refetch is also triggered when the workspace `activeWorks` (task id → state) change, because a Task whose attempt ends and whose next step is ready keeps its group and status line while it leaves In progress and becomes a Next continuation. A
command started from a row is always re-judged by its operation, so a briefly stale row can only
lead to the existing typed refusal, never to a wrong write. The workspace `groups` carry no row
`facts`, so they cannot replace the Tasks list read.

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
- The Requires attention section is removed from the Overview (Q2 = A). Its items go where §5.4a
  says.

### 5.2 Identity

- **Specification:** unchanged (`SpecificationSummarySection`).
- **Task:**
  - title; "Task · type" with the copyable key; the summary (SD2);
  - a **Task scope** row: document icon, link-style label, edit pencil, disclosure chevron (down;
    up while open, `aria-expanded`). It expands in place to task.md rendered as markdown with a
    small "task.md" caption.
  - Baseline task.md (the existing `contentState: baseline`) shows "Initial content only" with the
    edit action. Nothing else: no new action, permission or validation.
  - The row depends on no Engine change: it reads task.md and its content state as the Task read
    already returns them.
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
  - Shown when `outline.current` is present and `outline.steps` has exactly one `wait` step (B3).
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
    and the Next rows composed from the Tasks list (§4 "Not added"). The title opens Task Overview.
    "All ready tasks ›" on the Next label line links the Tasks page filtered to Ready when more than
    3 rows are eligible. The Next count is the number of eligible rows.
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
| Draft / not started / ready            | Task projection `position` / `next`; Tasks list `facts` (Next rows)      | Spec projection `position` `not-started` / `ready`, `next`            | Next. Run with agent primary when `agent` is available, Start myself secondary (Task screen, Spec step). Draft Task: lifecycle Approve as today.                                                                                        |
| Missing default, manual available      | `agent.kind: available` with `providerRequired` / `modelRequired`        | same on the Spec projection                                           | Run with agent enabled. The `AgentStartDialog` asks for the choice. No warning on the Overview.                                                                                                                                         |
| Creating session / starting            | client start operation (G8)                                              | same                                                                  | The row shows "Creating session…" and a disabled "Starting…" from start until the operation settles and the next read shows the attempt. Closing the dialog keeps it. No second launch.                                                 |
| Agent working / stopping               | `activeWorks` `working` / `stopping`; Task `agentAttempt`                | `agentAttempt` turn state                                             | In progress, with executor line and "since". Open session and Stop agent (direct, no confirmation, as today). Stopping: Open session only.                                                                                              |
| Owner working                          | `activeWorks` `owner-working`; Task `actions.finish`                     | `position` active with a person; `actions.finish`                     | In progress, "You're working on it". Finish ‹step›… (`FinishStepDialog`). Not Needs you.                                                                                                                                                |
| Waiting for answer                     | `activeWorks` `waiting-for-owner`                                        | `agentAttempt` owner wait                                             | Needs you. The question. Answer the question (Nav → Session), Stop agent.                                                                                                                                                               |
| Confirmation required                  | `activeWorks` `awaiting-confirmation`; Task `actions.confirm` / `reject` | `actions.confirm` / `reject`; `agentAttempt` proposal                 | Needs you. The proposed result and its next transition (step or end, from the existing `agentAttempt` proposal facts). Task screen and Spec step: Confirm, Reject…. Spec Task row: Review result (Nav → Task).                          |
| Changes requested                      | Tasks list `facts.position` ready + newest B1 item `fail` / rejected     | Spec `position` ready after a `fail` hand-off or return               | Next, ahead of fresh starts. "Changes requested" with View feedback. Run with agent.                                                                                                                                                    |
| Interrupted / failed                   | `activeWorks` `interrupted`; Task `agentAttempt` (Task screen)           | `agentAttempt` interrupted; `continue` option; take-over availability | Needs you. Its known cause (the existing `agentAttempt` facts: turn ended without a result, Session missing, quota, refusal) and Resume agent (Continue), Take over… (`TakeOverDialog`), each only while available.                     |
| Unknown outcome                        | `activeWorks` `outcome-unknown`                                          | `agentAttempt` unknown; `checkoutHold`                                | Needs you. Check outcome (`managedSessionsApi.reconcile`), Open session. **No primary on the page.** Every agent start shows "Waits until ‹subject›'s outcome is known" (SD5).                                                          |
| Attempt commit pending / failed        | Task `attemptCommit`                                                     | `attemptCommit`                                                       | Today's commit-pending note and Retry commit with the operation's error; writes unavailable meanwhile.                                                                                                                                  |
| Task execution                         | wait position; Next rows; `activeWorks`; `taskOverview.stuck`            | —                                                                     | Zero eligible: no Next. Nothing runnable and nothing in progress: say what is awaited (the stuck Tasks or the dependency wait) and what unlocks it. All settled: today's quiet line, and Re-evaluate wait when `attention.waitAttempt`. |
| Gate / Git blocker                     | `git.waits`; step gates (`nowActionPlan`)                                | same                                                                  | Checkout blocker note with Commit changes…. Unmet gate: today's "Open ‹document›" main action.                                                                                                                                          |
| On hold / escalated                    | attention `on-hold-blocking` / `task-escalated`                          | —                                                                     | Needs you. The reason (hold reason), Resume task, Cancel task….                                                                                                                                                                         |
| Terminal / abandoned                   | Task `position.kind: terminal`                                           | `position.kind: terminal`; `specification.exit`                       | Outcome; Close specification as today; no work groups; Last completed stays.                                                                                                                                                            |
| Stale / loading / forbidden / disabled | query state; section `state`                                             | same                                                                  | §5.6.                                                                                                                                                                                                                                   |

**Row order and bounds (deterministic):**

- **Needs you:** the Specification step's own row first (when it needs the owner), then the
  `activeWorks` rows that need the owner in their existing order (need the owner first, then most
  recent activity, then Task id), then the attention rows classified as Needs you (§5.4a) in the
  workspace's attention order. **Never capped.**
- **In progress:** the Specification step's own row first, then the remaining `activeWorks` rows in
  their existing order. **Bounded as today:** 4 rows, then "Show N more" (with "(k need you)" when
  relevant) expands in place.
- **Next:** at most 3, in the order of §4 "Not added" (Task rows), or the one Specification step
  row.

**Primary rule** (both screens, one function over the ordered rows):

1. none while the page is stale or any agent outcome is unknown;
2. else the first command of the first Needs you row that has an available command;
3. else the checkout blocker's Commit changes…;
4. else the first available command of the first In progress row that has one;
5. else the first Next row with an available command (continuations first).

A candidate without an available command passes the primary to the next candidate. At most one
filled button on the page. A disabled control is never filled.

### 5.4a Attention items after Requires attention is removed (Q2 = A)

The Engine's attention projection and the workspace `attention` list are **unchanged** (no Engine
semantics change). The Overview classifies each item kind by one rule: **Needs you** only when the
item blocks every way forward for its subject until a person acts (agent and manual alike).
Anything that an available command already resolves is shown with that command, not as an extra
row. A configuration item that blocks only the agent launch is shown where the launch happens.

| Item kind (workspace `attention`)                                          | Where it goes                                                                                                                                                      | Why                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `awaiting-confirmation`                                                    | Needs you (Confirm, Reject…; Spec Task row: Review result) — the §5.4 state row, one row per subject                                                               | Only the owner decides it.                                                        |
| `attempt-interrupted`, `attempt-outcome-unknown`                           | Needs you, the §5.4 state rows (no second row for the same attempt)                                                                                                | Nothing proceeds until a person acts.                                             |
| `session-input` (attempt or ad hoc Session)                                | Needs you: the question, Answer the question (Nav → Session). An attempt's is the §5.4 "Waiting for answer" row                                                    | A Session waits for a person.                                                     |
| `on-hold-blocking`, `task-escalated`, `tasks-stuck`                        | Needs you: the reason, Resume task / Cancel task… / review the named Tasks (Nav → Tasks page filtered to them)                                                     | Progress waits for a decision.                                                    |
| `task-broken`, `definition-changed`                                        | Needs you: the reason; Confirm definition where the existing flow exists, otherwise Open task                                                                      | The Task cannot proceed at all.                                                   |
| `context-unresolved`, `dependency-unsatisfiable`, `entry-gate-unsatisfied` | Needs you: the reason; Edit context, Edit dependencies, Open ‹document› (existing mappings in `attentionEntries.ts`)                                               | Start blockers that need a person (Engine definition), for agent and manual.      |
| `type-not-allowed`, `definition-missing`                                   | Needs you: the reason, Open task (no button where no UI flow exists, as today)                                                                                     | No one can start the Task until its type or the project's workflows change.       |
| `wait-ready-to-settle`                                                     | Needs you: "All tasks settled", Re-evaluate wait (the §5.4 Task execution row)                                                                                     | The run advances only when a person settles it.                                   |
| `wait-transition-missing`                                                  | Needs you: the reason; Workflow › (Return in the inspector when `actions.return` allows it)                                                                        | The run is stuck by its definition.                                               |
| `owner-action`, `human-step`                                               | **Not a row.** The step is ready: it is the Next row (Spec step) or an eligible Task's Next row, with Run with agent or Start myself                               | The Next row already offers the command; a second row would duplicate it.         |
| `provider-not-chosen`, `model-missing`, `session-unavailable`              | **Not a row.** The Next row keeps Run with agent available; the `AgentStartDialog` asks for the provider, model or Session                                         | A missing default is not a blocker of manual start (owner, Q2).                   |
| `archetype-missing`                                                        | **Not a row.** The start dialog explains it when Run with agent opens; the Task keeps its attention mark in the Tasks list; Start myself stays on the Task screen. | A configuration problem of the agent launch; it belongs where the launch happens. |

- Every kind keeps its existing action mapping (`attentionEntries.ts`). Actions with no UI flow
  (project settings, configure archetype) show their reason with no button, as today.
- The Tasks page and the Overview Tasks list keep their per-row attention mark (`groups`), so a
  Task whose item is "not a row" stays marked in the list.
- **Permission and read failure stay distinct:** a forbidden or unreadable `tasks` section shows its
  existing section state in NOW (forbidden ≠ failed ≠ empty), never an empty Needs you. An unreadable
  `sessions` section shows its alert with Retry, and NOW says that Session questions could not be
  read, instead of silently showing none.
- **Specifications list:** its sort and attention count are unchanged. The row's lead item is the
  first attention item the Overview shows as Needs you, by the same classification (one shared
  function in the Runtime row-attention composition, `specs/overview/current/row-attention.ts`), else
  today's first item. So the list never leads with something the Overview does not show first.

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
- **Overview Sessions:** the newest 4 by activity (B4; today's order until U5 lands) with the
  shared Session row. All sessions;
  New session.
- **Task Sessions:** the Task's Sessions by activity, 10 (B4; today's created order until U5 lands).
  Empty: "No sessions for this task yet". New session creates it with `taskIds: [taskId]` (G5).
  **"All sessions" (Q6 = A + D):** shown only when the read returns a `nextCursor` (more Sessions
  than the 10 shown). It opens the Specification's Sessions page filtered to that Task: a removable
  "Task: ‹title›" filter chip, read with the existing `taskId` list filter, kept in the URL so Back
  and reload keep it. Removing the chip shows all the Specification's Sessions.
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
failures, one story per attention item kind of §5.4a (a Needs you row, or the Next row it folds
into), the forbidden and unreadable `tasks` and `sessions` sections, and the Sessions page with the
Task filter.

## 6. Task scope (O5): direct access to task.md only

Presentation only. No Engine, permission, validation or creation change.

- The Task screen shows the summary (SD2) and the **Task scope row** (§5.2): it expands the existing
  task.md in place, rendered as markdown, and its pencil opens the **existing** document editor in
  the Secondary, with the existing refusals (busy agent Turn, archived) explained in place.
- "Initial content only" is shown from the existing `contentState: baseline` of the Task read.
- task.md stays the first Documents row (SD3). The production "Always first" context label is
  replaced by the mock's wording ("Context paths of this task, in order"), because the label is false
  whenever an explicit context leaves task.md out; the context rule itself is unchanged.
- The agent brief, the Task context rule, agent write permissions, task.md editing rules, breakdown
  finish conditions and Task creation inputs are unchanged. Those topics are in separate issues
  (see "Scope reduction 2026-12-11").
- Acceptance: UI tests for the row (collapsed, expanded, baseline, editor opens, refusal shown).

## 7. Session activity ordering (S5, Q5 = B)

**Specified as B4: an independent unit (U5), off the critical path.** Not strictly necessary for the
mock (the sections render in today's order); kept because the owner decided it (Q5 = B).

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
- **Where:** the Overview section (4), the Task section (10) and the full Sessions page with paging
  (B4 defines the cursor, the behaviour while paging, authorization and archiving).
- **Unchanged:** the Activity history keeps its own chronology, including "Session started" events
  in created order (B4).

## 8. Authoritative docs to update in the implementation PR

Normative docs change with the behaviour, in the same PR. The ideas stay as the decision record.

| Document                                                        | Change                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product.specflow.ui.specification-overview`                    | 1040/320 px rule replacing 1408; region order; NOW grammar for both subjects, groups, order and bounds, Next cap; Last completed; phase bar and fallback; stale (threshold unchanged); full Task list and its refresh; header pattern; Requires attention removed and the attention classification (§5.4a); Activity history unchanged. |
| `product.specflow.ui.specs-overview`                            | Sort and count unchanged; the row leads with the first item the Overview shows as Needs you (§5.4a).                                                                                                                                                                                                                                    |
| `product.specflow.ui.workflow-execution`                        | Task page: identity with the Task scope row (existing task.md, existing editor); shared row grammar; manual start secondary (O1); "Resume task" on a row; Main + Secondary; Task Sessions and Notes; ⋯ items moved; inspector (read-only view, existing operations).                                                                    |
| `product.specflow.ui.interaction-model`                         | Task Back to its origin, breadcrumb names the same parent; Stop stays with the attempt; a disabled primary is never filled; inspector as a stacked screen on Narrow.                                                                                                                                                                    |
| `product.specflow.ui.specification-sessions`                    | Task Sessions section (fixes the "Task screen's Sessions section lists Engine attempts" drift); New session placement (fixes the overflow-menu drift); "All sessions" on overflow and the Task filter (Q6). With U5: ordering by last activity and the paging behaviour (B4).                                                           |
| `product.specflow.ui.specification-tasks`                       | The Overview reuses the Tasks page rows and groups.                                                                                                                                                                                                                                                                                     |
| `product.specflow.ui.full-session`                              | Finished Task Session routes to the Specification and the Task.                                                                                                                                                                                                                                                                         |
| `product.specflow.ui.specification-notes`                       | Task screen Notes section.                                                                                                                                                                                                                                                                                                              |
| `reference.api.specification-workspace`                         | `tasks.recentResults`. With U5: `sessions` order, `lastActivityAt`, `sessionStarts` order.                                                                                                                                                                                                                                              |
| `reference.api.specification-workflow`                          | `outline.steps` with `kind`.                                                                                                                                                                                                                                                                                                            |
| `reference.api.sessions`                                        | With U5: `lastActivityAt`; `order=activity` with keyset paging, the cursor rule and the paging behaviour (B4).                                                                                                                                                                                                                          |
| `architecture.runtime.specification-workspace-composition`      | Recent results from the one reading; the Overview composes Next from the Tasks list; the refresh budget.                                                                                                                                                                                                                                |
| `architecture.workflow.action-projections`                      | Outline steps with kind; phases are a UI presentation.                                                                                                                                                                                                                                                                                  |
| `architecture.ai.session-association-and-list`                  | With U5: activity order semantics; the association copy of `activity_at`.                                                                                                                                                                                                                                                               |
| Component docs of `Button` / `TextAction`, if they list recipes | Hit-area recipe applied. `design-system.implementation.react.component-guidelines` already holds the rule and does not change.                                                                                                                                                                                                          |
| `docs/reference/api/openapi.generated.json`                     | Regenerated.                                                                                                                                                                                                                                                                                                                            |
| Ideas (`design.md`, this spec)                                  | Mark as implemented; drop mock code references once the mock is removed.                                                                                                                                                                                                                                                                |

The disposable mock is removed in the same PR once production stories reproduce its scenarios and
the owner approved the screens (done in PR #357; its rendered screens are in
[screenshots/visual-round](screenshots/visual-round/README.md)).

## 9. Review units within one PR

The owner prefers one PR per feature. These are review and task-planning units, not separate PRs.

**Critical path:** U1 → U3 → U4 → U6. U5 is independent and off the critical path: the Overview and
the Task screen ship with today's Session order if U5 lands later, with no UI rework.

1. **U1 Read additions:** B1 (`recentResults`) and B3 (`outline.steps` with kind), the §4.6 guard,
   contracts, demo parity, reference docs. No UI dependency.
2. **U3 NOW grammar:** F1 (Next composed from the Tasks list, row commands from `activeWorks`), F4,
   F5, F6, F8, phase bar, row order and bounds, primary rule, Last completed (workspace on the
   Overview, existing history on the Task screen), Specification-step rows, the attention
   classification (§5.4a) and the Specifications list lead item. Depends on U1.
3. **U4 Composition:** layout, sections and headers (moved to `shared/`), Task screen with the Task
   scope row (§6), Task Sessions and Notes, inspector (F3, read-only view with existing operations),
   F7, hit-area recipe, navigation (Task Back to origin, finished-Session routes), Task "All
   sessions" and the Sessions page Task filter (Q6). Depends on U1 (outline steps) and U3.
4. **U5 Session activity order (independent):** B4 and §7 (store, catalogue, list route with paging,
   workspace section, Sessions page order), with its own docs.
5. **U6 Docs, stories and screenshots:** product docs, production stories (§5.8) replacing the mock,
   before/after screenshots in the PR body, mock removal.

(The earlier units for the agent brief and context, scope protection and scope readiness are
removed; see "Scope reduction 2026-12-11".)

## 10. Verification

Follow `engineering.shared.testing` (Linux-first) and the test budget: mocked services, small
fixtures, no new e2e.

- **Engine and Runtime:** unit tests as named in B1, B3 and B4. No checkout behaviour changes, so no
  new real-Git tests; Linux-first (`tools/dev/linux-test.sh`) or CI.
- **Contracts:** contract tests for every new schema field. Regenerate OpenAPI.
- **Refresh budget:** the one-reading guard for the workspace (§4.6).
- **UI:**
  - component tests for the row order, the In progress bound, the primary rule (including passing
    on from an unavailable candidate), group rendering (no empty group), stale only after two
    failures, the pending row, the Next composition (eligibility, continuations first, list order,
    cap and count, "Changes requested" from B1), commands from `activeWorks` states and the
    unknown-outcome rule, the Task scope row, the attention classification (§5.4a), the Task "All
    sessions" rule and filter, and the Back origin;
  - production Storybook stories per §5.8;
  - the 1039/1040/1041 sweep with panels open, and 320/375/768/1500/1920;
  - EN/PL, light/dark;
  - hit areas of neighbouring compact controls at 375 with touch emulation (no overlap).
- **Owner-facing:** before/after screenshots in the PR body. An independent UX review compares the
  production screens side by side with the accepted mock shots ([screenshots/](screenshots/)) and
  covers the whole screen in error, empty and 375 states.
- **After merge:** watch the main CI run (Runtime suite deferred on PR CI).

## 11. Owner decisions (2026-12-11)

Recorded in the idea's owner decisions.

- **Q1 = A.** Next uses the Tasks page's existing order; continuations of started Tasks before
  fresh starts; no new prioritisation. → composed from the Tasks list (§4 "Not added").
- **Q2 = A.** No Requires attention section; Needs you only for what genuinely needs a person;
  configuration and diagnostic items where they belong; a missing default model does not block
  manual start; permission and read-failure distinctions and the Specifications list order kept.
  → §5.4a (presentation of the existing attention data).
- **Q3, Q4.** Not pursued in this spec. Moved to issues by the scope reduction (below).
- **Q5 = B.** Activity order on the Overview and the full Sessions page, the Activity history keeps
  its chronology. → B4, §7, independent unit U5.
- **Q6 = A + D.** "All sessions" on the Task screen only on overflow, opening the Sessions page
  filtered to the Task. → §5.5, U4.
- **Boundary (binding).** Read contracts, projections and existing commands in new places only; no
  change to workflow execution rules, agent permissions, task.md editing rules, scope-completeness
  validation, breakdown finish conditions or Task creation rules.

## 12. Risks

- **R1. Workspace read cost.** Recent results add Runtime work to every 10 s Overview refresh,
  without a snapshot read (§4.6). Mitigation: composed from the reading already held; the
  one-reading guard (#333).
- **R2. Next depends on the unpolled Tasks list.** It refetches on focus and when the workspace
  `tasks.groups` or `activeWorks` change, in the same refresh that updates NOW (§4.6 consistency). A briefly stale
  row only leads to an existing typed refusal.
- **R3. Run with agent on a Next row without per-row availability** (SD5). A refusal the Overview
  cannot know (agent limit, provider not ready, a step no agent may do) is shown by the existing
  dialog before submit, not on the row. Accepted to avoid a new read; revisit only if dogfooding
  shows it.
- **R4. Attention classification hides a needed decision.** A kind folded into a Next row (§5.4a) is
  only visible if that row is visible: Next is capped at 3. Mitigation: the Task keeps its attention
  mark in the Tasks list, "All ready tasks ›" links the rest, and every kind has a story and a test.
- **R5. Phase-bar "done" on branching workflows** (SD6) can show a skipped preparation step green.
  The repository's Specification workflow is linear up to the wait step.
- **R6. Hit areas.** Applying the hit-area recipe to `Button size="sm"` and `TextAction` can make the
  touch hit areas of neighbouring compact controls overlap. Visual sizes do not change. Check at 375
  with touch emulation.
- **R7. One rule in two places.** Last completed's record rule runs in the Engine (workspace) and in
  the UI (Task history). Shared fixtures keep them equal.
- **R8. Paging by a moving key** (B4, U5): a Session that becomes active while paging leaves the
  later pages and shows on the next first-page refresh. Accepted behaviour, stated in the reference
  docs.

## 13. Handoff

- **Decided:** everything in this document. No open owner questions.
- **Plan now:** U1, U3, U4, U6 (critical path) and U5 (independent).
- **Not in this spec:** the three task-scope topics, tracked as separate issues (see "Scope reduction
  2026-12-11"). Do not plan them from this document.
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

## Changes after owner decisions (2026-12-11)

Partly superseded the same day by "Scope reduction 2026-12-11" below (the proposal units and B2
were removed).

- **Q1:** B2 orders by the reused Tasks page comparator, continuations first.
- **Q2:** Requires attention removed; new §5.4a classifies every attention kind (Needs you, folded
  into the Next row, or the launch dialog), keeps permission and read-failure states, and aligns the
  Specifications list's lead item. Risk R4 rewritten.
- **Q3, Q4:** moved to [task-scope-proposal.md](task-scope-proposal.md) with two separate mechanisms
  (declared step permission; gate condition plus "accept initial content"). §6 R4/R5 now point
  there; former B5 points 2–4, the "changed outside SpecFlow" flag, the Take over refusal and the
  hard-coded breakdown refusal are dropped. Units U6 and U7 are pending acceptance and off the
  critical path.
- **Q5:** B4 extends activity order to the full Sessions page with keyset paging, the paging
  behaviour, authorization and archiving; the earlier cursor refusal and `SessionListPage.hasMore`
  are dropped. Own unit U5.
- **Q6:** "All sessions" only on overflow (`nextCursor`), opening the Task-filtered Sessions page.
- §9 units renumbered with the critical path stated; §8, §10, §12, §13 updated; §11 records the
  decisions.

## Scope reduction 2026-12-11

The owner stopped scope expansion: the goal is only the UX of the Specification Overview and the
Task Overview from dogfooding, within the boundary stated at the top.

- **Removed:** the agent brief naming task.md as the scope and task.md forced first in a Task's
  context (former B5, U2). The "Always first" label still goes: §6 replaces it with "Context paths
  of this task, in order", a presentation change only. Also removed: scope change protection and scope
  readiness, including "accept initial content" and the New task scope field (former U6, U7, §6
  R2–R5). The [task-scope proposal](task-scope-proposal.md) and the
  [task-scope analysis](task-scope-analysis.md) stay as discovery records; the proposal is marked
  "not pursued now — moved to issues".
- **Simplified to existing reads:** Next work (former B2 `nextWork`) and row command availability
  (former `activeWorks[].commands`) are composed in the UI from the Tasks list read, `activeWorks`
  and B1; the Task results route is replaced by the existing history route; the definition route
  (former B3b) is replaced by `outline.steps` and the Task read's definition section; B3 lost its
  `phase` field (UI presentation).
- **Kept:** B1 `recentResults` and B3 `outline.steps` (strictly necessary, §4), and B4 Session
  activity order as the independent unit U5 (owner decision Q5).
- §1, §2 (SD5), §3, §4, §4.6, §5, §6, §8–§13 updated accordingly.
