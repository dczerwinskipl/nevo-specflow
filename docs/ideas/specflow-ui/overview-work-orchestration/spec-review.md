---
id: ideas.specflow-ui.overview-work-orchestration.spec-review
type: engineering
title: Specification and Task Overview redesign — independent review of the implementation specification
status: draft
scope: specflow
areas: [ui, workflow, ai]
tags: [overview, now, tasks, sessions, task-md, specification, review]
read_when:
  - revising the Overview redesign implementation specification
  - planning tasks from the Overview redesign implementation specification
summary: >
  Independent review of the Overview redesign implementation specification against the owner
  decisions, the accepted design, the UX review handoff, the task-scope analysis and the code.
  Verdict: changes-required (six material findings, all fixable in the spec without the owner), and
  the six owner questions are still open. Includes corrections to Q1–Q6.
related:
  - ideas.specflow-ui.overview-work-orchestration.implementation-spec
  - ideas.specflow-ui.overview-work-orchestration
  - ideas.specflow-ui.overview-work-orchestration.design
  - ideas.specflow-ui.overview-work-orchestration.review
  - ideas.specflow-ui.overview-work-orchestration.task-scope
---

# Overview redesign: independent review of the implementation specification

Profile: `nevo-agents:reviewer`. The reviewer did not write the spec. Reviewed:
[implementation-spec.md](implementation-spec.md) at `39a0bfc9f`. Inputs: the idea's owner
decisions (2026-12-10) and §5 and §8, [design.md](design.md), [review.md](review.md) (handoff
items), [task-scope-analysis.md](task-scope-analysis.md), and the code in Engine, Runtime,
contracts and UI. This is a review of an idea document, not a product rule.

## Verdict

**changes-required.** The spec is accurate on most of its capability map. It respects the owner
decisions: agent primary; full list with Done collapsed; 1040/320 with hysteresis; at most 3 Next
in total, continuations first; empty groups hidden; Sessions not filtered; Last completed across the
Specification, manual work included; phase bar D with fallback; task.md as the scope with both
safeguards. Six material findings need spec changes before task planning. None needs the owner.
Q1–Q6 stay owner decisions. Corrections to their framing are at the end.

Verification: documentation review only. No code was changed and no tests were run. `pnpm docs:check`
was run on this file (see the end).

## What was verified and holds

Each item was checked against the code.

- **G1:** per-subject history, max 200 (`specflow-engine/src/workflow/agent/history/workflow.ts:84,98-110`).
  `readExecution` reads one snapshot (`operations/execution-read.ts:153-187`). Attempt records have
  `sequence`, `actor`, `finishedBy`, `outcome` and `confirmation` (`packages/workflow/src/execution/run.ts:42-125`).
- **Rejection is a return hand-off** (`packages/workflow/src/execution/replay.ts:412-414`). So B2's
  `changes-requested` reason also covers a rejected result.
- **G2:** the `activeWorks` states and `activityAt` (`specflow-contracts/src/specs/workspace/index.ts:216-274`).
  `facts.startable` (`execution-read.ts:126`). The Runtime judgement inputs (`agent-execution/step-execution/operation.ts:502-565`).
  The `withRuntimeReasons` order (`availability.ts:132-187`).
- **G3:** the outline has only `stepCount/current/next/tasksStep` (`specflow-contracts/src/workflow/projection.ts:1293-1314`).
  A wait step has exactly one `tasks-finished` transition (`definitions/workflow-rules.ts:64-92`).
- **G4, G5, G8:** `waits.runWithAgent` (`checkout-git.ts`). `taskIds` on create (`sessions/associations.ts:32-34`).
  `agentStartProgress.ts` exists.
- **G6:** `emit` moves `updatedAt` on every non-telemetry kind (`sessions/persistence/worker.ts:201-208`),
  including `session` changes (rename, archive, unarchive: `session-management.ts:104-113`). The list
  orders by `created_seq` (`catalogue.ts:121-150`).
- **G7:** the brief inlines the summary only (`agent-execution/brief/render.ts:999-1008`). An
  explicit context is used as is (`task-policy.ts:45-52`). A Task-subject attempt holds
  `documents.save` and `documents.classify` on its own Task (`agent/scope/scope.ts:101-109`, `:205-213`).
- **Breakpoint, Back, Done collapsed:** 1408 and hysteresis 16 (`features/specs/workspace/WorkView.tsx:20-25`).
  Back always goes to Tasks (`tasks/routes.tsx:94-95`). `done.collapsed: true` (`default-grouping.ts:141-146`).
- **Task id order:** `board.ts:85-89`.
- **Main document id is a constant** (`TASK_MAIN_DOCUMENT`, `tasks/resource/codec.ts:147,243`), and
  the broker passes one `documentId` per save and classify (`broker/dispatch.ts:330-362`). So a
  pure check in `admitAgentOperation` on `(scope.taskId, documentId === TASK_MAIN_DOCUMENT.id)` is
  feasible.
- **Out-of-scope list:** honoured. G2a–G2d stay navigation only. Two items go beyond the accepted
  design and are owner-gated: Q6 (a) (see the Q6 correction) and the New task dialog field R5 (ii), gated by Q4.
- **One PR with five review units:** coherent with the owner's one-PR rule. U2 is correctly marked
  as the only independent unit.

## Material findings

### M1. B1 adds an unbudgeted second poll and a known inconsistency, though the workspace already has the data

- **Evidence:**
  - The Overview re-reads the workspace and the Specification's workflow every 10 s
    (`docs/product/specflow/ui/specification-overview.md:110-113`).
  - The workspace `tasks` contribution already holds the one Engine reading, `tasks: 'all'`
    (`specflow-runtime/src/features/tasks/workspace/engine-contribution.ts:131-201`). That reading
    has every run of the snapshot (`execution-read.ts:160-175`).
  - B1 instead adds `GET .../workflow/results`. That is a second `store.read` of the same
    Specification for each refresh. §4 B1 and §12 R2 accept that the two reads disagree for one
    refresh.
  - §5.5 also adds `GET /api/specs/:specId/tasks` to the Overview (same component, same data),
    plus the per-Task Sessions list on the Task screen. No refresh policy is stated for any of
    them. §12 R1 covers only B2.
- **Impact:**
  - Unspecified refresh cost on the 10 s path.
  - Last completed can lag behind NOW after a confirmation: NOW drops the pending row while Last
    completed does not show the result yet.
  - Implementers will choose their own polling.
- **Fix:**
  - Put the Specification-wide recent results into the workspace `tasks` section (for example
    `recentResults: { items ≤ 10, hasMore }`), composed by the same Engine function from the
    reading the section already holds. That costs no extra read and removes R2.
  - Keep a route only for the Task screen (`?taskId`), or add it to the Task read.
  - Add a short "Overview refresh budget" to §4 or §12. Name every read the Overview and the Task
    screen make (workspace, workflow actions, git, Tasks list, results, Sessions), say which ones
    poll at 10 s and which refetch on focus or when the workspace changes, and give the number of
    Engine snapshot reads per refresh. Add a test that guards this number, like the #333 guard.

### M2. B4 changes more than Session order, and two of its claims do not hold as written

- **Evidence:**
  - The workspace `sessions` scan also produces `sessionStarts`, the Activity history's "Session
    started" events, "bounded by the same 100 rows"
    (`session-associations/workspace/contribution.ts:271-360`; `specs/workspace/activity.ts:24-25,48-63`).
    If that scan is re-ordered by `activity_at`, then with more than 100 Sessions the history lists
    the 100 most active Sessions instead of the 100 newest.
  - Under a `specId` filter, the list joins `session_associations` and orders by `a.created_seq`
    (`catalogue.ts:121-150`). The index exists for that reason: `session_associations_spec(spec, created_seq)`
    (`schema.ts:76`). An index on a new `sessions.activity_at` column cannot serve an
    association-scoped order. That needs a copy of the value in `session_associations`, written in
    the same transaction, or an explicit acceptance of a sort over all of the Specification's
    Sessions on every 10 s refresh.
  - `SessionListPage` has `items` and `nextCursor`, and no `hasMore` (`http/list.ts:244`;
    `specflow-contracts/src/sessions/list.ts:102`). B4's "one bounded page with `hasMore`" is a new
    contract field that the spec does not name.
  - The list authorizes after the scan, with a budget of 500 rows (`http/list.ts:182-196`). The
    activity page is exact only among the first 501 rows by activity.
- **Fix:**
  - Choose and state the storage: copy `activity_at` into `session_associations` (recommended,
    because it is symmetrical with `a.created_seq`), or accept the bounded sort and say why.
  - Keep `sessionStarts` on created order. Either run a second, cheap created-order scan, or
    document the change to the Activity history and add it to §8.
  - Name `hasMore` on `SessionListPage`, used only with `order=activity`, in the contract and in
    `reference.api.sessions`.

### M3. The Specification's own step states are missing from the UI acceptance

- **Evidence:**
  - §5.3 and §5.4 give row sources only for Tasks (`activeWorks`, `nextWork`, Task projection). For
    an ordinary Specification step there is only "one Next row … Ready to start".
  - Before Tasks exist and during acceptance, the Specification's own attempt goes through the
    same states: agent working or stopping, question, awaiting confirmation, interrupted, unknown
    outcome, owner working, attempt commit pending or failed. Today `SpecificationNow` renders
    them from the Specification projection (`agentAttempt`, `actions`, `attemptCommit`).
  - `activeWorks` does not hold the Specification's attempt. It is a separate attention item
    (`specificationAttemptAttentionOf`, `engine-contribution.ts:153-160`).
  - Design §5 shows only the ready case of an ordinary step. The idea §5 matrix applies to both
    subjects.
- **Impact:** the most common states before Tasks exist have no acceptance, no named source and no
  stories.
- **Fix:**
  - Add to §5.3: "On an ordinary step and on acceptance, the Specification's NOW rows come from the
    Specification projection, with the same row function and commands as the Task screen's step
    rows."
  - Add the Specification column to §5.4: sources `agentAttempt`, `actions.finish/confirm/reject`,
    `attemptCommit`, `checkoutHold`.
  - Require stories for each state on an ordinary step.

### M4. The task.md enforcement claim is stronger than the code supports

- **Evidence:**
  - §6 R4 says "the CLI/broker save path is the only way an agent can change task.md, and one
    Engine check there is reliable". The direct file edit is refused only by
    `assertFinishAttribution` (`agent/boundary/attribution.ts:320-385`). That check runs only on an
    **agent finish** (`agent/boundary/index.ts:206,241`).
  - An agent that writes task.md directly and does not finish leaves the edit in the checkout. That
    happens when it is stopped, interrupted or has an unknown outcome. From there the edit can
    reach a commit through Take over and the owner's finish, or through the owner's Commit panel.
    Neither path runs the attribution check.
  - The check in `admitAgentOperation` is reliable for the broker path. Its target id is a
    constant, and there is one id per frame.
- **Impact:** with Q3 = a, "cannot change its own acceptance criteria" holds for what the agent's
  attempt records. It does not hold for bytes the owner may later commit without noticing.
- **Fix:**
  - Restate R4: the broker refusal plus the finish-time attribution make every agent-recorded
    change to task.md impossible. A direct edit left by an attempt that did not finish is visible
    and needs the owner to act.
  - Then pick one prevention, without recovery code. Recommended: the Task scope row and the Commit
    panel flag a task.md whose bytes are not the Engine's latest post-image ("changed outside
    SpecFlow"). This fact is already computed for attribution as `isEngineAttributed`
    (`attribution.ts:100-106`).
  - Alternatively, Take over refuses while the Task's task.md is dirty past the Engine.
  - Add an acceptance test for the path "stopped attempt edited task.md → Take over".
  - The spec should also state its assumption that agents do not call the Runtime's owner HTTP API
    directly. Under auth `none` that is the owner's responsibility, and it is not a SpecFlow
    guarantee.

### M5. The coarse-pointer change is framed against the existing design-system rule

- **Evidence:**
  - The current DS rule says every interactive target is at least 44 px on coarse pointers "by
    **expanding the hit area, not the visual** … control heights … are never enlarged for touch"
    (`docs/design-system/implementation/react/component-guidelines.md:186-198`, with the
    `hitAreaClassName` / `hitAreaBlockClassName` recipes).
  - `Button size="sm"` has no hit-area recipe (`packages/nevo-ui/src/components/actions/Button/Button.tsx:22,74-80`).
    That is a defect against a current rule.
  - The spec's R6 says the change "enlarges every `Button size="sm"` and `TextAction` … may shift
    layouts". The mock used `pointer-coarse:min-h-11`, which enlarges the visual. Following that
    breaks the DS rule and causes app-wide layout shifts (memory: no unrequested layout changes).
  - `TextAction` is in `packages/specflow-ui/src/shared/actions/TextAction.tsx`, not in `@nevo/ui`
    as §3.2 says.
- **Fix:**
  - Rewrite the item as "apply the existing hit-area recipe to `Button size="sm"` (`@nevo/ui`)
    and `TextAction` (specflow-ui `shared/actions`). Visual sizes are unchanged."
  - Change R6 to the real risk: hit areas of neighbouring compact controls overlapping on touch.
    Check them at 375 with touch emulation.
  - The DS doc does not change, because it already holds the rule. Only the component docs, if
    they list the recipe.

### M6. NOW's primary action, ordering and stale trigger are not deterministic as written

- **Evidence:**
  - **The order of Needs you and In progress is not defined.**
    - Needs you merges `activeWorks` rows that need the owner with attention items (on hold,
      escalated, and per Q2 more).
    - The primary is "the first Needs you row's first command" (§5.4), so the order decides the
      primary.
    - Today `activeWorks` is ordered "need the owner first, then most recent activity"
      (`specification-overview.md:93`). The attention items have the Engine's order.
  - **Bounds:**
    - Today's In progress list shows 4 rows, then "Show N more (k need you)" (`specification-overview.md:106-107`).
    - The idea requires a "bounded expansion; do not cap away important states" (§3).
    - The spec silently removes the bound (the mock renders every row).
  - **Primary fallback:**
    - Rule 5 is "the first Next row". A Specification Next row whose agent is unavailable has no
      command under SD5.
    - "A disabled primary is never filled" does not say whether the primary moves on to the next
      candidate.
  - **Stale trigger:**
    - §5.6 says stale means "the latest refresh … failed".
    - The current rule says quiet reads show "Showing previously loaded data" only after two
      failures in a row (`specification-overview.md:114-116`).
    - Disabling every state-changing command after one transient failure of a 10 s poll makes the
      controls flicker. It also changes a current rule without saying so (normative-language: a
      draft must not override a current doc silently).
- **Fix:**
  - Define the merge order: `activeWorks` that need the owner first (their existing order), then
    attention rows (Engine order). In progress follows the `activeWorks` order.
  - Decide the bound: Needs you is never capped. In progress keeps today's 4 + "Show N more".
  - Make rule 5 "the first Next row with an available command", and state that an unavailable
    candidate passes the primary to the next one.
  - Make stale the existing threshold: two quiet failures in a row, or a failed explicit Refresh.

## Minor findings

- **m1. The Q1 (a) wording is inaccurate.**
  - The Tasks page orders rows inside a group by importance first, then by id (`importance.ts:44-52`,
    `board.ts:94-97`). For ready Tasks that is in practice id order.
  - Fix: say "the Ready group's order on the Tasks page (`byImportance`, then id)", and reuse that
    comparator so the two are identical by construction.
- **m2. SD1 is acceptable but is semantics the owner sees.**
  - A rejected result is a finished execution whose step did not complete. The row must read as
    "Rejected by you" with the feedback, never with a completed or done mark.
  - The same rejection also appears in Next as "Changes requested · View feedback". Accept this
    duplication explicitly.
  - Mention SD1 in the owner summary as reversible. It does not need a question.
- **m3. SD5 does not say where non-checkout causes appear.**
  - Fix: show shared causes (agent limit, provider not ready, sessions disabled) once in NOW, as
    for checkout causes. Show per-row text only for row-specific holds ("Waits until …").
- **m4. B1 `tone` duplicates a UI rule.**
  - `isFailResult` is the single presentation rule (`specflow-ui/src/features/tasks/execution/presentation.ts:108-115`).
  - Fix: return `result` only. Drop `tone`.
- **m5. B3b creates a second Task definition shape.**
  - The Task read already has the definition's steps and transitions (`specflow-contracts/src/tasks/task-read.ts:231-237`).
  - Fix: one shape. Either the new route serves both inspectors and the Task screen stops reading
    `sections.work.definition` for the inspector, or the Task read gains `kind`, `purpose` and
    `executors`.
- **m6. Two link destinations do not exist.**
  - "View feedback … at that hand-off": there is no history anchor. `FeedbackView` opens in the
    Secondary stack (`tasks/execution/feedback/feedbackStack.tsx:123`).
  - Specification-wide `hasMore` "links the history": there is no history across subjects.
  - Fix: name the existing target (`FeedbackView` for that subject in the Secondary), and on the
    Specification drop the `hasMore` link or link to each row's subject history.
- **m7. B4 also moves on writes that are not interaction.**
  - `turn` emits also come from Runtime-restart recovery of unsettled Turns (`worker.ts:540-586`)
    and from Stop (`cancelling`, `worker.ts:1236-1247`). Both are acceptable as activity, but list
    them in §7 so "meaningful activity" is defined by the writes, not by the change kinds.
- **m8. §6 R4 and §12 R4 overstate the gate consequence.**
  - An exit gate with `requiredSections` on the `task` document (`workflow-definition-files.ts:120-140`)
    stays satisfiable when task.md already has those sections, for example written at breakdown.
    It is unsatisfiable only when the agent is expected to add them.
- **m9. Document list and paths.**
  - Add `product.specflow.ui.specs-overview`: its list row leads with the first Requires attention
    item's action, which Q2 changes. Add the Activity history doc if M2 keeps the change.
  - Correct the paths: `sessionStepState.ts` is in `features/tasks/contributions/session-conversation/`,
    and `TextAction` is in specflow-ui `shared/actions`.
- **m10. Ownership of `SectionAddButton`.**
  - It is in `features/tasks/authoring/`. The shared header uses it in Sessions, Documents, Notes
    and the Overview Tasks.
  - Fix: say where the shared header and add control move (specflow-ui `shared/`, per
    `engineering.shared.code-organization`).
- **m11. §5.4 omits two §5 facts.**
  - Confirmation required should show "the next transition", the proposed step or result.
  - Interrupted should show its "known cause".
  - Fix: add both to the content column, from the existing `agentAttempt` facts.

## SD1–SD6: owner decisions in disguise?

| SD  | Assessment                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------- |
| SD1 | Evidence decision, acceptable. The wording rule is in m2. Mention it to the owner, no question needed.                           |
| SD2 | Fine. It follows O5 ("one line") and the "never silently truncate" practice. The 4000-character limit is the status quo.         |
| SD3 | Fine. The mock keeps the row, and the owner accepted the mock.                                                                   |
| SD4 | This is an owner decision (O5), restated. Move it to §2 "Decided inputs".                                                        |
| SD5 | Fine as direction. Its placement is incomplete (m3), and the primary fallback depends on it (M6).                                |
| SD6 | Fine. "Done" by declared position is the outline's existing semantics, and R5 states the branching limit. It is not owner-level. |

## Owner questions: corrections

- **Q1 (plan order): a genuine owner question.**
  - "Plan order" is the owner's own wording in idea §3, and no stored order exists.
  - Correct (a) as in m1.
  - Note that both Task workflow transitions to the next step use `continuation: auto`
    (`.nevo/definitions/workflow/task-standard.yaml:21,40`). Continuations therefore reach Next
    mainly when the automatic start was refused. The ordering affects mostly fresh starts.
  - The recommendation (a) is sound.
- **Q2 (Requires attention): genuine.**
  - Idea §4 leaves it to the owner ("keep distinct surface only if it has a demonstrated purpose").
  - Add to (a): the Specifications list row keeps leading with the first attention item's action,
    so its order must stay the same as Needs you's (M6).
  - Add to (a): the permission and read-failure distinctions (R8) need a story for each item kind.
  - The recommendation (a) is sound.
- **Q3 (agent writes to task.md): genuine.**
  - The owner explicitly asked the plan to decide.
  - **Drop or mark (c):** it detects but does not prevent, so it does not meet the owner's stated
    constraint "must not be able to change its own acceptance criteria".
  - Say that the rule covers review attempts too, not only implementers.
  - State the remaining direct-edit path and how it is handled (M4).
  - The recommendation (a) is sound.
- **Q4 (creation paths): genuine.**
  - Add to (a) that it also binds the owner when they do a produces-tasks step by hand with
    `finish --tasks-file`: they must write each draft's task.md first.
  - The recommendation (a) is sound.
- **Q5 (activity order extent): genuine.**
  - It narrows the idea's explicit "design stable keyset/cursor behavior under mutable activity".
  - Add the consequence for the Activity history's "Session started" events (M2) to every option.
  - The recommendation (a) is sound.
- **Q6 (Task "All sessions"): marginal as an owner question.**
  - Option (a) adds a Task filter to the Sessions page. The accepted design has no such filter.
  - Add option (d): show "All sessions" only when the Task section has `hasMore`, and then open
    (a).
  - With 10 rows by activity, a Task seldom overflows. Recommend (d), or (c) if the owner wants no
    new Sessions-page UI.
- **Missing owner question:** none. The M1–M6 decisions follow from evidence and current rules.

## Checks

| Check                                            | Result                                              |
| ------------------------------------------------ | --------------------------------------------------- |
| `pnpm docs:check --write` then `pnpm docs:check` | passed (309 documents, corpus valid, index current) |
| Code tests                                       | not run (documentation review; no code changed)     |

## Re-check (revision `1cc497a3f`)

This was a closing-gate re-check: only blockers and material findings count. I checked each
"Changes after review" item against the revised spec and spot-checked the new claims in the code.

**Resolved, and consistent with the code:**

- **M1:**
  - `recentResults` can be built from the reading the `tasks` section already holds. The
    inspection carries the Specification's run and every Task's run (`ExecutionInspection.specification.record.run`,
    `tasks[].record.run`: `specflow-engine/src/workflow/operations/inspect.ts:18-31`;
    `state/model.ts:114-121,152-157`).
  - The refresh budget's cadences match the code: the git read every 20 s
    (`useCheckoutGitState.ts:9`), and the workspace and workflow reads every 10 s.
- **M2:**
  - The `session_associations(spec, activity_at, created_seq)` copy mirrors `a.created_seq`.
  - `sessionStarts` keeps created order through a separate scan.
  - `SessionListPage.hasMore` and the 500-row budget are named.
- **M3:** the Specification-step column and the shared row function are in place, and §5.8 requires
  stories for each state.
- **M4:**
  - R4 states the direct-edit path through Take over and the Commit panel.
  - The flag reuses `isEngineAttributed`, and a Take over refusal is added with its test.
  - The HTTP assumption is stated.
- **M5:** the touch item is now the hit-area recipe, and `TextAction`'s location is correct.
- **M6:**
  - The Needs you and In progress order matches `orderActiveWorks`: need the owner first, then
    activity, then Task id (`specflow-runtime/src/features/specs/workspace/active-works.ts:60-73`).
  - In progress keeps today's 4 + "Show N more".
  - The primary passes on to the next candidate when one has no available command.
  - Stale is the documented two-failures threshold (`specification-overview.md:114-116`).
- **Minors m1–m11, SD4 and Q1–Q6** were reframed as asked.

### R1 (material): the Overview's full Task list would go stale

- **Evidence:**
  - §4.6 refetches `GET /api/specs/:specId/tasks` only on mount, on focus, and "when the workspace
    `revision` or the `tasks` progress counts change".
  - The workspace `revision` is the manifest's `sourceRevision` only. Its contract says it "does
    not change when … Task progress … change" (`specflow-contracts/src/specs/workspace/index.ts:343-347`).
  - The progress counts (`completed/total/cancelled/ended/onHold`) do not change when a Task moves
    between Ready, In progress or Needs attention, gains or loses its attention mark, or changes
    its title.
- **Impact:**
  - On an open Overview, the Tasks section keeps showing a started Task under Ready, or a finished
    review without its mark, until focus. Meanwhile NOW, read from the polled workspace, shows the
    new state.
  - The screen contradicts itself.
- **Fix:** one sentence in §4.6.
  - Either refetch the Tasks list when the workspace `tasks.groups` change. Compare a digest of
    task id → group id, status id and `attention`. The polled workspace already returns these.
  - Or render the section from the workspace `groups`, which the spec already allows ("MAY"), and
    make that the default.

**Implementation note, not a finding.** Show the "changed outside SpecFlow" flag from the existing
git read: its files have kind `outside` or `attempt` (`checkout-git.ts:18,30-40`). Enforce the Take
over refusal in the Take over write itself. Do not add a checkout read to the polled projections or
to `activeWorks[].commands`: today the projections never read Git (`operation.ts:496-500`,
`baseline: unchecked`).

### Final verdict

**changes-required, for R1 only.** It is a one-sentence fix in §4.6 and needs no new review round
once it is applied. Q1–Q6 remain with the owner.

## Round 3 (reduced scope, `3d3f5824b`)

This was a closing check against the owner's boundary. The redesign may only use read contracts,
projections and existing commands in new places. It must not change workflow rules, permissions,
task.md editing, validation, breakdown or creation. Blockers and material findings only. The
task-scope proposal is out of scope (issues #359–#361) and was not reviewed.

**Checks that hold:**

- **(1) Boundary.** Nothing in the spec crosses it.
  - B1 and B3 are read additions.
  - B4 changes the Session store, but the owner decided it (Q5 = B), and it is an independent unit.
  - The Specifications list lead item changes a read projection (`row-attention.ts`).
  - The Q6 Task filter uses the list's existing `taskId` filter.
  - The hit-area fix applies an existing design-system rule.
  - §6 changes only presentation.
- **(2) B1 and B3 are necessary.**
  - B1: no existing read gives results across the Specification and its Tasks without one history
    read per Task. The workspace reading already holds every run (`inspect.ts:18-31`).
  - B3: the phase bar needs the kind of every step, and `outline` has only
    `stepCount/current/next/tasksStep` (`projection.ts:1293-1314`).
  - Both are sufficient for the mock, apart from R3-2 below.
- **(3) Replacements by existing reads.** They work, with the gaps named in R3-1 and R3-2.
  - Task list rows carry `facts.startable`, `facts.position` (`not-started` / `ready` with
    `step`) and `facts.definitionChanged` (`specflow-contracts/src/tasks/task-resource.ts:58-98`;
    `task-list.ts:106-120`). The list's order is the Tasks page's order.
  - Row commands follow `activeWorks` states. The operations judge again (`take-over.ts:41-47`).
  - The Task screen's Last completed works from `/workflow/history`, whose items have `outcome`,
    `confirmation` and `actor` (`history/workflow.ts:24-60`).
  - The Task inspector works from the Task read's steps: `executors`, `purpose` and transitions
    with targets (`task-read.ts:27-95`). The read has no "automatic" flag on a transition, so drop
    that label on the Task inspector or take it from history. This is minor.
- **(5) U5 is independent.** Q6 depends only on `nextCursor`, which the created-order list already
  returns (`http/list.ts:198-204`). The sections work in today's order.

### R3-1 (material): the Tasks list refetch misses a Task becoming a continuation

- **Evidence:**
  - Next now comes from the Tasks list read. That read refetches only "whenever the workspace
    `tasks.groups` change (task id → group, status, attention mark)" (§4.6).
  - A Task whose attempt ends at the next step (`active` → `ready`, for example Implement done and
    Review ready) stays in the group `in-progress` (`default-grouping.ts:101-107`). Its status line
    also stays `in-progress`, for both `active` and `ready` (`status-line.ts:41-43`).
  - Only an attention mark, if one is raised, would trigger the refetch.
- **Impact:**
  - The continuation, which comes first in Next, can be missing until focus.
  - In progress drops the row at the same moment, because `activeWorks` is polled.
  - NOW then shows nothing for that Task.
- **Fix:** add `activeWorks`, as task id → state, to the refetch trigger. Every agent and owner
  attempt is an `activeWorks` row, so a run moving between `active`, `awaiting-confirmation` and
  `ready` always changes it.

### R3-2 (material): Next rows cannot name their step from the chosen reads

- **Evidence:**
  - The design's Next rows read "Ready for review", "Changes requested" and "Ready to start", with
    the step (design §5 table, the `spec-last-completed-manual-other-task` story).
  - A list row gives only the step **id** (`position.ready.step`, `task-resource.ts:65`). Its
    status line says only "In progress" or "Ready" (`status-line.ts:41-47`).
  - A fresh Task has no step at all (`not-started`).
  - B1 items give the finished step, not the step it led to.
- **Fix:** no new read is needed.
  - Add the target step title to the B1 item. History already computes it as
    `transitionTarget` (`history/workflow.ts:43,172`). The newest item for that Task then names
    the continuation's step.
  - Word a fresh row without the step ("Ready to start"), since the dialog shows the step.
  - Or state that the step id is shown. That is a visible step back from the mock.

### R3-3 (material): the reduced spec keeps a UI claim that the mock removed as untrue

- **Evidence:**
  - §6 says "The production 'Always first' context label is unchanged" (`en.json:2549` `alwaysFirst`).
  - That label is untrue whenever an explicit context leaves task.md out (`task-policy.ts:45-52`).
  - design.md §7 and review.md minor 5 said to keep the label only if task.md is made always first.
    That change is now out of scope.
  - The accepted mock reads "Context paths of this task, in order".
- **Fix:** take the mock's wording, or label task.md only where it really is entry 0 (today's
  `contextModel.ts:57` condition), without the word "Always". This is a copy change only, inside
  the boundary.

### Verdict

**changes-required.** R3-1, R3-2 and R3-3 each need a sentence-level fix in the spec, and none
crosses the owner's boundary or needs the owner. After they are fixed: pass, with no further review
round.
