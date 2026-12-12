---
id: ideas.specflow-ui.overview-work-orchestration.final-screens
type: engineering
title: Specification and Task Overview — final screens of PR 357 (before / after)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, tasks, sessions, workflow-panel, screenshots]
read_when:
  - checking what PR 357 changed on the Specification Overview, the Task screen and the Workflow panel
summary: >
  Before (main at the merge base) / after (the production components of PR 357, after the visual
  round) screenshots of the Specification Overview, the Task screen, the Workflow panel, the Return
  dialog, the Tasks page and the Task-filtered Sessions page.
related:
  - ideas.specflow-ui.overview-work-orchestration.owner-visual-review
  - ideas.specflow-ui.overview-work-orchestration.visual-round-screens
---

# Final screens: before / after

"Before" is `main` at the merge base (`6f16c4449`); "after" is PR 357 at `e740c86d7`. Both are the
production Storybook stories (demo data). Phone shots are 375 px with touch emulation at device
scale 2; wide shots are 1500 px at device scale 1. The visual round's decisions are in
[owner-visual-review.md](../../owner-visual-review.md).

## Specification Overview

Before: `Specification control center` › Default (Secondary closed). After: `Specification NOW` ›
Ordinary day.

| Before                         | After                                  |
| ------------------------------ | -------------------------------------- |
| ![](before/spec-1500.png)      | ![](after/spec-ordinary-1500.png)      |
| ![](before/spec-375-touch.png) | ![](after/spec-ordinary-375-touch.png) |
| ![](before/spec-1500-dark.png) | ![](after/spec-ordinary-1500-dark.png) |

After only:

| State                                                    | After                                    |
| -------------------------------------------------------- | ---------------------------------------- |
| Polish · 1500 (the before story had no Polish variant)   | ![](after/spec-ordinary-pl-1500.png)     |
| Busy day, twelve Tasks · 1500                            | ![](after/spec-busy-1500.png)            |
| Busy day, twelve Tasks · 375                             | ![](after/spec-busy-375-touch.png)       |
| Next start held while the agent holds the checkout · 375 | ![](after/spec-start-held-375-touch.png) |

## Task screen

Before: `Task authoring` › Started task. After: `Task authoring` › Ordinary day and Ordinary day
continuation.

| Before                         | After                                  |
| ------------------------------ | -------------------------------------- |
| ![](before/task-1500.png)      | ![](after/task-ordinary-1500.png)      |
| ![](before/task-375-touch.png) | ![](after/task-ordinary-375-touch.png) |

Continuation (Review ready to start) · 375: ![](after/task-continuation-375-touch.png)

## Workflow panel

New in this PR (before, Return and the workflow history were in the Now `⋯` menu).

| State                                                | After                                       |
| ---------------------------------------------------- | ------------------------------------------- |
| Task, first attempt, in the shell · 1500             | ![](after/panel-task-simple-1500.png)       |
| Task, first attempt, own screen · 375                | ![](after/panel-task-simple-375-touch.png)  |
| Task rework, attempt 2 (stepper only) · 375          | ![](after/panel-task-rework-375-touch.png)  |
| Specification waiting for tasks, in the shell · 1500 | ![](after/panel-spec-waiting-1500.png)      |
| Specification waiting for tasks, own screen · 375    | ![](after/panel-spec-waiting-375-touch.png) |
| Return dialog · 1500                                 | ![](after/return-dialog-1500.png)           |

## Tasks page

`Specification control center` › Tasks page on both sides.

| Before                               | After                               |
| ------------------------------------ | ----------------------------------- |
| ![](before/tasks-page-1500.png)      | ![](after/tasks-page-1500.png)      |
| ![](before/tasks-page-375-touch.png) | ![](after/tasks-page-375-touch.png) |

## Sessions filtered by Task

New in this PR (before, the Sessions page had no Task filter).

| Width | After                                         |
| ----- | --------------------------------------------- |
| 1500  | ![](after/sessions-task-filter-1500.png)      |
| 375   | ![](after/sessions-task-filter-375-touch.png) |
