---
id: ideas.specflow-ui.task-scope-readiness.final-screenshots
type: engineering
title: Task scope readiness (#361) — final screenshots
status: draft
scope: specflow
areas: [ui, workflow]
tags: [task-md, scope, breakdown, gates, new-task, screenshots]
read_when:
  - checking how the implemented UI of issue 361 looks against the accepted mock
summary: >
  Screenshots of the production UI for issue 361: the Task scope field in New task, Use as scope on
  the Task scope row in each state, and the breakdown's drafts gate listing the Tasks to fix (also
  in the Finish dialog with a failing draft unticked, and on another document type).
---

# Task scope readiness: final screenshots (#361)

These screenshots show the production UI, rendered from production Storybook stories at deviceScaleFactor 2.
The "before" reference is the accepted mock on branch `mock/361-task-scope-readiness` (commit 74ca514a9).
Its screenshots are in `docs/ideas/specflow-ui/task-scope-readiness/screenshots/` on that branch.

| File                                 | What it shows                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 01-new-task-1500                     | New task with the optional Task scope field after Summary                                                                                                                                              |
| 02-new-task-375                      | The same form on a 375 touch screen                                                                                                                                                                    |
| 03-new-task-375-keyboard             | 375 × 420 viewport, close to the open on-screen keyboard: the form body scrolls and the actions stay reachable                                                                                         |
| 04-scope-row-needed-1500             | Task scope row: initial content only, needed for the current step, with "Use as scope"                                                                                                                 |
| 05-scope-row-no-gate-1500            | Initial content only without a gate: the action is still offered                                                                                                                                       |
| 06-scope-row-preview-1500            | The row disclosure used as a preview of the initial content                                                                                                                                            |
| 07-scope-row-saving-1500             | "Use as scope" pending ("Saving…")                                                                                                                                                                     |
| 08-scope-row-accepted-1500           | After accepting: the ordinary row, with no extra label or trace                                                                                                                                        |
| 09-scope-row-editing-1500            | The pencil opens task.md in the Secondary editor                                                                                                                                                       |
| 10-scope-row-refused-busy-1500       | Refused because another change is in progress                                                                                                                                                          |
| 11-scope-row-agent-held-1500         | Unavailable because an agent's work is not committed, with the reason and what to do. In Documents, task.md keeps the short "Initial content", as in the Specification's Documents list                |
| 12-scope-row-archived-1500           | Archived Specification: read-only, no action                                                                                                                                                           |
| 13-scope-row-needed-375              | Scope row at 375                                                                                                                                                                                       |
| 14-scope-row-needed-375-pl           | Scope row at 375 in Polish: "Akceptuj zakres"                                                                                                                                                          |
| 15-scope-row-needed-1500-dark        | Scope row in dark theme                                                                                                                                                                                |
| 16-gate-two-tasks-1500               | Specification Now with the drafts gate unmet: 2 Task links, one per line; "Prepare scope" (opens the first failing Task) is the primary action and New task is quiet                                   |
| 17-gate-many-collapsed-1500          | 5 failing Tasks: the first 3, one per line, and "Show 2 more"                                                                                                                                          |
| 18-gate-many-expanded-1500           | The same list expanded                                                                                                                                                                                 |
| 19-gate-two-tasks-375                | Drafts gate at 375                                                                                                                                                                                     |
| 20-gate-two-tasks-375-pl             | Drafts gate at 375 in Polish ("Przygotuj zakres"). The condition text is the workflow's declared label, so it is not translated.                                                                       |
| 21-gate-two-tasks-1500-dark          | Drafts gate in dark theme                                                                                                                                                                              |
| 22-gate-finish-dialog-1500           | Finish dialog: the failing Tasks as links under the gate, one per line, and the step's own drafts as its keep-or-cancel checklist                                                                      |
| 22b-gate-finish-dialog-unticked-1500 | Finish dialog with three drafts, only the last at its initial content, unticked: the finish cancels it, so the gate is met and Finish step is available                                                |
| 23-gate-met-1500                     | Drafts gate met: Finish step is the primary action again                                                                                                                                               |
| 24-gate-test-plan-1500               | A drafts gate on another document type (`test-plan`, Verification section, past its initial content): the label and the hint name that document and both conditions; the primary action is "Open task" |
