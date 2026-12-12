---
id: ideas.specflow-ui.overview-work-orchestration
type: engineering
title: Specification and Task Overview — Work orchestration and context recovery
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, mobile, dogfooding, information-architecture, sessions, tasks]
read_when:
  - designing Specification or Task Overview
  - redesigning NOW, workflow navigation or related resource previews
summary: >
  Owner dogfooding evidence and a selected main-plus-secondary design direction
  for mobile-first work orchestration, context recovery and task focus.
related:
  - ideas.specflow-ui
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specification-sessions
---

# Specification and Task Overview — Work orchestration and context recovery

> **Status: implemented in PR #357** (2026-12-11), including the visual round that answered the
> [owner's visual review](overview-work-orchestration/owner-visual-review.md) (the Workflow panel
> stepper and the Task screen's Now were reworked there). The shipped behaviour is
> described by the product docs ([Specification Overview](../../product/specflow/ui/specification-overview.md),
> [Manual workflow execution](../../product/specflow/ui/workflow-execution.md),
> [Interaction model](../../product/specflow/ui/interaction-model.md),
> [Specification Sessions](../../product/specflow/ui/specification-sessions.md)); this document stays as the decision
> record. The disposable Storybook mocks are removed; their rendered screens stay as the record
> ([current screens](overview-work-orchestration/screenshots/current/README.md),
> [visual round](overview-work-orchestration/screenshots/visual-round/README.md)); the shipped
> screens, before and after, are in
> [final screens](overview-work-orchestration/screenshots/final/README.md). The task-scope topics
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

Discovery input, 2026-12-10. Explicitly selected idea, not authoritative product
documentation or authorization to implement. The owner accepted the layout
direction, not every detail of the mockups. Validate the current implementation,
prepare real-component alternatives for unresolved details and obtain approval
before changing production behavior.

## 1. Context and evidence

First real manual dogfooding: Persistence Rework and Transactional Consistency
(nevo-1), a long preparation flow followed by task execution (step 9/10).
16 tasks; one observed snapshot was 6 done, 1 active in review, 1 ready, 8 waiting.
The owner worked almost entirely on a phone, occasionally in tablet mode;
no desktop workflow or simultaneous-spec feedback. Single write agent at a time
means parallel results have not been validated. Some screenshots predate fixes.

The problem is not insufficient widgets. Current Overview exposes technical
workflow facts, hides useful actions, duplicates diagnostics and requires
navigation to resume work. The product should answer: What last happened?
Where are we? What can I do now? Where can I resume context?
Task additionally answers: What is the scope? What did it produce?
How can I give feedback and iterate?

### Interview findings (owner observations, not speculative requirements)

| Observation                                                                                                                           | Consequence                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Returns to Specification Overview after hours/days; often opens last chat to check what happened                                      | Overview is the orchestration and context recovery home                          |
| Wants last actual completed work, who did it and where (session or manually)                                                          | Aggregate specification and descendant tasks, not just parent workflow           |
| Wants to return to ad hoc sessions too                                                                                                | Sessions are core content; avoid duplicate entries for one session               |
| Wants current position and next options; purpose/transition conditions useful while learning project/workflow                         | Discoverable workflow inspector/management, details on demand                    |
| Trusts plan/dependencies and generally starts tasks in order                                                                          | Recommend eligible work in plan order, not scheduling UI                         |
| Started tasks awaiting another step take priority over new tasks; several may be ready for review                                     | Top 2–3 next-work suggestions, remainder accessible                              |
| Does not want model configuration warnings in ordinary manual execution                                                               | Distinguish manual choice from real block or automation failure                  |
| Trusts agent results about 90% of the time; occasionally inspected code changes on GitHub                                             | Optional result inspection; future Git changes linked to actual execution        |
| Scanned API proposals/examples before breakdown, did not routinely review documents at approvals; quick doc review/annotation missing | Documents available, document-review UX separate                                 |
| Task scope unclear; metadata description vs task.md; did not know where to add requirements referencing a note                        | Verify authority/editing path; make actual scope accessible                      |
| Dedicated Tasks page used only because navigation led there                                                                           | Test grouped full list on Overview vs preview; no premature route removal        |
| Dedicated Sessions page used intentionally for historical reviews and notes; task/spec attribution unclear                            | Keep full sessions view and add associated sessions to Task Overview             |
| Notes collected from agent findings, then fed into follow-up breakdown                                                                | Related notes matter; no evidence for a new notes inbox in NOW                   |
| Task Overview gives focus on one task, scope, result and feedback; simple Implement → Review can be controlled from spec              | Shared execution grammar, not identical content; test iterative UX workflow      |
| Would like all results of several tasks, not yet tested because single write agent                                                    | Extensible results access; no unread mechanism or parallel execution requirement |
| Task Back often leads to Tasks list instead of Overview                                                                               | Respect origin, preserve relevant scroll/selection                               |
| Finished task session should offer return to spec (usually primary) and task                                                          | Explicit destinations without losing more urgent valid actions                   |
| Corrected commits several times; missing push/revert; mismatch of newline handling fixed but commit error lacked explanation          | Repository is operational secondary content, concrete diagnostics/repair links   |
| Often scrolled to Sessions, to Git when needed                                                                                        | Reduce height above sessions; direct links from blockers                         |
| Did not know workflow state operations were under ellipsis; inconsistent add/menu between Tasks and Sessions                          | Discoverable management and common section header pattern                        |
| Handoff message looked final before session creation/navigation finished                                                              | Visible pending state, distinguish actual terminal result                        |
| Step 9/10 felt nearly done despite implementation remaining; otherwise likes bars                                                     | Distinguish special task execution phase; avoid false effort percentages         |
| Ignored long wait-step description and confusing automatic transition line                                                            | Details on demand; waiting explanation only when useful                          |
| No need for pre-launch extra instruction input, no multi-spec feedback, no other gate-blocker experience                              | Do not expand based on untested needs                                            |

## 2. Selected design direction (owner decision, 2026-12-10)

**Main + Secondary is the baseline.** On narrow content widths use a single
column, preserving access to all information. Sessions stay in main.
Documents and Notes may be secondary; include them there in the next mockup,
not as an immutable rule. Do not label columns Main/Secondary in production.

| Resource                            | Specification           | Task                               |
| ----------------------------------- | ----------------------- | ---------------------------------- |
| Identity and relevant summary/scope | Main / header           | Main / header                      |
| NOW                                 | Main                    | Main                               |
| Sessions                            | Main                    | Main                               |
| Tasks                               | Main                    | Not applicable                     |
| Documents                           | Secondary candidate     | Secondary candidate                |
| Notes                               | Secondary candidate     | Secondary candidate                |
| Context / dependencies              | Secondary if applicable | Secondary                          |
| Repository                          | Secondary               | Secondary at actual checkout scope |
| Technical metadata                  | Secondary               | Secondary                          |

If a secondary resource actually needs action (e.g. Git blocker, missing gate
document), surface the actionable cause and direct repair link in NOW, not the
whole secondary section.

[Conceptual screen reference (SVG)](overview-work-orchestration-layout.svg).
This is a portable schematic reflecting the latest layout choice, not a render
of Nevo components, and does not authorize exact styling or spacing.

![Main plus secondary layout for Specification and Task Overview](overview-work-orchestration-layout.svg)

Use existing Nevo UI components. No new design language or decorative widgets.
Test single column as responsive fallback; existing peer columns can serve as
comparison/control, not as the preferred direction. Candidate sidebar width
280–360 CSS px, measure actual content width and open secondary panels.
Do not fill an empty sidebar with invented content. Test full-width NOW with
adaptive internal layout if useful, but do not assume it is better.

Mobile candidate order: identity/scope, NOW, Sessions, Tasks (spec only),
then secondary resources. Sessions vs Tasks order is still open; avoid making
the user scroll past dozens of tasks to resume a chat. Keep group headers and
Done collapsed by default; other groups retain existing default expansion
unless explicitly reviewed. Compare full grouped task list vs expandable
preview. Dedicated Tasks route stays until evidence supports change.

Task is a focus view: scope, current work, sessions, feedback and outcomes.
Do not blindly duplicate the specification. An optional results section must
justify itself against NOW and History; it is not approved.

## 3. NOW: common execution surface

Use shared shell and real action projections, not new independent widgets.

- Current step, state, workflow position/track if reliable, named Workflow
  inspection/management entry. Test with and without a separate large NOW
  heading. Do not replace discoverability with an unexplained icon.
- Actionable decisions, actual work, available next work. Put controls with
  their facts; avoid burying them beneath history or descriptions.
- Last completed work (scope, step, outcome, actor, time, session/attempt
  reference). This is context recovery, not an incidental historical footer.
- Details on demand: purpose, instructions, gates, transition rules, attempt,
  feedback, model effort, commit, full history. Do not suppress real blockers.
- No default wall of step instructions or generic 'you do not need to do
  anything' prose. If no action can be taken, explain what is being awaited
  and what will unlock it, if known.

### Waiting for Tasks

The parent wait step is task execution, not a passive status.
Preserve separate workflow and task tracks; visually distinguish the special
execution phase from ordinary steps even before tasks exist. Derive from
actual workflow semantics (not a hardcoded English name or step index).
No weighted effort percentages without evidence. Cancelled tasks must be
labeled according to actual terminal rules.

Render eligible task work with priority:

1. Actual owner decisions and real blockers.
2. Running work with session access.
3. Started tasks eligible for the next step (e.g. Review).
4. Eligible fresh tasks in plan order.

Show at most 2–3 **next-work suggestions** by default, not a full list inside
NOW. Show counts and access to additional work, including any hidden decisions.
Active work and recent results have their own bounded expansion; do not cap
away important states. Do not manufacture readiness based on task status
alone: use Engine/Runtime action capability, dependencies, permissions and
checkout/agent claims. Start/continue uses the same validated launch flow as
Task, including explicit session selection where applicable; no silent fresh
fallback. Missing default model may be resolved in the launch dialog.
Do not expose default configuration diagnostics as a manual work blocker.

Recommended row: task title opens Task Overview; adjacent clear state-specific
action opens session, launches, or resolves. Avoid simultaneous redundant
chevron, link, icon and button for the same action. One visually primary
action per relevant group/state; exact button styling and agent/manual priority
must be tested, not hardcoded regardless of capability.

### Recent work semantics (owner confirmed)

Specification Overview: latest actually completed execution across the
specification and its tasks. Task Overview: latest completed execution in
that task. Session: results of actual executions in that session. Include
manual completions. Use real event/provenance and stable ordering, not latest
session title/update or latest parent handoff. Preserve actor, actual step,
subject, outcome and relevant originating session/attempt; link to result
details (feedback, artifacts and eventual Git changes). If result is awaiting
confirmation, say so; do not imply owner approval or completion of a step
that has not completed. Do not duplicate the current pending result as last
completed. Show earlier results on demand; test multiple results without
introducing a read/unread inbox. No fake links for manual work.

### Session presentation

Sessions section remains a coherent collection of recent/active related
sessions, including ad hoc. Do not remove its most recent items solely because
NOW links to them. A session reference in a result and one row in the collection
serve different jobs; avoid duplicate session rows within the same collection
or repetitive full cards within NOW. Show whether work relates to specification
or named task(s), deduplicate by identity, retain multiple uses. Task Overview
must show sessions actually related to that task, not all spec sessions or only
attempts mislabeled as sessions. Full list is retained for historical browsing.

Sort by meaningful last interaction, with active/needs-interaction discoverable,
creation as fallback/tie-break. Verify semantics, not incidental updatedAt
metadata writes. Sort before pagination; design stable keyset/cursor behavior
under mutable activity, authorization and archive filtering. Current same-run
reuse remains; future cross-task/spec reuse is not part of this proposal.

## 4. Shared behaviors and workflow inspection

Visible named Workflow entry reveals pinned definition/revision, current
position, visited steps where reliable, possible outgoing transitions and
purpose/conditions. Management operations (return etc.) must be discoverable
and follow real permissions, confirmations and existing semantics. Do not
pretend arbitrary graphs are linear; distinguish possible transitions from
executed history. Consider secondary panel desktop, full secondary screen mobile.
Verify actual Task position facts before adding track: current omission is
intentional in existing code.

Task scope: inspect metadata description, task.md and effective agent context.
Document authority and editing semantics first. Present actual scope directly
or via clearly named expansion; no duplicate editable fields and no automatic
migration assumed. Existing context attachments remain available. Distinguish
owned Documents/Notes from inherited or explicitly linked resources.

Navigation: preserve opening origin for Task Back (Overview, Tasks list, direct
link fallback). Finished task session provides routes to Spec (owner prefers
primary in ordinary completed state) and Task; respect current decision/resume
actions. For ad hoc/spec-only sessions use actual associations. Preserve focus
and scroll where supported, avoid history loops.

Shared section headers across Tasks, Sessions, Documents, Notes: consistent
icon/title/count, add control, all/view link when useful, overflow for other
operations. Respect permissions, localization, wrapping and touch targets.

Pending/error behavior: explicit creating session, starting agent, working,
stopping, completed, failed or unknown outcome. Never present handoff as final
while another operation is still pending. Provide operation-specific failure
reason and safe next option, including link to actual Git/document/session
repair target; maintain useful diagnostics until resolved, protect secrets.
Do not imply a commit equals review or owner approval.

Requires attention: avoid a permanent duplicate diagnostic wall. Integrate
actual actionable decisions into NOW or keep distinct surface only if it has
a demonstrated purpose. Manual-ready, selection-needed, automation failure,
waiting and blocked are distinct facts, not one new domain enum. Preserve
attention discovery elsewhere and all permission/read-failure distinctions.

## 5. State coverage and review matrix

Map to real projections; do not invent commands or states in the product.

| State                                  | Operative content                                           |
| -------------------------------------- | ----------------------------------------------------------- |
| Draft / not started / ready            | Actual first/next step; valid approval/start                |
| Missing default but manual available   | Ready, select during launch                                 |
| Creating session / starting            | Pending label, prevent duplicate launch                     |
| Agent working / stopping               | Executor, session, elapsed time, valid stop                 |
| Owner working                          | Manual continue/finish; not needs-you                       |
| Waiting for answer                     | Reason and direct question/session                          |
| Confirmation required                  | Outcome, evidence, confirm/reject and next transition       |
| Changes requested                      | Feedback and corrective action                              |
| Interrupted / failed                   | Known cause and valid resume/retry                          |
| Unknown outcome                        | Truthful uncertainty; no unsafe retry                       |
| Task execution                         | Zero/some/many eligible; active; none runnable; all settled |
| Gate / Git blocker                     | Cause, direct repair, actual operation error                |
| On hold / escalated                    | Reason and real allowed decisions                           |
| Terminal / abandoned                   | Actual outcome, valid close/history                         |
| Stale / loading / forbidden / disabled | Distinct truthful status; no false empty or stale controls  |

## 6. Verified implementation entry points

Read-only sample of main at 1501a076b6638dc69d38e6c95083a0fd697c0647.
Recheck latest HEAD and authoritative docs before designing. Not a complete audit.

- packages/specflow-ui/src/features/specs/workspace/WorkView.tsx:
  existing two-column breakpoint 1408 content px, hysteresis 16, Repository
  and Attention precede Tasks. Preserve layout stability/focus.
- packages/specflow-ui/src/features/tasks/execution/WorkflowNow.tsx,
  NowBlock.tsx, TaskNow.tsx: shared shell/commands already exist; task goal
  differs from spec purpose; task outline deliberately absent.
- packages/specflow-ui/src/features/tasks/execution/specification/SpecificationNow.tsx,
  NowActiveWorks.tsx: wait step offers no execution action by design; active
  preview has four rows. Extend authoritative next-work data, reuse commands.
- packages/specflow-ui/src/features/tasks/contributions/specification-overview/TasksSummarySection.tsx:
  existing grouped preview, importance ordering and show-more.
- packages/specflow-ui/src/features/tasks/authoring/TaskAuthoringView.tsx,
  pages/ProjectTaskWorkspace.tsx: actual project Task has NOW, Documents,
  Context, Depends on; check actual route, not alternate/demo TaskWorkspace.
- packages/specflow-ui/src/features/sessions/contributions/specification-work/SessionsSection.tsx,
  sessions/list/loadSessions.ts, useSpecificationSessionList.ts:
  overview and full list have separate reads; list preserves Runtime ordering.
- packages/specflow-runtime/src/features/sessions/persistence/catalogue.ts,
  sessions/http/list.ts: immutable creation sequence (s.created_seq globally,
  a.created_seq by spec association). Keyset paging based on it; React sorting
  loaded pages is insufficient. Verify Overview summary projection separately.
- packages/specflow-contracts/src/workflow/projection.ts:
  current session reuse choices limited to same run, availability/refusal
  and claim facts. Do not expand reuse scope here.
- docs/product/specflow/ui/specification-sessions.md:
  current newest-created-first, scope and shared row rules; Task sessions
  reference attempt executions; check live project route and model.

Investigate Engine timeline/provenance, Runtime task and recent-work aggregation,
authorization, attention, Notes and session association contracts, actual
navigation and pending states. Use bounded reads, avoid N+1, test larger
workspaces and refresh behavior. Document exact frontend vs Engine/Runtime/API
gaps before implementation.

## 7. Self-review of first prototype (not accepted for implementation)

First HTML prototype was useful for illustrating flows but too tall on mobile,
had too many competing controls, underemphasized last work, and filtered recent
sessions out of their own collection. Early main-plus-secondary had a nearly
empty sidebar and excessively wide main column; putting Documents/Notes into
secondary is now a selected direction to test. Task scope was only another link,
not resolved authority. Explicitly fix these in the next actual-component mocks.

Prototype behavior defects: Run could choose wrong task by screen state;
result details were hardcoded; NOW and Tasks fixtures could diverge; Task session
list could show all spec sessions; workflow view assumed linearity; lacked
multiple ready continuations; header actions inconsistent. These are prototype
findings, not asserted production bugs. Do not use prototype logic as implementation.

The SVG is a fresh structural reference for the latest direction. It does not
include the prior interactive HTML or original screenshot assets. Obtain
actual Storybook screenshots during discovery; do not treat the schematic
as a pixel-perfect specification.

## 8. Separate follow-ups

Full Git changes/diff per attempt, Push, Revert, explicit Discard and repair
commands; optional honest existing placeholder for future diff, no fake
operation. Existing error visibility and links in scope.
Document review workspace with quick changed-artifact browsing and annotations.
Provider recommendation using quotas (threshold/policy undecided), model/effort
inside selected provider tile. Existing launch integration in scope.
Cross-task/cross-spec reuse, parallel writes, full automation, batching, unread
inbox, multi-spec dashboard, additional launch instructions. Architecture
quality evaluation of the dogfooded project is separate.

## 9. Discovery deliverables and acceptance

1. Inventory current screens, routes, data and authoritative contracts; identify
   differences from observed dogfooding and existing issues.
2. Use real Nevo UI components in disposable Storybook stories. Render full
   Specification and Task Overview with identical realistic fixtures. Start
   from selected main-plus-secondary direction, compare narrow single-column
   fallback and current layout baseline. No production changes before approval.
3. Cover 320/375/390 px phones, limited height and landscape, tablet 640–768,
   content 960/1200/1408/1600+, actual app chrome and opened secondary panel,
   PL/EN and light/dark. Test keyboard, touch, focus, wrapping and scroll.
4. Test no tasks, 16 and 100 tasks, long names, active/quiet/ad hoc sessions,
   simple and iterative task workflows, multiple ready continuations, true
   blockers and partial/stale reads. Multiple parallel results are future
   fixtures, not a new execution requirement.
5. Demonstrate clickable flows: return after inactivity → inspect latest result
   → resume ad hoc session → start eligible task; Task → scoped session → back
   to origin; missing default → selection → pending → running; actual Git
   blocker → repair target → concrete error; review → feedback → next step;
   inspect workflow and possible transitions. Ensure all views use coherent
   fixtures and actual selected IDs.
6. Compare first viewport, distance to next action and Sessions, clicks to
   common operations, duplicates, pending-state clarity, overflow and touch
   ergonomics. No arbitrary height target that hides essential information.
7. Deliver screenshot comparison, independent UX review, owner decisions,
   contract impacts and independently reviewable slices. No merge without
   owner approval.

Success: within seconds after returning, user sees where they are, what
actually last happened, what they can do next and how to resume relevant
sessions. Task scope and feedback are findable. No repetitive diagnostics,
unnecessary navigation or misleading progress/state. All real operations
and authorization constraints remain intact.

## 10. Candidate slices (after design approval)

- D0 discovery, real-component screens, independent review and decision record.
- S1 shared NOW shell, action hierarchy, pending state and details.
- S2 actionability/attention semantics and validated next-task control.
- S3 correct recent-result aggregation and execution/session attribution.
- S4 Overview composition, task scope, sessions/notes, grouped tasks and
  navigation/headers.
- S5 meaningful activity ordering and stable paging; may ship separately.
- S6 workflow inspector and special execution phase; end-to-end mobile audit.

Order provisional; do not bundle unrelated features. Update authoritative docs
only for accepted implemented behavior.

## 11. Remaining decisions

Exact breakpoint/sidebar width, order of Sessions vs Tasks, full list vs
expandable preview and separate Tasks route; NOW title/ordering and recent
results density; workflow inspection vs management controls; special phase
visual treatment and Task progress facts; canonical scope source/editing path;
session association and activity contract; agent/manual action hierarchy;
whether Task needs an additional results section. Documents and Notes in
secondary are a candidate within selected layout, not a hard invariant.

### Owner decisions on the Storybook mock (2026-12-10)

Decided against the reviewed mock (design and screenshots in
[overview-work-orchestration/design.md](overview-work-orchestration/design.md)).
These are redesign decisions for later implementation. They do not yet change
the documented behavior of the current product.

| Topic                           | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary action                  | Run with agent is primary when the agent can run; manual work is secondary.                                                                                                                                                                                                                                                                                                                                                                   |
| Tasks on Specification Overview | Full grouped list; only Done collapsed by default.                                                                                                                                                                                                                                                                                                                                                                                            |
| Layout                          | Main + Secondary from 1040 px content width, 320 px secondary column; verify the boundary (1039/1040/1041, hysteresis), open panels and long names.                                                                                                                                                                                                                                                                                           |
| Next suggestions                | At most three in total, continuations of started tasks before fresh tasks.                                                                                                                                                                                                                                                                                                                                                                    |
| NOW groups                      | Empty groups (Needs you, In progress, Next) are not rendered.                                                                                                                                                                                                                                                                                                                                                                                 |
| Sessions                        | The collection keeps its most recent sessions even when NOW links to them.                                                                                                                                                                                                                                                                                                                                                                    |
| Last completed                  | Latest actual completed execution across the specification and all its tasks, including manual work.                                                                                                                                                                                                                                                                                                                                          |
| Documentation                   | Decisions stay in Ideas until implemented; normative UI docs change with the implementation.                                                                                                                                                                                                                                                                                                                                                  |
| Progress during task execution  | Variant D: the step title as the card header with Workflow ›, a compact phase bar (Preparation, highlighted Execution, Finish; done green, current blue, future empty) derived from workflow step kinds, then the task counts and task bar. Segment widths are emphasis, not effort estimates. Workflows without a wait-for-tasks step fall back to the phase name and task bar. Needs the workflow definition read with step kinds (gap G3). |
| Task scope authority            | `task.md` holds the real scope of work (scope, acceptance criteria, out of scope); the `task.yaml` summary is a short line for lists and previews. No automatic sync, no migration. The Task screen shows the summary and an expandable Task scope that renders `task.md` with an edit action.                                                                                                                                                |

Consequences of the task scope decision for the implementation plan (see
[task-scope-analysis.md](overview-work-orchestration/task-scope-analysis.md)):

- The agent brief names `task.md` as the scope, and `task.md` is always first
  in a Task's context; the "Always first" label must match that behavior.
- Breakdown and planner instructions ask for a full `task.md`. Instructions
  alone are not enough: manual Task creation and `finish --tasks-file` can
  still produce a `task.md` containing only the title and summary, so the
  plan must cover how those paths obtain real scope content.
- The agent executing a Task can currently edit its own `task.md`. The plan
  must decide whether an implementer may change the scope or only add
  execution notes; an implementer must not be able to change its own
  acceptance criteria.

### Owner decisions on the implementation specification (2026-12-11)

Answers to the implementation specification's questions Q1–Q6
([overview-work-orchestration/implementation-spec.md](overview-work-orchestration/implementation-spec.md)
§11). Like the decisions above, they change documented behavior only with the
implementation.

| Question                    | Decision                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1 Next order               | A: reuse the Tasks page's existing order; continuations of started Tasks before fresh starts; no new prioritisation mechanism.                                                                                                                                                                                                                                                                                                     |
| Q2 Requires attention       | A: no separate Requires attention section on the Overview. Needs you gets only what genuinely needs a person; configuration and diagnostic items stay where they belong (launch dialog, Details) or are dropped with a reason. A missing default model does not block manual start. Permission and read-failure distinctions and the Specifications list order are kept.                                                           |
| Q3 Agents and task.md       | A, with reservations: by default an agent executing or reviewing a Task does not change its scope. The task planner creates and updates scope; the owner may change it deliberately; implementer and reviewer read it. A special step may edit scope only when configuration explicitly allows it. Results in other Task documents keep working. No protection by heading names. All finish, confirm and commit paths are covered. |
| Q4 Real scope for new Tasks | A, modified: scope is prepared at breakdown and New task lets the user give it. A simple Task whose initial task.md is enough is allowed: its initial content can be explicitly accepted as scope, with no forced edit. No global Engine block without checking manual creation and existing workflows.                                                                                                                            |
| Q5 Session order            | B: by last meaningful activity on the Overview and on the full Sessions page, with paging, cursor stability, authorization and archiving defined. The Activity history keeps its own chronology. May be its own unit.                                                                                                                                                                                                              |
| Q6 Task "All sessions"      | A + D: shown only when there are more Sessions than the preview; opens the Sessions list filtered to that Task.                                                                                                                                                                                                                                                                                                                    |
| Task scope proposal first   | Superseded the same day by the scope reduction below: the proposal ([overview-work-orchestration/task-scope-proposal.md](overview-work-orchestration/task-scope-proposal.md)) is not pursued now and is kept as prior analysis for the issues.                                                                                                                                                                                     |
| Permissions are explicit    | Permissions never derive from archetype or profile names. Implementer, Reviewer and Planner are configurable roles; the Engine enforces explicitly declared permissions.                                                                                                                                                                                                                                                           |
| Scope change vs readiness   | Scope change (a permission) and scope readiness (a workflow transition condition) are two separate mechanisms.                                                                                                                                                                                                                                                                                                                     |
| No further scope growth     | Anything speculative is dropped; new needs come from the next dogfooding.                                                                                                                                                                                                                                                                                                                                                          |
| Scope reduction (boundary)  | The spec covers only the Overview and Task Overview UX. It may change read contracts and projections and expose existing commands in new places (for example starting a Task from NOW). It does not change workflow execution rules, agent permissions, task.md editing rules, scope-completeness validation, breakdown finish conditions or Task creation rules.                                                                  |
| Moved to issues             | Q3 and Q4 are not pursued in this redesign. Three follow-up issues: the agent brief treating task.md as the Task scope (brief, context, "Always first"); a task scope edit permission for executing agents; task scope readiness before breakdown completes. The task-scope proposal and analysis stay as discovery records.                                                                                                       |

## 12. Starting prompt

> Use docs/ideas/specflow-ui/overview-work-orchestration.md as explicitly
> selected discovery context for Specification and Task Overview redesign.
> Respect the selected main-plus-secondary direction, with single-column
> mobile fallback; keep Sessions and task work in main. Treat interview
> evidence as evidence, SVG as schematic and unresolved details as hypotheses.
> Investigate current implementation and authoritative product contracts.
> Build complete screen alternatives using actual Nevo components in
> Storybook, with coherent realistic fixtures and the review matrix above.
> Obtain independent UX review and present screenshots, tradeoffs, contract
> gaps and decisions to owner before production implementation. Keep separate
> follow-ups out of scope. Preserve actual permissions, actions, workflow
> revisions and session boundaries. No new design system; no merge without
> owner approval.
