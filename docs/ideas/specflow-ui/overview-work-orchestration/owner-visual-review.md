---
id: ideas.specflow-ui.overview-work-orchestration.owner-visual-review
type: engineering
title: Specification and Task Overview — owner visual review of the implemented screens (2026-12-11)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, tasks, sessions, workflow-panel, review]
read_when:
  - revising the look of the Overview redesign in PR 357
summary: >
  Owner's visual review of the 28 current screenshots of PR 357: changes required. The
  Main + Secondary layout, Sessions before Tasks, dark mode and the routes after a finished
  session are good. Tasks, NOW, progress bars, Sessions, the Task screen's side sections and the
  Workflow panel need a visual pass, and the fixtures must show an ordinary working day.
related:
  - ideas.specflow-ui.overview-work-orchestration.current-screens
  - ideas.specflow-ui.overview-work-orchestration.design
---

# Owner visual review (2026-12-11): changes required

Based on the rendered screenshots in `screenshots/current/`; code and interactions were not
reviewed in this round. No Engine or Runtime scope growth: UI, composition and consistency of
existing data only. Do not merge before visual acceptance. Correct rendering and contract
conformance are not UX acceptance.

## Keep

Main + Secondary layout; Sessions before Tasks; dark mode; direct routes to the Specification
and the Task after a finished session. No full redesign, no new backend scope.

## Findings and handover

1. **Tasks (P1/P2).** Keep the full grouped list. Rows in "In progress" look identical although
   one awaits confirmation, one has an agent working and one waits for an answer. Each row shows
   step and real state (e.g. `UI · Review · Awaiting confirmation`), a state icon and a chevron.
   Group headers are weaker than row titles on a large grey band; rows are tall with little
   information. Fix group/row proportions and density; no start buttons here (that is NOW).
   Compare with the dedicated Tasks page.
2. **NOW.** One shared pattern for Specification and Task.
   - P1: the explicit Workflow entry disappears under `⋯` in some states and in PL mobile.
   - P1: Task NOW still uses the old hierarchy and redundant descriptions (Goal, Then,
     "<user> is doing this step").
   - P2: "Continues by itself when…" is still shown although the owner called it redundant.
   - P2: before breakdown, "Break the solution down" is shown twice.
   - P2: mobile action placement inconsistent (some beside the name, some below), rows of
     different heights in Needs you.
   - P2: Last completed shows the result but the related Task is lost in the metadata.
   - Row hierarchy: title → state (coloured) → `step · provider · age` → actions. Effort and
     exact model belong to details, not every row.
3. **Progress bars.** Task bar much shorter than the workflow bar on desktop (looks accidental);
   "Execution" label not centred on its segment; too many states in similar greys; "3 in
   progress" while only one agent works — distinguish started Tasks from work actually running
   (not necessarily a domain error).
4. **Sessions.** Show the active Task filter clearly with a way to remove it (the filtered list
   must not look like a full list with one item); distinguish Specification / Task / ad hoc
   sessions; limit long names (a name took six lines on mobile); verify activity order (PL
   mobile showed 18 min before an active 6 min one); check availability of New session and
   header consistency.
5. **Task screen.** Task scope access is good, but an expanded long document must not push NOW
   far down by default. NOW rebuilt per 2. Depends on: too much metadata and fixed explanations.
   Context: too much explanatory text and repeated missing-document messages. Notes header lacks
   the same actions as Documents. Secondary too dense versus Main (Main ends at Sessions while
   the side column runs much longer): reduce default detail of side sections, keep access to full
   Context, Dependencies, Documents and Notes, no change to their semantics or permissions.
6. **Workflow panel.** One coherent visualisation of the process (vertical stepper: done steps
   compact, current step highlighted with its goal, results and the explicit Return action,
   future steps with their transitions) instead of four equal sections (Where it is now, Can go
   next, Path so far, All steps). Technical details and history on demand (Execution history,
   Definition details). Keep all real transitions and operations; keep returns and repeated
   attempts for iterative workflows.
7. **Fixtures.** Inconsistencies make the design impossible to judge:
   - `spec-long-*`: progress shows 10 Tasks, the list 7;
   - `spec-no-tasks-*`: no Tasks yet but Task implementation and breakdown review sessions exist;
   - `task-empty-1500`: labelled not started but NOW shows a started implementation;
   - `task-1500`: NOW shows a person's work while Sessions shows an active agent session;
   - `sessions-task-filter-*`: the only session is "Review the breakdown", unrelated to the Task.

   Add realistic ordinary-day screens: one agent working, the next Task ready to start, a
   continuation of a started Task, a calm state without blockers, and a larger Task list. The
   current set over-represents warnings and exceptional states.

Deliver before/after comparisons of whole screens at 375 and 1500 px.

## Owner acceptance of the visual round (2026-12-11)

Visual round accepted for implementation (8/10). No further prototype round. Layout **A**
(Main + Secondary) is final; B rejected (NOW actions too far from their content, Tasks needlessly
full width, documents far down). Workflow panel stepper accepted (earlier attempts, transitions,
details on demand); missing goals of non-current Specification steps is fine, no backend for it.

Corrections to apply during implementation (no Engine or Runtime changes):

1. **Tasks:** do not repeat the group state in each row (no "Ready to start" in the Ready to start
   group, likewise Done, Needs approval…); state in a row only adds what the group does not say
   (e.g. Agent working, Changes requested). Omit Task ids on the Overview; the Tasks page may keep
   them. Keep the shared components with the Tasks page. Row: title, then `kind · step`.
2. **NOW Next:** fresh Tasks are two-line rows (title, `step · Ready to start`) + action; three
   lines only for started Tasks / results (state, `step · attempt n`). Check that "All ready tasks"
   includes continuations (Next showed 4, Ready to start 3).
3. **Progress copy:** keep the representation; better words than "working now / started"
   (PL: "1 wykonywane · 1 rozpoczęte · 3 gotowe do startu").
4. **Last completed:** keep direct Open session when the run has a session (agent runs), not only
   View feedback; likewise direct access to the result's session next to Confirm / Reject.
5. **Sessions:** keep the agreed conditional All sessions on the Task screen (only when there are
   more than shown); keep the agent model in Sessions list metadata (it was removed from NOW rows
   only); don't drop information without a reason.
6. **Session filter:** one clear way to remove the Task filter (not both × and Show all sessions).
7. **Task scope:** keep access to the existing task.md editing.
8. **Workflow panel Return copy:** match the real contract (reason is optional) without changing
   the operation.
9. Do not lose existing sections and operations just because the ordinary fixture lacks them:
   Repository, Notes, real blockers, manual execution.

Then: representative renders of the final implementation, remove the temporary mocks, keep the
decision documentation; no merge before the final review. A supplementary owner message may follow.

## Owner supplement: visual simplification (2026-12-11, binding, overrides earlier corrections)

Principle: do not show information just because the data model has it. Every extra line in NOW
needs an operational reason. The Workflow panel serves understanding the process, not displaying
the full execution model. Reference images (structure and density, not exact CSS):
`screenshots/owner-references/`.

1. **Workflow panel** (`inspector-spec-simple.jpg`, `inspector-task-return.jpg`): keep the stepper,
   much lighter by default. Done and future steps: state icon + name only (chevron to expand);
   results, dates, actors, attempts, goals and transition details on expand. The current step on
   a soft background with what is needed to understand the situation (state, goal, wait-step
   progress "5 of 12 tasks completed" + "Continues when all tasks are done or cancelled.",
   attempt n, on a return the reason and View feedback, "Earlier attempts n" collapsed,
   "Return to an earlier step…"). A future step reached again may say e.g. "Changes requested in
   previous attempt". No duplicated execution history inside the stepper. Keep Execution history
   and Definition details. No new contracts or backend data.
2. **NOW and Next** (`now-next-available.jpg`, `now-next-blocked.jpg`): a Task row = title, ONE
   metadata line, action. E.g. `Implementation · Changes requested`, `Design · Ready to start`,
   in progress `Implementation · Claude Code · 6 min`. No attempt numbers, effort, ids or extra
   descriptions by default. Max three Next suggestions; "View all ›". Progress summary
   "5 of 12 tasks done · 1 running · 4 ready". Last completed: title, `step · result · age`,
   "View result ›", keeping direct access to the run's session.
3. **Start availability:** when current execution blocks starting other Tasks, Next's Run with
   agent stays visible but disabled, with ONE shared short reason above the list ("Start available
   after the current execution finishes."). Based on the real command availability, not on an
   In progress status; no new concurrency rules.
4. **Action placement:** preferred content left, action right; actions below the content only as
   a fallback when width is insufficient (long names, several actions) — not automatically on all
   phones. Keep touch targets; no compactness by shrinking buttons.
5. **Task NOW** (smaller): step name + "n / m" + Workflow, state + primary action, Last completed
   one line + Session. Less important operations may go to `⋯`, but the manual alternative must
   stay available.
6. **Tasks:** shared components with the Tasks page; never repeat the group state; fewer ids and
   metadata on the Overview.
7. Visual correction only: no Engine, Runtime, permission or workflow-semantics changes. Use
   existing Nevo UI components. Show representative renders, especially an ordinary day on a phone,
   Next available and blocked, a simple and an iterative Workflow panel.

## Owner decision: primary action hierarchy in NOW (2026-12-11)

Keep the documented one-primary rule: NOW highlights the most useful action in the current
situation, and no action is highlighted when none deserves it.

| Situation                          | Primary action                         |
| ---------------------------------- | -------------------------------------- |
| Agent working, Next start held     | Open session                           |
| Agent waits for an answer          | Answer question                        |
| Result needs confirmation          | Review result                          |
| A Task can be started or continued | Run with agent                         |
| Several Tasks available            | Run with agent on the recommended Task |

Responsive priority: readability of content first, then compactness; actions stay on the right
while the layout looks natural, not at any cost. A never-started Task shows its type instead of a
guessed first step (no contract extension for one label). No further scope; final renders of the
production components follow the fixes.

## Owner consistency corrections (2026-12-11)

Principle: the same information has the same representation on every screen. Point corrections
only, no further redesign. Next in its current form is accepted.

1. Task screen NOW uses the same agent-work row as Specification NOW (spinner, "Agent working",
   `provider · duration`, Open session primary, Stop agent in the operations menu).
2. Tasks rows: a running Task and a Task ready to continue differ (icon and
   `step · Agent working` vs `step · Ready to continue`), replacing the kind in that line.
3. Next rows for fresh Tasks: no "· Ready to start"; the kind only.
4. Depends on: the fixed-dependencies note moves to the edit affordance.
5. Check the Task NOW step counter ("1 / 3" while Design is done).
6. Task Last completed names the executor.
7. One time format: the same moment never reads "5 min" in NOW and "6 minutes ago" in Sessions.

## Owner final acceptance (2026-12-11)

Final renders accepted visually (Specification Overview 8, Task Overview 8.5, NOW 8, Next 9,
Tasks 8, Sessions 8, Workflow panel 9, mobile 8, dark 8). No further redesign; further decisions
come from dogfooding. Merge after these point fixes and green CI:

1. Workflow panel current step: collapsed "Possible outcomes" (result → target) when the data
   exists (`owner-references/inspector-possible-outcomes.jpg`).
2. Sessions on the Task screen: a Session linked to several Tasks still shows the count.
3. NOW rows on narrow widths (variant B, `owner-references/now-row-menu-placement.jpg`): the
   operations menu stays in the row's top-right corner; only the primary action moves below,
   left-aligned under the metadata. Wide layout unchanged.

## Owner correction after dogfood (2026-12-11)

On the dogfood install the Specification Now still showed the step's long purpose under the phase
bar ("Review the breakdown", "Waiting for Tasks"). The renders missed it because the story fixtures
had empty purposes. Decision: Now never shows the step's purpose; it stays on the Workflow panel's
current step card. The fixtures now carry realistic purposes so renders show the real case.

## Owner correction: Technical details (2026-12-11)

The Workflow panel's "Definition details" section repeated the steps and their transitions that the
stepper already shows. Decision: rename it "Technical details" ("Szczegóły techniczne") and keep
only Identifier (the workflow id, e.g. `task-standard`), Version and Revision, one row each, label
left and value right-aligned; the revision shows its first 8 characters (`5c924f70`) with the copy
action used next to the Task key, which copies the full value. The step list with transitions is
removed; the stepper stays unchanged.

No transition is lost: a done step opened in the stepper shows, after its attempts, the same
collapsed "Possible outcomes" as the current step, so the results it did not take (for example
"Changes requested → Implementation" on an approved Review, or every step of a completed run) stay
listed. Only step ids are no longer shown in the panel; they remain in the history meta.
Specification steps carry no transitions and show nothing extra.

## Owner corrections after dogfood, continued (2026-12-11)

- **Task NOW actions:** on one line the state takes the free space and the actions sit on the
  right; when they wrap they start at the left edge.
- **Task rows (Overview and Tasks page):** "Requires attention" only for items that need a person
  (`attentionPlacementOf` → `needs-you`, decision Q2). Agent-launch settings (missing model,
  provider) belong to the agent start dialog, a ready step to Next; real blockers stay visible.
  The Runtime's importance order uses the same rule, so such a Task is not sorted first without a
  visible reason.
- **Specifications list rows read as the Overview NOW:** passed steps are green on every step
  track, and the Task bar counts running work as NOW does (an interrupted or idle started Task is
  not running), from a read-only `running` count in the list projection.
- **Task group headers:** the Overview's Tasks and the Tasks page use the same group header as the
  Specifications list, with its band (the `light` variant without a band is removed).
