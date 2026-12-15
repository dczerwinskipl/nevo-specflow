---
id: ideas.specflow-ui.overview-work-orchestration.review
type: engineering
title: Specification and Task Overview — work orchestration mock, independent UX review
status: draft
scope: specflow
areas: [ui, workflow]
tags: [overview, now, mobile, storybook-mock, review, tasks, sessions]
read_when:
  - deciding the open O4 and O5 questions of the Overview redesign
  - implementing the redesigned Specification or Task Overview
summary: >
  Independent UX review of the Overview work-orchestration Storybook mock across four design
  rounds. The v4 verdict is owner-decision-required: O4 (progress D vs B) and O5 (task scope
  authority) remain open. The review also lists the minor items to hand over to implementation.
related:
  - ideas.specflow-ui.overview-work-orchestration.design
  - ideas.specflow-ui.overview-work-orchestration.task-scope
  - ideas.specflow-ui.overview-work-orchestration
---

# Overview work orchestration: independent UX review

The reviewer was independent (the `nevo-agents:reviewer` profile) and judged renders first:

- designer shots, plus live Storybook flows at 375 px (touch-emulated) and about 1500 px;
- code spot-checks;
- the design rationale, read last.

This is a review of an idea, not a product rule.

## Rounds 1–3 in short

| Round | Verdict          | Material findings                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| v1    | changes-required | **M1–M6** (first read). All six were fixed in v2.                                                                                                                                                                                                                                                                                                                                                                                         |
| v2    | changes-required | **N1:** Stop agent and the executor were dropped. **N2:** attention commands were not mapped to real actions ("Resume session" was misleading). **N3:** ordinary Spec steps kept the old NowBlock, with the action under the history. **N4:** a stale page kept commands live. Minors: closing the launch dialog during "Starting…" allowed a duplicate launch; two filled Commit buttons; tall Next rows on phones; "1 earlier results". |
| v3    | pass             | Everything was fixed, as listed below the table. The open owner decisions were O1–O6.                                                                                                                                                                                                                                                                                                                                                     |

How v3 fixed the v2 findings:

- **N1:** every agent row has an executor line, and Stop agent sits next to Open session.
- **N2:** every command maps to an existing action. The mapping was spot-checked in code:
  - `stopAgentExecution`, `takeOverAgentExecution`, `confirmResult` and `rejectResult`;
  - Continue as "Resume agent";
  - `managedSessionsApi.reconcile` as Check outcome;
  - `resume-task` and `cancel-task`.
- **N3:** Spec steps use the shared row.
- **N4:** a stale page disables commands and explains why in the notice.
- **The minors:**
  - closing the launch dialog keeps the row pending;
  - there is a single filled Commit;
  - the Next rows on phones are shorter;
  - "1 earlier result" is singular.

## v4 verdict

**owner-decision-required.** Only O4 and O5 remain open. In the first v4 pass, D had one material
finding, F1. The designer fixed it, and the re-check below confirms the fix.

## Owner requirements checked in the render (v4)

| Requirement                                                | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| O1 = A: agent is the primary executor                      | Met. Run with agent is the primary; Start myself is secondary (Task screen, ordinary step).                                                                                                                                                                                                                                                                                                                                                                              |
| O2 = A: full grouped Tasks, Done collapsed                 | Met (02, 76b).                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| O3 = A: 1040 boundary, hysteresis, open panels             | Met. My own resize sweep on `default` showed: viewport 1340 (content 1039) gives 1 column, 1341 (1040) gives 2. Shrinking, it stays at 2 down to 1325 (content 1024) and drops to 1 at 1324 (1023). Growing again, 1330 gives 1 and 1341 gives 2, with no flicker. With Workflow or Activity history opened at 1500, the boundary falls between viewports 1698 (1 column) and 1699 (2). Long names give 1 column at 1340 and 2 at 1342. No horizontal overflow anywhere. |
| O6 = A: at most 3 Next in total, continuations first       | Met. `spec-continuations` shows the two Ready-for-review continuations before the fresh start, then "All ready tasks ›" on the label line. `spec-last-completed-manual-other-task` puts T-13's Review first.                                                                                                                                                                                                                                                             |
| Empty NOW groups never rendered                            | Met. `shots.log` reports 0 empty groups in every shot with NOW. I checked visually that `spec-terminal-task` has no In progress group and the Task screen with another Task's manual work has no Next group.                                                                                                                                                                                                                                                             |
| Sessions collection does not drop recent sessions          | Met. It shows the newest 4 by activity, including the ones NOW links to: `sessionsShown` is min(4, total) in every shot, and the active attempt 2 is listed first in 100a.                                                                                                                                                                                                                                                                                               |
| Last completed across the whole spec, manual work included | Met. 100a shows a manual completion on another Task (actor "You", no Open session link). 101a shows a Specification-level "Tasks approved". 47a shows "Approved · task done" by You. On the Task screen it stays filtered to the Task (102).                                                                                                                                                                                                                             |
| Slimmer NOW                                                | Met. "All ready tasks ›" and "N earlier results" are on the label lines, and the Last completed links are in the row's command slot. Sessions heading at 375 with touch, my measurement: v3 1156 → v4 B 1112 / D 1135 (design: 1108 / 1131).                                                                                                                                                                                                                             |
| O4 D vs B at 375 touch and 1500, EN and PL                 | Both render without overlap. The Polish labels Przygotowanie / Realizacja / Zakończenie fit at 375. D costs +23 px at 375 and +11 px at 1500. See F1.                                                                                                                                                                                                                                                                                                                    |
| Task scope row                                             | Findable: it sits directly under the summary. The label, the expand control and the edit pencil are each 44 px with touch. A tap expands task.md in place (Scope / Acceptance criteria / Out of scope) with `aria-expanded` set. The mock makes no claim about what the agent reads, and the "Always first" wording is gone from the mock's Context section.                                                                                                             |
| Regressions across states                                  | None found. Unknown outcome (no primary; "Waits until T-07's outcome is known"), stale, running/Stop, on hold, question, git blocker (one filled Commit), no-tasks and the launch flow all keep their v3 behaviour, shown across the whole screen.                                                                                                                                                                                                                       |

## Findings

### F1 (material, applies only if O4 = D): the phase bar and the Task bar use the same greys with different meanings

The two bars sit next to each other in D, and their colours do not mean the same thing:

| Colour     | In the phase bar          | In the Task bar |
| ---------- | ------------------------- | --------------- |
| dark grey  | finished preparation step | ready to start  |
| light grey | not started               | waiting         |
| green      | not used                  | done            |

A reader who has just learned "green = done" from the Task bar reads the grey Preparation steps as
"not done". This conflicts with "semantics over compactness".

If D is chosen, done steps must use the done colour, or the phase bar must use a neutral scale
that the Task bar does not use. Either way, check D at 375 and 1500 again.

This finding does not block B.

### No other material findings

The design document matches the renders. It presents the redesign as a proposal: the normative
docs are untouched, and §9 lists them as impacts to apply during implementation. Where it states
current behaviour, the statements are backed by code and the task-scope analysis:

- the brief pastes the summary;
- task.md is only a context path;
- the command mapping.

## Minor items for the implementation handoff

1. **design.md §5 states the "Primary rule" twice.** The second copy adds "continuations first"; keep only that one.
2. **The count in the progress line disagrees with the Next count.** With continuations present, the line says "3 ready to start" while the group says "Next 5" (`spec-continuations`). Either count the same set, or label the line as fresh starts.
3. **D replaces "4 ready to start" with "1 in progress".** Decide which count the progress line carries, together with item 2.
4. **The collapsed Task scope row uses a right chevron (›), which reads as navigation.** It expands in place, so use the down/up disclosure chevron, as in the expanded state.
5. **"Always first" is still on task.md in production.** `en.json` `alwaysFirst` stays on the Task Context section, and an explicit context list can omit task.md. Settle the label together with O5/G7. design.md §1 "Removed claim" applies to the mock only.
6. **Polish workflow step names are untranslated.** "Waiting for tasks" stays English in PL. This is workflow data, not UI copy.
7. **Carry-overs from v3:**
   - the `commitEmphasis` prop (F7) replacing the mock's class swap;
   - the coarse-pointer 44 px minimum for DS `Button size="sm"` and `TextAction`;
   - per-row checkout hold (G9);
   - per-row command availability (G2), so the UI does not guess which rows an unknown outcome blocks.

## Re-check after fixes

This was a narrow re-check from the renders (76a, 74, 77a–c, 11, 50/110a), not a new round.

- **F1 is resolved.** The phase bar now uses the Task bar's colours: done preparation steps are green, the current phase is blue and future steps are an empty track. Grey no longer means two different things. This holds at 1500 and at 375 in Polish.
- **Minors 1–5 are fixed.**
  1. design.md states the primary rule once.
  2. The counts line reads "N in progress · N ready to start" in both B and D, and in `spec-continuations` it adds up to the Next count (2 + 3 = Next 5).
  3. D carries the same pair of counts as B.
  4. The collapsed Task scope row shows a disclosure chevron (⌄).
  5. design.md ties "Always first" in production to O5.
- **One leftover wording note for the implementation handoff, not a finding.** The continuations count as "in progress" in the counts line but are listed under Next. The arithmetic is consistent. If dogfooding shows confusion, label them in the counts line as "waiting for their next step".

**Final verdict: owner-decision-required on O4 and O5 only.** No material findings remain, including for D.

## Remaining owner decisions

- **O4: progress form.**
  - **B:** "Now" header + step title + Task bar (74, 77b).
  - **D:** the step title as card header, a Preparation / Execution / Finish phase bar, then the Task bar (76a/b, 77a/c).
  - D needs the workflow definition read with step kinds (G3) and costs +23 px on phones.
  - If D: define the fallback for workflows without a wait-for-tasks step (F1 is fixed).
- **O5: task scope authority.** v4 follows the owner's direction: task.md is the scope, the summary is one line, and the Task scope row expands task.md. Still to decide:
  - which of summary and task.md is authoritative, and who edits it when;
  - whether the brief must name task.md as the scope and always keep it first in a Task's context (today it does not; see the task-scope analysis).
