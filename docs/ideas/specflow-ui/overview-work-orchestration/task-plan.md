---
id: ideas.specflow-ui.overview-work-orchestration.task-plan
type: engineering
title: Specification and Task Overview redesign — task plan
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, tasks, sessions, task-plan, implementation]
read_when:
  - implementing or reviewing a task of the Overview redesign
  - checking the order, dependencies or verification of the Overview redesign tasks
summary: >
  Decomposition of the reduced Overview implementation specification (28ad31909) into seven
  review units inside one PR: read additions, Session activity order, the NOW grammar, shared
  section headers and hit areas, screen composition, inspector and navigation, and the closing
  docs, stories, screenshots and mock removal. Each task names its goal, files, contracts,
  acceptance, targeted tests, docs, dependencies, profile, size and risks.
related:
  - ideas.specflow-ui.overview-work-orchestration
  - ideas.specflow-ui.overview-work-orchestration.implementation-spec
  - ideas.specflow-ui.overview-work-orchestration.design
  - ideas.specflow-ui.overview-work-orchestration.review
  - ideas.specflow-ui.overview-work-orchestration.spec-review
---

# Overview redesign: task plan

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

Profile: `nevo-agents:task-planner`. Planned against
[implementation-spec.md](implementation-spec.md) at `28ad31909` (after its closing review),
including its "Scope reduction 2026-12-11" section, and the idea's owner decisions of 2026-12-10 and 2026-12-11. This is an idea
document; it changes no product rule.

**Readiness:** the spec is ready for decomposition and its closing review passed (three fixes,
folded in below: the Tasks list also refetches on `activeWorks` changes, B1 items carry the target
step title, and the "Always first" context label is replaced). Every task is planned. Points routed
back to the spec are marked **[routed]** (see "Points routed back").

**Not planned:** the task-scope topics (agent brief and context for task.md, a scope edit
permission, scope readiness). They are out of the spec and tracked as issues #359–#361. No task
below depends on them.

## Process rules (apply to every task)

- **One PR.** All tasks land on the PR #357 branch (`docs/overview-work-orchestration-idea`). Tasks
  are review units inside it, never side PRs.
- **Role separation per task.** An implementer session (`nevo-agents:implementer` for Engine,
  Runtime and contracts; `nevo-agents:implementer-ui` for UI) implements the task. A separate
  `nevo-agents:reviewer` session reviews it independently before the next dependent task starts.
  Closing stage: fix blockers and real bugs, no polish rounds on nits.
- **Normative docs change with the behaviour, in the same task.** Each task lists its docs. T7 only
  does the consistency pass and the idea records.
- **Visual changes** (T3–T6): before/after screenshots at **375 px with touch emulation** and at
  **1500 px**, in the edge states the task touches: errors, empty, none available, long text, dark,
  PL. Review the whole screen in those states, not only the changed element.
- **Reuse sibling components:** same data, same component (Tasks page rows and group headers, the
  shared Session row, the shared note row, existing dialogs and editors). The reviewer compares the
  screen side by side with its sibling and with the accepted mock shots ([screenshots/](screenshots/)).
- **Test budget:** suites are slow. Mock models and services, small fixtures, co-located unit and
  component tests, production stories; **no new e2e**.
- **Verification Linux-first.** On Windows: only the changed test files or cases, the changed
  packages' typecheck and lint, and `pnpm docs:check`. Package suites and any real-Git file run with
  `tools/dev/linux-test.sh` or are left to CI (no task here changes checkout behaviour, so no new
  real-Git tests are expected). Report each check as passed, failed, not run (why) or left to CI.
- **Contracts:** a task that changes a contract or route regenerates
  `docs/reference/api/openapi.generated.json`; if two tasks race, the second regenerates on rebase.
- **After merge:** watch the main CI run (Runtime suite deferred on PR CI). No new scope.

## Task graph

```text
T1 read additions ──► T3 NOW grammar ──► T5 composition ──► T6 inspector + navigation ──► T7 docs/stories/mock removal
T4 headers + hit areas ───────────────►┘                                                    ▲
T2 Session activity order (independent; joins T7 if done) ─────────────────────────────────┘
```

| Wave | Tasks      | Parallel                                                     |
| ---- | ---------- | ------------------------------------------------------------ |
| 1    | T1, T2, T4 | All three in parallel (disjoint files).                      |
| 2    | T3         | After T1. T2 and T4 may still run.                           |
| 3    | T5         | After T3 and T4.                                             |
| 4    | T6         | After T5 (and T1).                                           |
| 5    | T7         | After T3, T5, T6. Includes T2 if it has landed; never waits. |

| Id  | Title                                              | Unit | Depends on | Profile                   | Size |
| --- | -------------------------------------------------- | ---- | ---------- | ------------------------- | ---- |
| T1  | Read additions and attention classification        | U1   | —          | `nevo-agents:implementer` | M    |
| T2  | Session activity order                             | U5   | —          | `nevo-agents:implementer` | L    |
| T3  | NOW grammar for both screens                       | U3   | T1         | `implementer-ui`          | L    |
| T4  | Shared section header and compact-control hit area | U4   | —          | `implementer-ui`          | S    |
| T5  | Overview and Task screen composition               | U4   | T3, T4     | `implementer-ui`          | L    |
| T6  | Workflow inspector and navigation                  | U4   | T1, T5     | `implementer-ui`          | M    |
| T7  | Docs, stories, screenshots and mock removal        | U6   | T3, T5, T6 | `implementer-ui`          | M    |

Every task is reviewed by `nevo-agents:reviewer`.

## T1. Read additions and attention classification (U1)

- **Goal:** the two read additions the NOW grammar strictly needs, and the one attention
  classification both the Overview and the Specifications list use.
- **Work kind:** backend.
- **Files and areas:**
  - Engine: a pure recent-results function over a run set (`specflow-engine/src/workflow/…`);
    `operations/outline.ts` (`steps`).
  - Runtime: `features/tasks/workspace/engine-contribution.ts` (compose `recentResults` from the
    reading it already holds); `specs/workspace/authorize-projection.ts` (extend
    `authorizeSessionReferences`); `specs/overview/current/row-attention.ts` (list lead item); demo
    Runtime parity.
  - Contracts: `specflow-contracts/src/specs/workspace` (`tasks.recentResults`, the classification
    function), `src/workflow/projection.ts` (`WorkflowOutline.steps`).
- **Contract changes:**
  - `sections.tasks.data.recentResults: { items, hasMore }`, at most 10, record rule, order, item
    facts and authorization per spec B1, including each item's **target step title** of its
    transition (from the computation history already does).
  - `WorkflowOutline.steps`: id, title, `kind` (`work` | `wait`), `position`; no `phase` (B3).
  - The §5.4a classification as **one pure function** (attention kind → Needs you / folded into Next
    / launch dialog), placed where both Runtime and UI import it; recommended
    `@nevo/specflow-contracts` (`specs/workspace`), which the UI already imports values from.
    **[routed]**
- **Acceptance (spec B1, B3, §5.4a "Specifications list", §4.6):**
  - Recent results: Specification and Tasks interleaved; manual completion (person, no Session);
    confirmed and rejected ordered by decision time; pending, wait-step, returned, abandoned,
    taken-over and owner returns excluded; deterministic ties; limit and `hasMore`; definition
    changed; the target step title present (step id when the definition is missing); an unreadable Session is dropped from its item, the item stays.
  - The workspace still makes **one Engine reading per request**, whatever the Task count (guard
    test, #333).
  - Outline steps for one wait step, none, two.
  - The Specifications list row leads with the first item the Overview shows as Needs you, else
    today's first item; sort and count unchanged.
- **Tests (targeted):** Engine unit tests over a memory store (recent results, outline); Runtime
  tests for the workspace field, Session redaction and the one-reading guard; row-attention test for
  the lead item; classification unit test (one case per kind of §5.4a); contract tests for the new
  fields. Export the recent-results fixtures so T3's UI rule test reuses them (spec R7).
- **Docs (same task):** `reference.api.specification-workspace` (`tasks.recentResults`),
  `reference.api.specification-workflow` (`outline.steps`),
  `architecture.runtime.specification-workspace-composition` (recent results from the one reading,
  the refresh budget), `architecture.workflow.action-projections` (outline steps; phases are UI),
  `product.specflow.ui.specs-overview` (lead item), OpenAPI regenerated.
- **Dependencies:** none.
- **Risks:** read cost on every 10 s refresh (spec R1; the guard covers it); the classification's
  home **[routed]**.

## T2. Session activity order (U5, independent)

- **Goal:** Sessions ordered by last meaningful activity on the Overview, the Task screen and the
  full Sessions page, with defined paging; the Activity history keeps created order.
- **Work kind:** backend, plus a one-parameter UI wiring (below). A single task because the UI part
  is only the `order=activity` query parameter and its paging test; no presentation change.
- **Files and areas:** `specflow-runtime/src/features/sessions/persistence/` (`schema.ts`,
  `worker.ts`, `session-management.ts`, `catalogue.ts`), `sessions/http/list.ts`,
  `session-associations/workspace/contribution.ts`, `specflow-contracts/src/sessions` (list item,
  query, cursor), the workspace Session contract; UI: `features/sessions/list/loadSessions.ts` /
  `useSpecificationSessionList.ts`.
- **Contract changes:** `activity_at` on `sessions` copied into `session_associations` with the two
  indexes; `lastActivityAt` on `WorkspaceSession` and the list item; `GET /api/sessions?order=activity`
  (default `created`) with the keyset cursor encoding order and filter; a cursor of another order or
  filter → `SESSION_INPUT_INVALID` (400); workspace `sessions.items` by activity, `sessionStarts` by
  created order through a separate scan (spec B4, §7).
- **Acceptance (spec B4):** rename, archive, unarchive and telemetry do not move `activity_at`; a
  Turn, conversation entry, interaction or work item does; it never decreases; the association copy
  matches; backfill from `updated_at`; order and tie-break per filter; `sessionStarts` stays created
  order with more than 100 Sessions; paging by activity over two pages without repeats; a Session
  active between pages is first on a fresh first page; authorization within the 500-row budget;
  archived filter. The Overview Sessions section follows automatically (workspace order). The
  Sessions page requests `order=activity`.
- **Sequencing with T5:** whichever of T2 and T5 lands second adds `order=activity` to the Task
  Sessions query (`?specId&taskId&limit=10`). No other UI file is shared.
- **Tests (targeted):** store, catalogue and route tests as listed in B4; one UI test for the page
  query and paging. Persistence tests with SQLite fixtures, no real Git.
- **Docs (same task):** `reference.api.sessions`, `reference.api.specification-workspace` (Sessions
  order, `lastActivityAt`, `sessionStarts`), `architecture.ai.session-association-and-list`,
  `product.specflow.ui.specification-sessions` (ordering and paging behaviour), OpenAPI regenerated.
- **Dependencies:** none. Off the critical path; T7 includes it only if it has landed.
- **Risks:** paging under a moving key (spec R8, accepted and documented); emit-path coverage (every
  listed write moves activity, no other does).

## T3. NOW grammar for both screens (U3)

- **Goal:** one NOW component set for the Specification Overview and the Task screen: progress,
  Needs you / In progress / Next, Last completed, primary rule, pending and stale, with every command
  mapped to an existing action.
- **Work kind:** ui. One task because the row function, ordering and primary rule are one
  presentation function shared by every NOW surface; splitting it would duplicate it.
- **Files and areas:** `specflow-ui/src/features/tasks/execution/` (`TaskNow.tsx`, `NowBlock.tsx`,
  `NowExecutor.tsx` folded into the row, `specification/SpecificationNow.tsx`,
  `progress/TaskProgress.tsx`, `agent/` start progress, `feedback/feedbackStack.tsx` as the View
  feedback destination); `features/tasks/contributions/specification-overview/attentionEntries.ts`;
  `features/specs/workspace/sections/AttentionSection.tsx` (removed); the Overview's Tasks list
  query (`GET /api/specs/:specId/tasks`) with its refetch rule.
- **Contract changes:** none (consumes T1).
- **Acceptance (spec §5.3, §5.4, §5.4a, §5.6, §4 "Not added", §4.6, SD1, SD5, SD6):**
  - Groups render in order Needs you, In progress, Next; an empty group never renders.
  - Row order and bounds: Needs you never capped (Specification row, then `activeWorks` that need
    the owner, then classified attention rows); In progress 4 + "Show N more (k need you)"; Next at
    most 3.
  - Next composed from the Tasks list: `facts.startable` and not `definitionChanged`; continuations
    (`position.state: ready`) before fresh, each in the list (Tasks page) order; count = eligible
    rows; "All ready tasks ›" when more than 3. A continuation row names its step from the Task's
    newest B1 item's target step title (for example "Ready for review"); a fresh row reads "Ready to
    start". "Changes requested" from the same item when it is a `fail` result or a rejection.
    **[routed]**
  - Row commands follow the `activeWorks` state (Stop; Finish ‹step›…; Resume agent and Take over…;
    Check outcome). An unknown outcome disables every agent start with "Waits until ‹subject›'s
    outcome is known" and removes the primary.
  - Specification step rows on an ordinary step and at acceptance use the same row function as the
    Task screen's step rows.
  - Primary rule 1–5 with passing on; at most one filled button; a disabled control is never filled.
  - Last completed: newest item, SD1 for rejections, Open session / View feedback only when they
    exist, "N earlier results ⌄"; the Task screen applies the same record rule to its existing
    `/workflow/history`.
  - Phase bar (O4 = D) from `outline.steps` when exactly one wait step, fallback otherwise, hidden on
    a terminal run; F8 "N in progress · N ready to start" (then "N on hold").
  - Checkout blocker note when `git.waits.runWithAgent` with Commit changes… (the Repository Commit
    emphasis switch itself is T5).
  - Pending (F5): "Creating session…" / "Starting…" follow the start operation, no second launch.
  - Stale (F6): after two failed quiet refreshes, one page notice with Retry, every state-changing
    command disabled, navigation live, no primary; one failure changes nothing.
  - Requires attention section removed; every kind goes where §5.4a says; forbidden and unreadable
    `tasks` / `sessions` keep distinct states in NOW.
  - The Tasks list is refetched on mount, focus, and when the workspace `tasks.groups` digest (task
    id → group, status, attention mark) or the `activeWorks` digest (task id → state) changes; not
    polled. A Task whose attempt ends with its next step ready leaves In progress and appears in Next
    in the same refresh.
  - Every NOW control reaches 44 px on coarse pointers by hit area, never by the visual.
- **Tests (targeted):** component and unit tests for row order, In progress bound, primary rule
  (including passing on), no empty group, stale only after two failures, pending row, Next
  composition (eligibility, order, cap, count, step name and "Ready to start", Changes requested),
  the refetch on a `groups` or `activeWorks` digest change, commands per `activeWorks` state
  and the unknown-outcome rule, the classification placement, the Last completed UI rule over T1's
  fixtures, phase bar and fallback. Production stories for the §5.4 states on both screens,
  including each Specification-step state on an ordinary step, and one per §5.4a kind.
- **Docs (same task):** `product.specflow.ui.specification-overview` (NOW grammar, groups, order and
  bounds, Next, Last completed, phase bar and fallback, stale, Requires attention removed and the
  classification), `product.specflow.ui.workflow-execution` (shared row grammar, manual start
  secondary, Resume task on a row), `product.specflow.ui.interaction-model` (Stop stays with the
  attempt; a disabled primary is never filled).
- **Dependencies:** T1.
- **Screenshots:** both NOW surfaces at 375 touch and 1500: working, Needs you mix, Next with
  continuations, unknown outcome, stale, forbidden / unreadable sections, empty (nothing to do),
  terminal, long titles, dark, PL.
- **Risks:** classification hiding a decision (spec R4); Run with agent without per-row availability
  (SD5, R3); Next freshness on the unpolled list (R2); the record rule in two places (R7).

## T4. Shared section header and compact-control hit area (U4)

- **Goal:** the shared section header pattern and the touch hit area of compact controls, ready for
  the composition.
- **Work kind:** ui.
- **Files and areas:** `SectionAddButton` moved from `features/tasks/authoring/` to
  `specflow-ui/src/shared/` beside `shared/workspace-section` with the shared header actions;
  `packages/nevo-ui/src/components/actions/Button/Button.tsx` (`size="sm"`) and
  `packages/specflow-ui/src/shared/actions/TextAction.tsx` (hit-area recipe).
- **Contract changes:** none. Visual sizes unchanged.
- **Acceptance (spec §5.5 "Shared header", §3.2 touch targets, R6):** header with icon, title, exact
  count, quiet "All …" ghost link, `+` add control with its name as tooltip, ⋯ only for other
  operations; permissions, wrapping and 44 px hit areas on touch respected; Button `sm` and
  TextAction reach 44 px on coarse pointers without visual change; neighbouring compact controls do
  not overlap at 375 with touch emulation. Existing consumers keep working.
- **Tests (targeted):** component tests for the header variants and the moved add control; existing
  Button / TextAction tests and stories. A `packages/nevo-ui` change runs the full Storybook corpus
  on PR CI; locally run only the touched stories.
- **Docs (same task):** component docs of `Button` / `TextAction` if they list recipes.
- **Dependencies:** none (parallel with T1, T2).
- **Screenshots:** compact control rows at 375 touch (hit-area overlay) and 1500; dark.
- **Risks:** hit-area overlap among neighbours (R6).

## T5. Overview and Task screen composition (U4)

- **Goal:** both screens in Main + Secondary from 1040 px with the decided regions and sections,
  including the Task scope row and the Task Sessions behaviour.
- **Work kind:** ui.
- **Files and areas:** `features/specs/workspace/WorkView.tsx` (1040 / 320 px, hysteresis 16),
  the Overview sections; `features/tasks/pages/FullTaskView.tsx`,
  `features/tasks/authoring/TaskAuthoringView.tsx`; `features/git/repository/RepositoryBlock.tsx`
  (F7 `commitEmphasis`); Overview Tasks section (reusing `features/tasks/list/` rows and
  `TaskGroupHeader`); Sessions sections (shared Session row); Task Notes (shared note row);
  `features/sessions/list/` (Task filter chip); Details section.
- **Contract changes:** none (existing `taskIds` on create, existing `taskId` list filter).
- **Acceptance (spec §5.1, §5.2, §5.5, §6, Q6):**
  - Layout: 2 columns from 1040 growing, down to 1024 shrinking, no flicker; Main fluid, Secondary
    320, gap 48; 2 columns only when Secondary has content; focus survives a crossing; no horizontal
    overflow at 320, 375, 768, 1039, 1041, 1500, 1920 with long names.
  - Region order on both screens per §5.1; one column keeps the order with Secondary last.
  - Shared headers (T4) on Tasks, Sessions, Documents, Agent notes, Task Context, Depends on; New
    task and New session as add controls; "All documents" as ghost link; no Sessions count.
  - Overview Tasks: the Tasks page's rows and group headers, Done collapsed by `collapsed`, toggle
    remembered for the visit, inline empty state; uses T3's Tasks list query.
  - Overview Sessions: newest 4, All sessions, New session.
  - Task identity: title, "Task · type" with copyable key, summary one line with Show more (SD2),
    Task scope row (icon, label, pencil, disclosure chevron with `aria-expanded`, expands task.md as
    markdown with a "task.md" caption; baseline shows "Initial content only"; pencil opens the
    existing Secondary editor; refusals explained in place). task.md stays the first Documents row.
  - Task Context: the production "Always first" label is replaced by "Context paths of this task, in
    order" (EN and PL); the context rule is unchanged.
  - Task Sessions: 10, empty "No sessions for this task yet", New session with `taskIds: [taskId]`,
    "All sessions" only when the read returns `nextCursor`, opening the Sessions page with a
    removable "Task: ‹title›" chip kept in the URL.
  - Task Notes hidden when none. Repository Commit secondary while NOW shows the checkout blocker
    (F7).
- **Tests (targeted):** layout hook boundaries (1023/1024/1040 with hysteresis), Task scope row
  (collapsed, expanded, baseline, editor opens, refusal), the Context label (also with an explicit
  context that leaves task.md out), "All sessions" rule, Task filter chip in
  the URL, section header placement. Production stories for both screens.
- **Docs (same task):** `product.specflow.ui.specification-overview` (1040/320 rule, region order,
  full Task list and its refresh, header pattern), `product.specflow.ui.workflow-execution` (Task
  page identity and scope row, the Context label, Main + Secondary, Task Sessions and Notes),
  `product.specflow.ui.specification-sessions` (Task Sessions section, New session placement, "All
  sessions" and the Task filter), `product.specflow.ui.specification-tasks` (Overview reuses the
  rows and groups), `product.specflow.ui.specification-notes` (Task Notes).
- **Dependencies:** T3 (NOW placement, Tasks list query, Requires attention removed) and T4 (headers,
  hit areas). Sequencing with T2: see T2.
- **Screenshots:** both screens at 375 touch and 1500, plus 1039/1041 with panels open: long names,
  empty Tasks and Sessions, Sessions unreadable, forbidden, baseline task.md, expanded scope, dark,
  PL.
- **Risks:** layout boundary regressions on open panels; reuse drift from the Tasks page (reviewer
  compares side by side).

## T6. Workflow inspector and navigation (U4)

- **Goal:** the read-only Workflow inspector and Activity history as Secondary or stacked screens,
  the moved ⋯ items, and the Back and finished-Session routes.
- **Work kind:** ui.
- **Files and areas:** inspector and Activity history views in the Secondary push stack
  (`AppWorkspace`); NOW header ⋯ menu; `features/tasks/routes.tsx` (Back origin);
  breadcrumb and Narrow Back label; `features/tasks/contributions/session-conversation/sessionStepState.ts`.
- **Contract changes:** none (uses `outline.steps` from T1, the existing projection, the Task read's
  definition section and `/workflow/history`).
- **Acceptance (spec §5.3 header, §5.7, B3 "Inspector"):**
  - "Workflow ›" opens the inspector as the Secondary on split layouts and as a stacked screen with
    "Back to ‹screen›" on Narrow; the same for Activity history. Content: where now, what can happen
    next (with Return when `actions.return` allows it, today's dialog), the path so far, the steps;
    never drawn as progress.
  - ⋯ items moved: Return to the inspector, Workflow history to the page header, step id and
    revision to Details and the inspector header.
  - Task Back to its origin: from the Overview steps back (scroll kept, focus on the title), from the
    Tasks page back with its filter, otherwise the unfiltered Tasks page; breadcrumb and Narrow label
    name the same parent; no history loops.
  - Finished Task Session: "Open specification" (button, first) and "Open task" (link) without a
    pending decision; with a decision or resume action that stays primary and both are links;
    Specification attempt: "Open specification" only; each lands on the subject's NOW heading.
- **Tests (targeted):** Back-origin tests (Overview, Tasks page with filter, deep link, reload);
  `sessionStepState` route tests; inspector content tests for both subjects.
- **Docs (same task):** `product.specflow.ui.interaction-model` (Back to origin, breadcrumb,
  inspector as stacked screen), `product.specflow.ui.full-session` (finished Task Session routes),
  `product.specflow.ui.workflow-execution` (⋯ items moved, inspector).
- **Dependencies:** T1 (outline steps), T5 (Secondary composition and Task screen).
- **Screenshots:** inspector on both subjects at 1500 (Secondary) and 375 touch (stacked), Activity
  history, finished Session notice variants, dark, PL.
- **Risks:** history-index handling across reloads (no loops); inspector narrowing the layout to one
  column.

## T7. Docs, stories, screenshots and mock removal (U6)

- **Goal:** close the feature: stories complete per §5.8, mock removed, docs consistent, owner-facing
  evidence in the PR body.
- **Work kind:** general (UI stories and docs), `nevo-agents:implementer-ui`.
- **Files and areas:** production stories beside their components; removal of
  `packages/specflow-ui/src/mocks/overview-work-orchestration/`; the §8 docs (consistency pass);
  `design.md` and `implementation-spec.md` marked implemented, mock code references dropped; PR #357
  body.
- **Acceptance (spec §5.8, §8, §10):** stories cover every §5.4 row on both screens, each
  Specification-step state on an ordinary step, the primary-rule cases, the In progress bound, stale
  after two failures, one story per §5.4a kind, forbidden and unreadable `tasks` and `sessions`, and
  the Sessions page with the Task filter; the mock is gone and nothing imports it; every §8 document
  matches the shipped behaviour; before/after screenshots in the PR body; an independent UX review
  compares production with the accepted mock shots across error, empty and 375 states. Includes T2's
  docs and screenshots if T2 has landed.
- **Tests:** specflow-ui stories run on PR CI; locally only stories added here; `pnpm docs:check`.
- **Docs:** as above.
- **Dependencies:** T3, T5, T6 (T2 optional).
- **Risks:** owner approval of the screens gates mock removal (spec §8).

## Coverage check

| Spec item                                                                      | Task                         |
| ------------------------------------------------------------------------------ | ---------------------------- |
| B1 `recentResults`, §4.6 guard, authorization                                  | T1                           |
| B3 `outline.steps`                                                             | T1                           |
| §5.4a classification and Specifications list lead                              | T1 (function), T3 (Overview) |
| B4 / §7 Session activity order, Sessions page order                            | T2                           |
| F1, F4, F5, F6, F8, phase bar, Last completed, primary rule                    | T3                           |
| §4 "Not added" Next and row commands, SD5                                      | T3                           |
| Requires attention removal                                                     | T3                           |
| Shared header, `SectionAddButton` move, hit-area recipe                        | T4                           |
| §5.1 layout, §5.2 identity, §5.5 sections, §6 Task scope row and Context label | T5                           |
| F7 `commitEmphasis`, Q6 "All sessions" and Task filter, G5                     | T5                           |
| F3 inspector, ⋯ items, §5.7 navigation                                         | T6                           |
| §5.8 stories, §8 docs pass, mock removal, screenshots                          | T7                           |

Shared files with a sequencing rule: `product.specflow.ui.specification-overview` and
`workflow-execution` (T3 edits the NOW parts, T5 the layout and sections, T6 the inspector; T7 the
pass); the Task Sessions query (T2 / T5, see T2); OpenAPI (regenerate on rebase).

## Points routed back

The closing review passed; these are the planner's remaining notes. Neither blocks a task from
starting.

- **Classification home (T1, T3).** The spec says "one shared function in the Runtime row-attention
  composition", but the Overview classifies in the UI. The plan places the one pure function in
  `@nevo/specflow-contracts` so both consume it (implementation placement, not a new contract). If
  the spec writer prefers another home, only T1's placement and T3's import change.
- **Continuation step name and "Changes requested" beyond the 10 newest results (T3).** Both come
  from the Task's newest item in the workspace `recentResults`, which holds only the 10 newest items
  across the Specification and its Tasks. A continuation Task whose last result is older than those
  10 has no item, so its row cannot name its step, show "Changes requested" or offer View feedback.
  **Routed to spec writer:** state the fallback (for example "Ready for the next step" without View
  feedback) or another existing source. T3 can start; only this fallback copy waits.

No owner decision is open. Nothing on the critical path depends on T2 or on the task-scope issues.

## Coordinator resolutions (2026-12-11)

- **Classification home:** one pure function in `@nevo/specflow-contracts`, imported by the Runtime
  (Specifications list lead item) and the UI (Needs you). T1 places it; T3 imports it.
- **Continuation without a recent result:** when a continuation Task has no item among the
  `recentResults` (older than the newest 10), its Next row reads "Ready for the next step" and shows no
  "Changes requested" mark and no View feedback. The Task screen still shows the full result from its
  own history. No read change.
