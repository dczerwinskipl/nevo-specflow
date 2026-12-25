---
id: ideas.specflow-ui.overview-work-orchestration.design
type: engineering
title: Specification and Task Overview — work orchestration design (mock v4)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, mobile, storybook-mock, design, tasks, sessions]
read_when:
  - implementing the redesigned Specification or Task Overview
  - reviewing the Overview work-orchestration Storybook mock
summary: >
  Design of the redesigned Specification Overview and Task Overview as rendered in the Storybook
  mock (v4): one NOW grammar, the owner decisions of 2026-12-10, the open O4/O5 variants, contract
  gaps and the doc impacts to apply during implementation.
related:
  - ideas.specflow-ui.overview-work-orchestration
  - product.specflow.ui.specification-overview
---

# Specification and Task Overview: work orchestration, design v4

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

This is a proposal (an idea), not a current rule. The owner decisions below are recorded in the
Ideas only. The normative product docs are **not** updated: §9 lists what to update during
implementation.

The disposable Storybook mock rendered the Specification Overview and the Task Overview (focus
view). It was built from real `@nevo/ui` and SpecFlow components with faked Runtime ports, and it
changed no production behaviour. The mock was removed in PR #357 after implementation; the
screenshots below and those of the [visual round](screenshots/visual-round/README.md) are its
record.

How the screenshots were taken:

- Phone shots (under 800 px) use touch emulation (`isMobile`, `hasTouch`), so the coarse-pointer
  44 px rules apply.
- The selection below is at dpr 1. The full dpr 2 matrix stays in the owner's verification folder.

## 0. Owner decisions 2026-12-10

| #          | Decision                                                       | What the mock does                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **O1 = A** | The agent is the primary executor                              | Run with agent is the primary; Start myself is secondary (Task screen and ordinary Spec steps).                                                                                          |
| **O2 = A** | Full grouped Task list on the Spec Overview                    | Only Done starts collapsed.                                                                                                                                                              |
| **O3 = A** | Main + Secondary from **1040 px** of content, 320 px Secondary | The boundary was verified (§4): 1039 gives one column, 1040 gives two, with a hysteresis of 16 px. The same holds with the Workflow panel or Activity history open, and with long names. |
| **O6 = A** | **At most 3 Next suggestions in total**                        | Continuations of started Tasks (after feedback, ready for review) come before fresh starts. "All ready tasks ›" sits on the Next label line.                                             |

Decided afterwards (2026-12-10): **O4 = D** (phase bar, §6; fallback to B without a wait-for-tasks
step) and **O5 = B** (`task.md` is the scope, the summary a short line, §7), with the implementation
consequences recorded in the idea doc (brief and context order, Task creation paths that produce a
title-and-summary `task.md`, and whether an executing agent may change its own scope).

## 1. Changes since v3

| Item                 | Change in v4                                                                                                                                                                                                                                                                                                                                                                                                                      | Evidence                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| O6 total cap         | `nextOf()` orders Next as continuations first, then fresh starts, in plan order. At most 3 are shown in total; "All ready tasks ›" is on the group label line, so the extra line is gone.                                                                                                                                                                                                                                         | `spec-last-completed-manual-other-task` (T-13's Review, a continuation, leads) |
| O3 boundary          | Verified with resize sweeps and shots (§4).                                                                                                                                                                                                                                                                                                                                                                                       | 90–98                                                                          |
| O4 variant D         | New `progressText: 'd'`. The card header is the step title plus "Workflow ›". A phase bar shows Preparation, Execution (highlighted) and Finish. Then a divider, "6 of 16 tasks done" with a large number, "1 in progress", and the Task bar (§6).                                                                                                                                                                                | 76a/b, 77a–c vs 74/74c, 77b                                                    |
| Task scope           | The identity reads: title, then type and key, then a one-line summary, then a "Task scope" row. The row has a document icon, a link-style label, and an edit pencil and chevron on the right. Expanded, it shows task.md as markdown (Scope / Acceptance criteria / Out of scope) with a small "task.md" caption. "Show task.md" and its explanation sentence are gone. The mock asserts nothing about what the agent reads (§7). | 110a/b                                                                         |
| Slimmer NOW          | Changes: <ul><li>"All ready tasks" moved onto the Next label line;</li><li>"N earlier results" moved onto the Last completed label line;</li><li>Last completed links (Open session, View feedback) sit in the row's command slot (beside the row on desktop).</li></ul>Sessions heading at 375 (touch): **v3 1152 → v4 B 1108 / D 1131 px** (baseline 1799). Empty groups never render: 0 empty groups measured in every shot.   | 74c, 76b, `shots.log` `emptyGroups`                                            |
| Last completed       | Shows the latest completed execution across the whole Specification (any Task or the Specification itself), sorted by time. Manual completion is supported: actor "You", no Session link, and View feedback only when a hand-off text exists. New stories cover a manual completion on another Task (T-13, while T-07's agent works) and a Specification-level completion ("Tasks approved").                                     | 100a/b, 101a/b, 102                                                            |
| Sessions not dropped | Sessions shows the newest 4 by activity, with no exclusion for anything NOW links to. Measured in every shot: rendered rows = min(4, total), e.g. "4/7 dom 4".                                                                                                                                                                                                                                                                    | `shots.log` `sessionsShown`                                                    |
| Git repair           | Confirmed: "Commit changes…" opens the real Commit panel directly, which is the place where the files get committed.                                                                                                                                                                                                                                                                                                              | 17d, 18, 19                                                                    |
| Activity history     | The header's history action now opens the real `SpecificationActivityHistory` as the Secondary (empty with the mock fixture), so the boundary could be checked with it open.                                                                                                                                                                                                                                                      | 94, 95, 99                                                                     |
| Removed claim        | The copy "task.md is what the agent reads first" is removed. The Context section no longer says "Always first"; it says "Context paths of this task, in order".                                                                                                                                                                                                                                                                   | 110a, task-*                                                                   |

### Fixes after the v4 review

The independent review of v4 (`review.md`) asked for these before the owner compares D and B:

- **F1, phase bar colours (D).** Done preparation steps are now green, the step the run is in is
  blue, and steps to come use the empty track: the Task bar's colours with the Task bar's
  meanings. The Task bar's darker "ready to start" grey no longer appears in the phase bar.
  I chose the done colour over a separate neutral scale: it keeps one colour language for both
  bars and needs no new token.
- **Progress counts (minors 2 and 3).** B and D now carry the same line beside the count:
  "N in progress · N ready to start" (then "N on hold"), the Task states the bar colours. Next
  keeps counting work items, continuations plus fresh starts, so it never exceeds the two numbers
  together (§5 "Progress counts").
- **Task scope disclosure (minor 4).** The collapsed row uses the in-place disclosure chevron
  (down, turned up while open, as `DisclosureToggle`), no longer the navigation chevron ›.
- **Duplicate primary rule (minor 1).** §5 keeps one copy, with "continuations first".
- **"Always first" in production (minor 5).** See §7: it stays tied to O5.

All screenshots were taken again after these fixes.

## 2. Use cases

| #   | Use case                           | Where it is answered                                                                                                                                   | Stories                                                                                      |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| U1  | **Return after inactivity**        | Spec Overview: identity, then NOW (progress, Needs you / In progress / Next, Last completed), then Sessions                                            | `default`, `spec-continuations`, `spec-several-need-you`                                     |
| U2  | **Resume an ad hoc session**       | Sessions, second in Main, ordered by last activity, open the Session screen                                                                            | `default`                                                                                    |
| U3  | **Start an eligible task or step** | NOW › Next row › Run with agent → real `AgentStartDialog` (missing default model explained) → Starting… → "Creating session…" on the row → In progress | `spec-launch-select-model`, `spec-launching`, `spec-running`, `spec-no-tasks`                |
| U4  | **Task focus and feedback**        | Task Overview: identity + summary + Task scope, the same NOW (Finish review… → `FinishStepDialog`), the Task's Sessions                                | `task-review`, `task-scope-expanded`, `task-finish-changes-requested`, `task-after-feedback` |
| U5  | **Git blocker repair**             | NOW blocker → Commit changes… → the real Commit panel (commit, or the refusal explained in place)                                                      | `spec-git-blocker`, `spec-git-repair`                                                        |
| U6  | **Inspect the workflow**           | "Workflow" in the NOW header → inspector (Secondary on desktop, its own screen with Back on phones)                                                    | `spec-workflow-inspector`, `task-workflow-inspector`                                         |
| U7  | **Decide what needs me**           | Needs you first; its first row holds the primary (except unknown outcome: no primary)                                                                  | `spec-confirm` … `spec-on-hold`, `task-confirm` … `task-on-hold`                             |
| U8  | **What happened last**             | Last completed: the latest completed execution across the Specification, manual completions included                                                   | `spec-last-completed-manual-other-task`, `spec-last-completed-spec-level`                    |

**Changed by the owner on 2026-12-25 (automation, #505)**: with an unknown outcome Check outcome is
the page's primary, as nothing else can go on. This replaces "no primary" in U7 and in the
"unknown outcome" row of the state table below.

Navigation destinations that are no-ops in the mock:

- Open session / Answer the question → the Session screen.
- View feedback → the Task history at that hand-off.
- Review result (Spec row) → the Task page, where Confirm / Reject… decide.
- All ready tasks → the Tasks page filtered to Ready.

## 3. Screens and regions

**Specification Overview:**

1. identity;
2. NOW (progress, work groups, Last completed);
3. Sessions;
4. Tasks (full grouped list, Done collapsed);
5. Secondary: Documents, Documentation, Agent notes, Repository, Details.

**Task Overview:**

1. identity (title, Task · type with its key, one-line summary, Task scope row);
2. the same NOW for this Task;
3. its Sessions (`GET /api/sessions?specId=&taskId=`);
4. Secondary: Depends on, Documents, Context, Notes, Repository.

No new design language, no bands, no empty side columns. NOW is the only place with commands for work.

## 4. Wide and narrow (O3 = A, verified)

The rule: Main + Secondary from **1040 px** of content width. It is measured on the content
container (`useContainerMinWidth(1040, {hysteresis: 16})`). Secondary is 320 px, the gap 48 px.
Below the rule there is one column, capped at `content-standard`.

| Check                                                                               | Result                                                                             |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Growing: content 1037 / 1038 / 1039 / **1040** / 1041                               | 1 / 1 / 1 / **2** / 2 columns                                                      |
| Shrinking from 2 columns: 1039 … **1024** / **1023**                                | stays 2 down to 1024, **1 at 1023** (hysteresis 16)                                |
| Growing again from 1 column: 1029 / 1039 / 1040                                     | 1 / 1 / 2 (no flicker)                                                             |
| Workflow panel open: viewport 1697 / 1698 / 1699 → content 1039.0 / 1039.8 / 1040.5 | 1 / 1 / 2. Shrinking with the panel open: 2 down to 1025, 1 at 1023                |
| Activity history open: same sweep                                                   | identical to the Workflow panel (1 below 1040, 2 from 1040.5)                      |
| Long names at 1039 / 1041 (and 1041 with the panel open)                            | 1 / 2 / 2, no horizontal overflow                                                  |
| Shots                                                                               | 90/91 (1039/1041), 92/93 (Workflow open), 94/95 (history open), 96–98 (long names) |

Other widths:

- 1500 → content 1199, 2 columns.
- 1920 → 1619, 2 columns.
- 1500 with a panel open → 891, 1 column.
- Phones: no overflow at 320, 375 or 768. Coarse pointer in every phone shot; smallest NOW target 44 px.

## 5. NOW anatomy and action hierarchy (one grammar)

```
Waiting for tasks                                   Workflow ›      ← D: step title is the card header
▬▬▬▬▬▬▬▬ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬ ▬                                       (B: "Now" + "Waiting for tasks · Task execution")
Preparation        Execution          Finish
──────────
6 of 16 tasks done                 1 in progress · 3 ready to start
▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬
[blocker note + Commit changes…]                    ← only when the checkout blocks agents
Needs you n                                         ← never rendered when empty
In progress n
  (◌) Task title                                    ← Spec: the Task (opens it); Task: the step
      Implementation · attempt 2 · Agent working · since 3 minutes ago
      ✻ Claude Code · Opus 5.5
                              [Open session] [■ Stop agent]
Next n                                   All ready tasks ›   ← at most 3; continuations first
──────────
Last completed                           N earlier results ⌄
  (✓) Outcome                            Open session › View feedback ›   ← only links that exist
      Subject · step · actor · time · commit
```

An ordinary Specification step (not the wait for Tasks) uses the same frame. It has one Next row
for the step:

- facts "Ready to start · since …";
- the step's purpose;
- Run with agent, plus Start myself.

Last completed follows.

**Commands by state.** "Real action" is the contract, API or code that exists today. "Nav" is
navigation only.

| State                                           | Group       | Facts / detail                                                                                              | Commands (primary first)                                                                                                                       | Real action                                                                                                                                                                                       |
| ----------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner-working                                   | In progress | You're working on it · since …                                                                              | Finish ‹step›…                                                                                                                                 | `actions.finish` → `FinishStepDialog`                                                                                                                                                             |
| agent-working                                   | In progress | Agent working · since … + executor                                                                          | Open session · **Stop agent**                                                                                                                  | Nav · `stopAgentExecution` (direct, no confirmation, as today)                                                                                                                                    |
| stopping                                        | In progress | Stopping… + executor + today's stopping note                                                                | Open session (no Stop)                                                                                                                         | Nav                                                                                                                                                                                               |
| question (agent waits for you)                  | Needs you   | Agent asks you + the question + executor                                                                    | Answer the question · Stop agent                                                                                                               | Nav (today's `waiting.open.question`) · `stopAgentExecution`                                                                                                                                      |
| stopped without a result (was "interrupted")    | Needs you   | Stopped without a result + executor + "Resume agent lets it go on…; Take over to finish the step yourself." | Resume agent · Take over…                                                                                                                      | `startAgentExecution` with `expected` (today's Continue, label "Resume agent") · `takeOverAgentExecution` (`TakeOverDialog`). Both are offered only once the process is proven ended, as today    |
| unknown outcome                                 | Needs you   | Outcome unknown + executor + truthful explanation (today's `agentAttempt.unknown` copy, shortened)          | Check outcome · Open session; **no primary on the page**; other rows of the checkout lose start/finish ("Waits until T-07's outcome is known") | `managedSessionsApi.reconcile` (asks again, saves nothing) · Nav. No workflow action, as `WorkflowNow` (`checkoutHold: agent-outcome-unknown`) and `AgentAttemptNow` (`unknown`) do today         |
| awaiting confirmation                           | Needs you   | Result waits for your confirmation + executor + the proposed result                                         | **Task:** Confirm · Reject… **Spec row:** Review result                                                                                        | `confirmResult` / `rejectResult` (attention actions `confirm-result` / `reject-result`). The Spec row navigates to the Task, as `confirm-result` does on today's Overview (`attentionEntries.ts`) |
| on hold                                         | Needs you   | On hold + the reason (escalation feedback)                                                                  | Resume task · Cancel task…                                                                                                                     | `resume-task` / `cancel-task` (`on-hold-blocking` item: `action` / `secondaryAction`; `PUT …/tasks/:taskId/status` `ready` / `cancelled`). Today's label "Resume" becomes "Resume task" on a row  |
| ready / ready-after-feedback / ready-for-review | Next        | Ready to start / Changes requested / Ready for review                                                       | Run with agent (Task screen also: Start myself)                                                                                                | agent start (`startAgentExecution` via `AgentStartDialog`) · `actions.start`                                                                                                                      |
| done                                            | — (no row)  | —                                                                                                           | none: the result is the first Last completed row                                                                                               | —                                                                                                                                                                                                 |

**Primary rule (both screens):**

1. None while the page is stale, or while any agent outcome is unknown.
2. Otherwise, the first Needs you row.
3. Otherwise, the checkout blocker's Commit changes….
4. Otherwise, the first In progress row with a command.
5. Otherwise, the first Next row (continuations first).

**Other rules:**

- At most one filled button on the page. With the blocker shown, the Repository block's Commit is secondary.
- **Stale page:** every command that changes state (everything in the "Real action" column except navigation) is disabled in place, the reason is in the page notice, and Retry reads the page again. Navigation stays live.
- **Launch pending:** the row's "Creating session…" with a disabled "Starting…" follows the in-flight start (armed → settled/released), not the dialog.
- **Progress counts (B and D, the same rule):** the line beside "6 of 16 tasks done" names the Task states the bar colours, in the bar's order: "N in progress · N ready to start", then "N on hold". It counts Tasks. The Next group counts work items: continuations of in-progress Tasks (ready for review, changes requested) plus fresh starts. Next is therefore never more than the two numbers together, and both stay visible. In `spec-continuations` the line reads "2 in progress · 3 ready to start" and Next reads 5. D's right-hand text is this same line; it no longer swaps "ready to start" for "in progress".
- **Last completed:**
  - It shows the latest completed execution of the whole Specification (Tasks and the Specification).
  - A result that still waits for confirmation never appears here.
  - A manual completion shows actor "You", has no Session link, and offers View feedback only when a hand-off text exists.
  - On the Task screen it is filtered to that Task.
- **Sessions:** the collection never drops a Session because NOW or Last completed links to it.

## 6. O4 progress: D vs B (open; recommendation)

Variant **B** (v3 default):

- the "Now" section header (with Workflow);
- "Waiting for tasks · Task execution";
- the Task bar ("6 of 16 tasks done", "1 in progress · 3 ready to start" on the right).

Variant **D** (owner's proposal):

1. The card header is the step title, "Waiting for tasks", with "Workflow ›" on the right.
2. A compact workflow bar:
   - each preparation step is a short segment, green once done;
   - the execution phase is one wide blue segment (the step the run is in);
   - each finish step is a short segment in the empty-track colour until it starts.

   The colours are the Task bar's, with the Task bar's meanings: green done, blue current or in
   progress, empty track still to come. The Task bar's darker "ready to start" grey never appears
   in the phase bar (review F1).

3. Labels under the bar: Preparation (left), **Execution / Realizacja** (centred, highlighted) and Finish (right).
4. A divider, then "**6** of 16 tasks done" (large number), the progress counts right-aligned ("1 in progress · 3 ready to start", §5), and the Task bar.

**Phases come from workflow semantics,** not from names or indexes:

- the execution phase is the wait step that waits for the Tasks (`kind: wait`, trigger `tasks-finished`);
- the steps before it are Preparation;
- the steps after it are Finish.

Segment widths are emphasis only, not effort estimates. Today's projection `outline` names only
`stepCount` and `tasksStep` (the first step that produces tasks, which is not the wait step). D
therefore needs the workflow definition read with step kinds (gap G3).

|                                     | B            | D                                                                         |
| ----------------------------------- | ------------ | ------------------------------------------------------------------------- |
| 375 (EN, touch): Sessions heading y | **1108 px**  | **1131 px** (+23)                                                         |
| 375 (PL)                            | 1126 px      | 1147 px (+21); the longer Polish counts line wraps once; phase labels fit |
| 1500: NOW height                    | 503 px       | 514 px (+11); the phase bar replaces the "Now" title row                  |
| Shots                               | 74, 74c, 77b | 76a, 76b, 77a, 77c                                                        |

**Recommendation: D.** For 23 px on a phone, D answers "where in the whole flow are we" truthfully:

- the run is past preparation;
- Execution is the long middle;
- a short finish follows.

It does this without a step count that reads as "almost done" (the reason A was rejected) and
without repeating the step track (C's cost). It also merges the "Now" title into the step title,
which B cannot do without losing its anchor.

Conditions for D:

- The phases come from the definition read (G3), never from step names.
- On a workflow without a wait-for-tasks step, the bar falls back to B's phase-less header.
- A Specification at an ordinary step shows the same bar with Preparation highlighted (not rendered in v4).

## 7. Task scope (owner's direction; O5 analysis pending)

Rendered (`task-review` collapsed, `task-scope-expanded`):

1. Title.
2. Task · type, with its key.
3. Summary: one short line (`task.yaml`).
4. A "Task scope" row: document icon, link-style label, edit pencil and a disclosure chevron (down; up while open) on the right. The row expands in place to task.md rendered as markdown (Scope / Acceptance criteria / Out of scope), with a small "task.md" caption.

The mock claims nothing about agent behaviour.

**"Always first" in production is tied to O5.** Production still labels task.md "Always first" in
the Task Context section (`en.json` `alwaysFirst`), although an explicit context list can omit
task.md. Only the mock dropped the label (§1 "Removed claim"). Settle the production label
together with O5 and G7: keep it only if implementation makes task.md always first.

**Dependency, not current fact:** the direction needs the brief and the context to treat task.md
as the scope, and today they do not:

- today the brief pastes the title, the type and the full summary;
- task.md is only a context path, and first only under the default context.

Implementation must therefore change the brief to name task.md as the Task's scope, and keep
task.md always first in a Task's context. It must also settle O5 (which of summary and task.md is
authoritative, and who edits it when).

## 8. Story ids

New in v4:

- `spec-progress-phase-bar`, `spec-progress-phase-bar-polish`, `spec-progress-phase-only-polish` (O4 D vs B);
- `spec-last-completed-manual-other-task`, `spec-last-completed-spec-level`, `task-manual-other-task` (Last completed);
- `spec-history-open`, `spec-long-names-workflow-open` (O3 with panels);
- `task-scope-expanded`.

Changed behaviour, same id:

- Every story with Next rows (O6 ordering, cap 3 in total, link on the label line).
- Every story with Last completed (label-line toggle, links in the row slot, sorted across the Specification).
- All `task-*` (identity with the Task scope row).

Other stories from v3 are kept: the default story, every `spec-*` and `task-*` scenario, the
attention states, the launch flow, the git blocker and repair, stale, sessions failed, no tasks,
the inspectors, and the baselines.

## 9. Contract gaps and doc impacts

Frontend only:

- **F1** NOW grouping, the O6 order and cap, and the primary rule over the work rows.
- **F2** Task-scoped Sessions via `GET /api/sessions?specId=&taskId=`.
- **F3** The Workflow inspector and Activity history as their own screen on phones (stacked Secondary push).
- **F4** One NOW row / Last completed component for `TaskNow`, `NowBlock` and the Specification Now.
- **F5** The launch row's pending state follows the start mutation.
- **F6** A stale page disables state-changing commands.
- **F7** `RepositoryBlock` gets a `commitEmphasis` prop (secondary while NOW carries the checkout blocker).
- **F8** `TaskProgress` shows "N in progress · N ready to start" beside the count (B and D, §5 "Progress counts"); today it shows only "ready to start".

Engine / Runtime / API:

- **G1** **Last completed executions** per Specification: one aggregated, time-ordered read across the Tasks and the Specification. It covers manual completions (actor person, optional hand-off ref, no Session) and never includes results that wait for confirmation.
- **G2** **Work rows with commands**, one per started or ready Task: state, detail, executor, and the availability of today's actions (§5 "Real action"). Ready Tasks come with a continuation flag for the O6 order, plus a total. Missing actions are not rendered as buttons:
  - G2a: answering a question from the Overview;
  - G2b: provider-neutral resume (#218);
  - G2c: deciding an unknown outcome;
  - G2d: bulk Stop.
- **G3** **Workflow definition read** with step kinds (wait step and trigger), transitions and the visited path. O4 D needs it.
- **G4** Checkout blocker fact (files) for agent starts.
- **G5** Ad hoc Session → Task association.
- **G6** Last-meaningful-activity ordering for Sessions.
- **G7** Task scope authority (O5), including the brief/context change in §7.
- **G8** Launch progress stages.
- **G9** Checkout hold per row (unknown outcome).

Doc impacts, **to update during implementation** (the normative docs are not changed by this idea):

- `docs/product/specflow/ui/specification-overview.md`:
  - Main + Secondary from 1040 px content with a 320 px Secondary (O3 = A), replacing 1408;
  - Sessions before Tasks;
  - NOW work groups with at most 3 Next (O6 = A);
  - Last completed;
  - the stale state;
  - the O4 progress form once decided.
- `docs/product/specflow/ui/interaction-model.md`:
  - the Task Back goes to its origin, and the breadcrumb names the same parent;
  - Stop stays with the attempt;
  - a disabled primary is never filled.
- Task page docs:
  - the shared row grammar;
  - manual start secondary (O1 = A);
  - the Task scope row (after O5);
  - "Resume task" on an on-hold row.
- Brief and context docs: task.md as the Task's scope and first in its context (§7, after O5).

## 10. Implementation notes, and what was not rendered

- **One grammar:** `TaskNow`, `NowBlock` and the Specification Now compose the same row, the same
  Last completed block and the same primary rule. `NowExecutor`'s content moves into the row: the
  executor line, and Stop beside the attempt's Open session (owner review 2026-11-27).
- **Mock-only stand-ins:**
  - `QuietCommit`: class swap on the Repository Commit, standing in for F7.
  - The `SpecificationActivityHistory` fixture has no events.
  - The navigation destinations are no-ops.
- **Touch:** `pointer-coarse:min-h-11` on mock elements. DS `Button size="sm"` and `TextAction` need
  the same coarse-pointer minimum in production.
- **Slimming not taken:**
  - 2 Next rows on phones (O6 decided 3).
  - Putting each Next command beside its title on phones: at 343 px the title wraps to 3–4 lines, so the row gets taller.
  - Hiding per-row Run with agent on phones would drop a function.
- **Not rendered:**
  - launch progress stages;
  - the Take over / Reject dialogs (they exist today);
  - desktop Back/breadcrumb;
  - a closed Specification;
  - D on an ordinary step;
  - Polish workflow step names (workflow data).

## 11. Screenshots (dpr 1)

|                                                     |                                                                                                                 |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Spec default, 375 (touch) / 1500                    | [01](screenshots/01-spec-default-375.png) · [02](screenshots/02-spec-default-1500.png)                          |
| Task, 375 / 1500                                    | [03](screenshots/03-task-375.png) · [04](screenshots/04-task-1500.png)                                          |
| Task scope expanded                                 | [05](screenshots/05-task-scope-expanded-1500.png)                                                               |
| O4 D vs B, 1500                                     | [06 D](screenshots/06-o4-d-phase-bar-1500.png) · [07 B](screenshots/07-o4-b-phase-only-1500.png)                |
| O4 D vs B, 375 Polish                               | [08 D](screenshots/08-o4-d-phase-bar-375-pl.png) · [09 B](screenshots/09-o4-b-phase-only-375-pl.png)            |
| O3 boundary: content 1039 / 1041                    | [10](screenshots/10-breakpoint-content-1039.png) · [11](screenshots/11-breakpoint-content-1041.png)             |
| Attention: unknown outcome; running with Stop agent | [12](screenshots/12-attention-unknown-outcome-1500.png) · [13](screenshots/13-task-running-stop-agent-1500.png) |
| Git blocker → Commit panel                          | [14](screenshots/14-git-blocker-1500.png) · [15](screenshots/15-git-blocker-commit-panel-375.png)               |
| Stale page                                          | [16](screenshots/16-stale-1500.png)                                                                             |
| No tasks yet (ordinary step), 375                   | [17](screenshots/17-no-tasks-375.png)                                                                           |
| Workflow inspector                                  | [18](screenshots/18-workflow-inspector-1500.png)                                                                |
| Last completed: manual completion on another Task   | [19](screenshots/19-last-completed-manual-other-task-1500.png)                                                  |
