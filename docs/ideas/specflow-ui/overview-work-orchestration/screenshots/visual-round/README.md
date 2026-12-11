---
id: ideas.specflow-ui.overview-work-orchestration.visual-round-screens
type: engineering
title: Specification and Task Overview — visual round before/after screens (owner acceptance)
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, tasks, sessions, workflow-panel, screenshots]
read_when:
  - accepting the visual round of the Overview redesign in PR 357
summary: >
  Before (current production) / after (reviewed mock) whole-screen screenshots answering the
  owner's visual review, plus the Workflow panel stepper states. One decision: side column A or B.
related:
  - ideas.specflow-ui.overview-work-orchestration.visual-round-design
  - ideas.specflow-ui.overview-work-orchestration.owner-visual-review
---

# Visual round: before / after

"Before" is the current production render; "after" is the independently reviewed mock inside the
production shell, on one coherent ordinary-day timeline. Handover:
[visual-round-design.md](../../visual-round-design.md).

## Decision: Specification Overview side column (only visible at 1500; at 1340 both are one column)

**A — keep two columns (recommended)**

![A ordinary](after-spec-ordinary-1500.png)

**B — one column on the Specification Overview**

![B ordinary](after-spec-ordinary-B-1500.png)

Busy day: [A](after-spec-busy-1500.png) · [B](after-spec-busy-B-1500.png)

## Specification Overview

| Before                         | After                                  |
| ------------------------------ | -------------------------------------- |
| ![](before-spec-1500.png)      | ![](after-spec-ordinary-1500.png)      |
| ![](before-spec-375-touch.png) | ![](after-spec-ordinary-375-touch.png) |
| ![](before-spec-pl-1500.png)   | ![](after-spec-ordinary-pl-1500.png)   |
| ![](before-spec-1500-dark.png) | ![](after-spec-ordinary-1500-dark.png) |

Busy (needs you): ![](after-spec-busy-375-touch.png)

Before breakdown: ![](after-spec-before-tasks-1500.png)

## Task screen

| Before                         | After                         |
| ------------------------------ | ----------------------------- |
| ![](before-task-1500.png)      | ![](after-task-1500.png)      |
| ![](before-task-375-touch.png) | ![](after-task-375-touch.png) |

After, PL: ![](after-task-pl-1500.png)

After, rework (attempt 2): ![](after-task-rework-1500.png)

After, result waiting for confirmation: ![](after-task-confirm-1500.png)

## Workflow panel

| Before                                   | After                               |
| ---------------------------------------- | ----------------------------------- |
| ![](before-task-inspector-1500.png)      | ![](after-panel-task-1500.png)      |
| ![](before-spec-inspector-1500.png)      | ![](after-panel-spec-1500.png)      |
| ![](before-spec-inspector-375-touch.png) | ![](after-panel-spec-375-touch.png) |

Task on a phone: ![](after-panel-task-375-touch.png)

### Panel states

- Simple: ![](panel-task-simple-1500.png)
- Rework (earlier attempt expanded): ![](panel-task-rework-1500.png) · dark ![](panel-task-rework-1500-dark.png)
- Result waiting for confirmation: ![](panel-task-confirm-1500.png)
- Return dialog: ![](panel-task-return-dialog-1500.png) · phone ![](panel-spec-return-dialog-375-touch.png)
- Return unavailable, with reason: commit pending ![](panel-return-held-commit-1500.png) ·
  agent stopping ![](panel-return-held-stopping-1500.png) · outcome unknown
  ![](panel-return-held-unknown-1500.png) · return requested ![](panel-return-held-requested-1500.png) ·
  out of date ![](panel-return-held-stale-1500.png)
- Specification reached by a return: ![](panel-spec-by-return-1500.png)
- Specification review branch: ![](panel-spec-review-branch-1500.png)
- Definition details open: ![](panel-task-definition-details-1500.png)
- Long names: ![](panel-task-long-names-1500.png) · phone ![](panel-task-long-names-375-touch.png)
- Polish: ![](panel-task-pl-1500.png) · phone ![](panel-spec-pl-375-touch.png)

## Tasks page (same rows and groups as the Overview)

| Before                               | After                               |
| ------------------------------------ | ----------------------------------- |
| ![](before-tasks-page-1500.png)      | ![](after-tasks-page-1500.png)      |
| ![](before-tasks-page-375-touch.png) | ![](after-tasks-page-375-touch.png) |

## Sessions filtered by a Task

| Before                                         | After                                         |
| ---------------------------------------------- | --------------------------------------------- |
| ![](before-sessions-task-filter-1500.png)      | ![](after-sessions-task-filter-1500.png)      |
| ![](before-sessions-task-filter-375-touch.png) | ![](after-sessions-task-filter-375-touch.png) |
