---
id: ideas.specflow-ui.task-scope-readiness.mock
type: engineering
title: Task scope readiness (#361) — UI mock for owner acceptance
status: draft
scope: specflow
areas: [ui, workflow]
tags: [task-md, scope, breakdown, gates, new-task, storybook-mock, screenshots]
read_when:
  - accepting or changing the UI of issue 361 (task scope readiness before breakdown completes)
  - implementing the New task scope field, Use as scope, or the breakdown's task scope gate in the UI
summary: >
  Storybook mock, for owner acceptance, of the three small UI parts of issue 361: an optional Task
  scope field in New task, "Use as scope" on the Task scope row while task.md has only its initial
  content, and how the breakdown's unmet task scope gate lists the Tasks to fix. Each element with
  its states, at most two variants with a recommendation, screenshots at 1500 and 375, and the open
  owner questions.
related:
  - ideas.specflow-ui.overview-work-orchestration.task-scope-proposal
  - ideas.specflow-ui.overview-work-orchestration.task-scope
  - product.specflow.ui.interaction-model
---

# Task scope readiness (#361) — UI mock

A mock for owner acceptance, not a contract yet. Nothing here changes production behaviour: the
real screens render the additions only inside the Storybook stories
`SpecFlow/Screens/Task scope readiness (mock #361)`
(`packages/specflow-ui/src/mocks/task-scope-readiness/`), switched on by a story-only context. The
branch `mock/361-task-scope-readiness` is not for merging.

Owner decisions this mock follows (issue 361):

- A workflow may declare a breakdown exit gate: every draft Task the step produced has a prepared
  scope, that is `task.md` is no longer "initial content only".
- Initial content can be accepted as scope without changing it ("Use as scope" removes the
  initial-content marker). Manual Tasks are never blocked: without the gate nothing is required.
- Minimal UI: no redesign, reuse what exists, show only what is needed.

Screenshots are light theme unless named `dark`; `375` ones are a touch phone at scale 2 and show the
whole page. Step and Task titles stay in English in the PL shots: they are definition and Runtime
data, not UI text.

## 1. New task: optional Task scope

The New task dialog gets one optional field after Summary. What is typed is sent as the Task's
document (`task.md`, already accepted by the create command). Empty sends nothing and the Task gets
its initial content (title and summary), as today. Summary stays the one-line list text; its hint now
points at the new field ("Write the detail in Task scope").

### Variant A (recommended): the field is always there

![A, empty](screenshots/01-new-task-a-empty-1500.png)
![A, filled](screenshots/02-new-task-a-filled-1500.png)

| 375                                                | 375, Polish                                              |
| -------------------------------------------------- | -------------------------------------------------------- |
| ![A 375](screenshots/03-new-task-a-filled-375.png) | ![A 375 PL](screenshots/04-new-task-a-filled-375-pl.png) |

- Plain text area (markdown, monospace), 8 rows, resizable; hint: "Markdown, saved as the task
  document (task.md). Leave it empty to start from the title and summary; you can write it later."
- Why recommended: the owner asked that New task lets the person give scope; a visible empty field
  costs a quick Task nothing (it is optional and says so), and the person sees where the detail goes
  while writing the summary.
- Cost: the dialog is taller; at 375 it scrolls (it already did with dependencies).

### Variant B: the field behind a disclosure

![B, collapsed](screenshots/05-new-task-b-disclosure-1500.png)

- "Task scope (optional) ⌄" (the shared disclosure toggle) reveals the same field.
- Keeps the dialog as short as today; the field is easy to miss, so Tasks are still created with
  initial content only and the gate later asks for them.

## 2. Task scope row: Use as scope

The Task scope row from #357 (Task screen identity) keeps its layout. While `task.md` holds only its
initial content, the row offers **Use as scope** next to the pencil's Edit.

### Variant A (recommended): a text action on the label line

![A](screenshots/06-scope-row-a-1500.png)

### Variant B: a small secondary button beside the pencil

![B](screenshots/07-scope-row-b-button-1500.png)

A reads as part of the sentence ("Initial content only · … Use as scope") and adds no new control
weight to the identity band; B is easier to hit but puts a button into a row that has none, beside
the page's primary action below.

### States (variant A)

| State                                        | What the row shows                                                                                                                                                                                                                          | Screenshot                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial content, a gate needs it             | "Initial content only · needed to finish Break the solution down" in the attention tone (the Documents list's existing words), Use as scope, pencil                                                                                         | [06](screenshots/06-scope-row-a-1500.png), [375](screenshots/08-scope-row-a-375.png), [375 PL](screenshots/18-scope-row-a-375-pl.png), [dark](screenshots/19-scope-row-a-1500-dark.png) |
| Initial content, no gate (quick manual Task) | "Initial content only" neutral, as today, plus Use as scope                                                                                                                                                                                 | [09](screenshots/09-scope-row-no-gate-1500.png)                                                                                                                                         |
| Use as scope pressed                         | the action reads "Saving…" and is disabled until the answer                                                                                                                                                                                 | [10](screenshots/10-scope-row-pending-1500.png)                                                                                                                                         |
| After Use as scope                           | exactly like any prepared scope: "Task scope task.md", disclosure; expanding shows the initial text                                                                                                                                         | [11](screenshots/11-scope-row-accepted-1500.png), [12](screenshots/12-scope-row-accepted-expanded-1500.png)                                                                             |
| Editing                                      | the pencil opens the existing document editor in the Secondary (a stacked screen on the phone); the row does not change while editing; a save that changes the text makes the row a prepared scope, a save of the same text changes nothing | [13](screenshots/13-scope-row-editing-1500.png), [375](screenshots/14-scope-row-editing-375.png)                                                                                        |
| Refused after the press (another change won) | the row stays, danger note under it: "Not saved: another change is in progress. Try again in a moment."; Use as scope stays for the retry                                                                                                   | [15](screenshots/15-scope-row-refused-busy-1500.png)                                                                                                                                    |
| Held by the agent's uncommitted work         | said before any action, no pencil and no Use as scope: the editor's existing note "The agent's work on this document in … is not committed yet, so it cannot be edited until it is …"                                                       | [16](screenshots/16-scope-row-held-375.png)                                                                                                                                             |
| Archived Specification                       | the existing read-only note, no pencil, no Use as scope                                                                                                                                                                                     | [17](screenshots/17-scope-row-archived-1500.png)                                                                                                                                        |

**After acceptance, no trace on the row (recommended).** The owner decision is that acceptance
removes the initial-content marker, so the content is from then on simply the Task's scope; a
permanent "accepted initial content" label would keep reporting a state the person already settled,
on every visit. If a record is wanted, it belongs to the Task's history (see question Q3), not to the
row.

**No confirmation dialog.** Use as scope changes no text and is not destructive: the scope can be
edited at any time afterwards.

## 3. The breakdown's gate: draft Tasks with initial content only

Today an unmet exit gate shows in Now's "Done when" checklist (`GateList`), the same list the Finish
dialog shows, and Finish step waits in ⋯ "available once this is met" while no gate fix exists. This
mock keeps all of that and adds only the gate's own line and, under it, which Tasks are meant.

Gate line (EN / PL): "Every new task has a prepared scope · not yet · 2 tasks have initial content
only:" / "Każde nowe zadanie ma przygotowany zakres · jeszcze nie · 2 zadania mają tylko treść
początkową:". Met: the line with the green check, Finish step leads again
([28](screenshots/28-gate-met-1500.png)).

### Variant A (recommended): the Tasks as links under the gate line

![A](screenshots/20-gate-a-links-1500.png)

| 375                                           | 375, Polish                                         |
| --------------------------------------------- | --------------------------------------------------- |
| ![A 375](screenshots/21-gate-a-links-375.png) | ![A 375 PL](screenshots/22-gate-a-links-375-pl.png) |

- Each Task title is a link to its Task screen (the same link list as Now's existing "It cannot
  continue now: …" note). There the scope row says why ("needed to finish Break the solution
  down") and offers Edit and Use as scope (§2).
- One Task left: singular wording ([25](screenshots/25-gate-a-one-left-1500.png)). Dark:
  [23](screenshots/23-gate-a-links-1500-dark.png). The ⋯ menu with Finish step held, unchanged:
  [24](screenshots/24-gate-a-finish-held-1500.png).
- The same list is what the Finish dialog would show; a link there would close the dialog and keep
  the draft, as the existing gate fixes do.

### Variant B: a mark on each Task row instead

![B](screenshots/26-gate-b-rows-1500.png) ([375](screenshots/27-gate-b-rows-375.png))

- The gate line only counts ("They are marked in Tasks."); each failing row in the Tasks section gets
  an attention line "Task scope: initial content only".
- Works when Tasks are visible below Now; at 375 the marked rows are far below the gate and the gate
  line names nothing to tap. It also adds a new row line type to the shared Task row.

**Recommendation: A.** It answers "which Tasks?" where the person reads the blocker, at every width,
without a change to the shared Task row.

**Observed, not changed:** while the gate is unmet and offers no one-step fix, the projection makes
New task the only button, so it renders primary (the existing action rule, same as other gates
without a fix). This mock leaves it; see Q4.

## Open questions for the owner

Each question restates its context so it can be answered on its own.

- **Q1. New task field: always visible (A) or behind "Task scope (optional)" (B)?** The New task
  dialog gets an optional markdown field sent as task.md; empty keeps today's initial content.
  A shows the field always (taller dialog, scrolls at 375), B hides it behind a disclosure (short
  dialog, easy to miss). Recommendation: A.
- **Q2. Use as scope: text action (A) or small button (B) on the Task scope row?** While task.md has
  only its initial content, the row offers Use as scope next to the pencil. A is a link-style action
  in the row's sentence; B is a secondary button beside the pencil. Recommendation: A. Also: should
  Use as scope be offered on every Task with initial content (mock: yes, also without a gate, so a
  quick Task can be settled too), or only while a gate needs it (less noise on quick manual Tasks,
  but then the person cannot settle it in advance)?
- **Q3. Any trace after Use as scope?** Accepting initial content removes the marker; the mock then
  shows the row like any prepared scope, with no "accepted" label. Recommendation: no trace on the
  row; if a record is needed, the Task history shows "Initial content used as scope" (needs the
  operation to be recorded as a history event; backend to confirm). Do you want that history entry?
- **Q4. Main action while the scope gate is unmet.** On the breakdown's Now, with the gate unmet,
  Finish step waits in ⋯ (existing behaviour) and New task becomes the only, primary, button. Keep
  it (recommended: it is the existing rule and the checklist lists what to fix), or should the first
  failing Task's "Open …" become the main action, like "Open behaviour.md" for a document gate?
- **Q5. Gate presentation: Task links under the gate line (A) or a mark on each Task row (B)?** When
  the breakdown cannot finish because draft Tasks hold only initial content, A lists the Tasks as
  links in Now's "Done when" (and the Finish dialog); B only counts there and marks the rows in the
  Tasks section. Recommendation: A.

## Implementation notes (after acceptance)

- Copy is in `en.json`/`pl.json` under `taskAuthoring.newTask.scope*`, `taskAuthoring.scope.*`,
  `workflowExecution.gate.taskScope*` (and `taskOverview.row.scopeInitialOnly` for variant B only).
- Data the UI needs and does not have yet: the "accept initial content" command and its refusals;
  the gate facts with the failing Task ids and titles (the mock fakes a gate by id); whether the
  Task's task.md is needed by a gate and by which step (the scope row's "needed to finish …").
  Backend planning owns their exact contracts.
- The mock's code in `NewTaskDialog`, `TaskScopeRow`, `GateList` and `TaskRow` is marked
  `MOCK (#361)` and is replaced by the real implementation.
