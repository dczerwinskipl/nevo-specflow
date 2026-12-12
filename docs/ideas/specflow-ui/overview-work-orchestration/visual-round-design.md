---
id: ideas.specflow-ui.overview-work-orchestration.visual-round-design
type: engineering
title: Specification and Task Overview — visual round mock handover (Workflow panel stepper)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, tasks, sessions, workflow-panel, storybook-mock]
read_when:
  - deciding or implementing the visual round after the owner's visual review of PR 357
summary: >
  Handover of the visual-round mock answering the owner's visual review: Workflow panel as a
  vertical stepper, shared NOW pattern, Tasks rows with real state, progress bars, Sessions
  filter, lighter Task screen. Independently reviewed (pass); one owner decision: side column A/B.
related:
  - ideas.specflow-ui.overview-work-orchestration.owner-visual-review
  - ideas.specflow-ui.overview-work-orchestration.visual-round-screens
---

# Workflow panel + overview visual pass — mock handover (round 2)

Branch `mock/workflow-panel`, mock only (Storybook: **SpecFlow / Screens / Workflow panel
(mock)**). No production code or production stories changed. The mock was removed in PR #357 after
implementation; its rendered screens are in [screenshots/visual-round](screenshots/visual-round/README.md).

**Round 2 (after the independent review `review.md`):** every screen now runs inside the
**production application**: the real shell (logo, global navigation with the Sessions list,
specification switcher, breadcrumbs, header history and ⋯), the real Overview identity and the real
Secondary sections (Documents, Documentation, Details with Revision and the workflow-title link that
opens the Workflow pane), the real Workflow pane frame (title, Back, Close; stacked screen on
Narrow). Only what the mock proposes is swapped in: NOW, Sessions and Tasks on the Overview, the
Task screen body, the Sessions and Tasks page bodies, and the Workflow pane body. Polish uses the
production translations for everything not swapped. Before/after differ only where a change is
proposed.

Screenshots (dpr 2) in `screenshots/`: `before-*` = current production stories, `after-*` = mock
in the production shell, `panel-*` = Workflow panel edge states.

## Data

One fixture timeline for every screen: Specification "Single sign-on" at _Waiting for tasks_, 12
Tasks (5 done). Ordinary day: the agent works on t-04 Implementation, t-07 waits to continue after
changes were requested, 3 Tasks ready, 2 wait for t-04. Busy: a Task waits for your answer, a
result waits for confirmation, one cannot start. Sessions, Last completed, the navigation's active
Sessions and the panel's attempts are derived from the same attempts in every story (edge stories
included: before-tasks, confirm, rework, long names). The current user is "You" everywhere; rows
name the provider only (no model).

## Owner finding → resolution

| #   | Owner item                                                                       | Resolution in the mock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Shots                                                            |
| --- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1   | Tasks rows/groups with real state; compare with the Tasks page; no start buttons | One row and one group header for **both** the Overview Tasks section and the Tasks page (a change of the shared row/header, not a fork): state icon, title (2 lines), `key · type`, right column `step · state` with the state coloured, chevron; light group header (chevron, name, count, no grey band). Group names and order as production: Needs approval, In progress, Ready to start, Cannot start, Waiting, Done. "Waiting for <Task title>", never an id. No start buttons — starting is in NOW | after-spec-ordinary-_, after-tasks-page-_ vs before-tasks-page-* |
| 2   | Shared NOW for Spec/Task                                                         | Row = title → state (coloured) → step · provider · age → actions; actions beside on wide, always under the text on narrow. Task NOW: header = step + "Step n of m" + `Workflow ›` (never hidden; PL and 375 checked); the row is headless (state leads). No Goal/Then/"is doing this step", no "Continues by itself". Last completed names the Task (Spec) or the step (Task). States read as states ("Changes requested"), not verbs                                                                    | after-spec-_, after-task-_                                       |
| 3   | Progress bars                                                                    | Phase bar and Task bar share one grid and the full width; Execution centred on its segment; done green, working now blue, started-not-running light blue, rest one track; legend "1 working now · 1 started · 3 ready to start"                                                                                                                                                                                                                                                                          | after-spec-ordinary-1500(-dark)                                  |
| 4   | Sessions                                                                         | Kind first in the meta: Task / Specification / Ad hoc (no ids); title clamped to 2 lines; newest activity first; header All sessions + `+`. On a Task's own screen the Task is implied: rows are named "Implementation · attempt 2". Sessions page: removable "Task: <title>" chip, "2 of 8 sessions", Show all sessions, New session                                                                                                                                                                    | after-sessions-task-filter-_, after-task-_                       |
| 5   | Task screen side sections                                                        | Task scope one collapsed row above NOW; Depends on compact; Context 3 + Show all 6; Documents/Notes headers identical; 320 px side column from 1040 px content                                                                                                                                                                                                                                                                                                                                           | after-task-1500, -375-touch                                      |
| 6   | Workflow panel → vertical stepper                                                | See below; Spec steps other than the current one show titles and done summaries only (what today's reads carry)                                                                                                                                                                                                                                                                                                                                                                                          | after-panel-_, panel-_                                           |
| 7   | Coherent fixtures                                                                | One timeline (see Data)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | all                                                              |

Review minors: "Current" is a muted label, not link-coloured (F9); title links, "Review" and
"2 earlier results" carry the shared hit-area recipe (≥ 24 px, 44 px on touch) (F8); the PL
Secondary header no longer wraps (F10 — it is the production header now).

## Workflow panel — what each element does

- **Header**: workflow title + "Step n of m" (declared position, not progress).
- **Done step** (green check): "result · N attempts · age"; click expands the attempt list
  (attempt, result → target, who, age). Information only.
- **Current step** (card): status line (attempt · who · since), arrival line ("Back here: Changes
  requested in Review · 3 hours ago" + `View feedback ›`), goal, `N earlier attempts`, then what
  happens next: results as neutral text with a direction glyph (↓ next, ⚑ finish, ↶ back). Wait
  step: "7 of 12 tasks still open · See tasks ›", "Then: Automatically → Close". Result waiting for
  confirmation: the proposed result + "Confirm or reject it in Now." (no duplicate buttons).
- **Return** — the only operation in the panel: `Return to Design` (one target) / `Return to an
earlier step` (several) opens the existing ReturnStepDialog; the helper says what you choose and
  that nothing changes until you confirm. Held: disabled with the visible reason (work being
  committed, agent stopping, outcome unknown, return already requested, stale view).
- **Todo step**: its results where known ("Not reached yet" for Spec steps), "Ran before: … · age"
  after a loop.
- **Execution history ›** opens the existing history; **Definition details** (disclosure) holds
  workflow id, version, revision, step ids — the only technical metadata.

## Settled (per review, no owner input needed)

1. Spec non-current steps: ship with existing data (titles, done summaries, current goal/results).
2. Tasks page: same row/group header component as the Overview's Tasks section.
3. "Step n of m" stays (declared position); attempts are shown on the step.
4. Return offered in the panel and in NOW's ⋯, both opening the same ReturnStepDialog.
5. Step titles as authored (definition data), also in Polish.

## The one owner question — F2: Spec Overview layout at desktop width

On an ordinary day the Spec Overview's Secondary holds Documents (3), Documentation (one link) and
Details (two lines) — about 350 px next to ~1900 px of Main.

- **A — keep Main + Secondary** (as decided): `after-spec-ordinary-1500.png`,
  `after-spec-ordinary-A-1340.png`, `after-spec-busy-1500.png`, `after-spec-busy-A-1340.png`.
- **B — one column on the Spec Overview** (Secondary's sections after Tasks; the Task screen keeps
  two columns, its side sections are substantial): `after-spec-ordinary-B-1500.png`,
  `after-spec-ordinary-B-1340.png`, `after-spec-busy-B-1500.png`, `after-spec-busy-B-1340.png`.
- 375 is the same for both (`after-spec-*-375-touch.png`).

**Recommendation: A.** The column is short, but it holds what you look up while working
(documents, the workflow link, the revision); in A it stays at the top beside NOW, in B it moves
below the twelve Task rows, about 1,700 px down. A also keeps the Overview and the Task screen on
one layout rule. B is better only if the empty band under Details bothers you more than reaching
the documents.

## Data (read-only projections; no Engine/Runtime change)

- **Exist today**: G1 Last completed (`recentResults`), G5 Session ↔ Task/Specification/ad hoc +
  step/attempt (`ListAssociation`, `agentStep`), G6 activity order (`lastActivityAt`).
- **Derivable**: G2 started vs working — `activeWorks` (running) + Task row `facts.position`
  (started, idle); idle Tasks' step titles from `TaskTypeOption.workflow.steps`.
- **Missing**: G3 goals/results of the Spec steps the run is not at — the mock ships without them.

## Mock mechanics

`ProductionShell.stories-support.tsx` runs the routed production app over faked Runtime ports fed
from the mock's day and portals the mock content over the production content it replaces (hidden,
still mounted). Fixtures: `fixtures.stories-support.ts`, `dayData.stories-support.ts`; copy:
`copy.stories-support.ts`. Not covered by tests or lint (mock).
