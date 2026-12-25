---
id: adr.0040-findings-of-a-workflow-run
type: adr
title: 'Findings of a workflow run keep their state until they are settled'
status: current
date: 2026-12-23
scope: specflow
areas: [workflow, runtime, cli]
tags: [findings, review, finish, attention, owner-decision, agent-brief]
summary: >
  A step that judges work reports findings with its finish. A finding stays open over later attempts
  until the step that raised it verifies or rejects it, or the owner rejects it or accepts its risk.
  States are computed from the recorded results. A passing result is refused while a blocking finding
  of the step is open; having no open finding never passes the work by itself.
related:
  - adr.0026-agent-step-execution
  - adr.0034-decision-requests-are-escalated-agent-notes
  - architecture.workflow.workflow-findings
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-storage-and-recovery
---

# 0040 — Findings of a workflow run keep their state until they are settled

## Status

Current. Owner decision of 2026-12-23, amended the same day: a person's answers are saved while they
work, before they finish the step (point 12). It extends the routing table of
[ADR 0026](0026-agent-step-execution.md): a finding about the judged work has its own place in the
finish instead of the feedback text.

## Context

The handoff of a run is the feedback of its last attempt. When a second review writes its feedback, it
replaces the first one's. A point of the first review that the second one does not repeat is not shown
to the next implementation, and nobody decided that it was solved. The author of the work also had no
place to answer one point, and the owner had none to accept one risk without passing the whole result.

## Decision

1. **A finding belongs to one run** and has a place, a severity (`blocking`, `minor`), a text and an
   id (`F1`, `F2`, ...) that the Engine assigns. The run of a Specification and the run of each Task
   have their own findings.
2. **Its state changes only with a finish or a decision of the owner.** The entries of a finish are recorded
   in its result and take effect exactly with it. A result that waits for the owner's confirmation,
   a rejected one and an attempt that ended without a result change no finding; only the answers a
   person saved in their attempt (point 12) do not depend on its result. A refused finish
   applies none of its entries. The entries of a result the owner rejected are not lost: the next
   attempt of the step gets them, marked as not in effect, and says again what still holds. The entries
   of a refused finish of an attempt that then ended without a result are given to the next attempt
   too, as unconfirmed observations.
3. **States are computed, never stored.** `open`, `verified`, `rejected` and `risk-accepted` follow
   from the recorded results and the owner's decisions, so there is no second copy that could
   disagree with the history.
4. **Who may say what.** Another step answers a finding (`addressed`, `disputed`) and never closes it.
   The step that raised it verifies it, rejects it or says what is still missing. The owner rejects it
   or accepts its risk while the run has not ended and no agent Turn holds the checkout. Only the
   owner accepts a risk. Once the owner decided, a result that takes effect later changes nothing about
   that finding, its answers and remarks included.
5. **A passing result is refused while a blocking finding the step raised is open.** Which results pass
   is declared in the workflow definition (`verdict: passes | returns` on a result), independently of the
   feedback the result needs, and never read from a name. Where one result of a step declares a verdict,
   only declared ones count in that step; a result without one judges nothing. Where nothing passes the
   work by its verdict, nothing is refused. A finding never blocks a
   start, another Task, a result that sends the work back, an escalation or the owner's return, and a
   minor one refuses nothing.
6. **No open finding is not a pass.** Nothing finishes, preselects or recommends the passing result
   because the list is empty. The step gives its own verdict on the whole result and may send the work
   back with no earlier finding open.
7. **A repeated review is not limited to the corrections.** By default it concentrates on the open
   findings and on what the corrections could have broken. It may always raise a new finding, inside or
   outside the corrected area and of either severity, and may review everything again when that is
   justified, for example when the change touches security, public contracts or architecture; it then
   says so and why in the feedback. This is wording of the brief, not a rule of the Engine.
8. **Not every finding has to be fixed.** It may be rejected or its risk accepted, and minor ones may
   stay open.
9. **Repetition is signalled to the owner**, not acted on: the same finding still open after reported
   fixes, blocking findings at one place in several rounds, and rounds without progress. Progress is a
   blocking finding closed or reported fixed; a dispute alone is not. After work a person finished
   without a word about findings nothing is known, so it is not counted as a lack of progress. The signals
   are computed. They accept nothing, lower no standard and refuse no start. A signal may change the
   default of the next start (amended 2026-12-24, [ADR 0030](0030-session-policy-and-session-groups.md)
   decision 9). It still refuses nothing.
   Work sent back by one step as often as the workflow allows (`returnsToOwner`, 3 when it says nothing)
   is one more signal (amended 2026-12-24). It needs no finding and changes no default. Each step has its
   own count, which ends when that step passes the work or the owner returns it or decides about a finding.
10. **The owner's decision outside a finish is a create-only file** beside the history entries of the
    run. The run record is not rewritten and no sequence number is used, so the decision can be made
    while an attempt is open, and a second one is refused. It is the record of an accepted risk, so the
    owner's commit takes it at once, by itself, and a later owner's commit when Git refused that one. The
    commit of an agent's attempt never holds it, and it never keeps an agent from starting.

11. **A definition without verdicts is read from its feedback, as a compatibility path.** In a step that
    declares none, the ordinary results that need feedback, beside ordinary ones that do not, return the
    work and the others pass it. This keeps workflows written before `verdict` working; it is not a
    second way to define a review. Validation warns where it cannot tell. It can be removed when the
    workflows in use declare their verdicts and no run in progress is pinned to one that does not; a
    judging step without verdicts would then judge nothing.

12. **A person's answers are saved while they work.** In the attempt they work on, a person says that
    they fixed an open finding of another step, with or without a note, or disputes it with a reason.
    - It is saved in the record of that attempt at once, so it is the same on every device and after a
      restart, and it stays however the attempt ends: finished, returned, interrupted or handed to an
      agent. The next agent reads it in its brief and does not correct the same thing again.
    - It is an answer like one of a finish: it closes nothing, satisfies no gate and finishes nothing.
      The step that raised the finding still verifies it.
    - Every answer names its author and time. While the attempt is open its author replaces or removes
      it; after that nobody does. An agent may dispute an earlier fix with a reason, which is added
      after it, and never changes or removes it.
    - A finish of the same person that answers the finding again replaces the saved answer.
    - An agent keeps answering with its finish only.

## Alternatives considered

- **Keep the points in the feedback and carry all earlier feedback.** The brief grows with every round
  and nothing says which points still count.
- **A stored list of open findings.** It has to be kept consistent with the history through
  confirmation, rejection, take-over and interruption. Computing it needs no such rule.
- **Agent notes.** A note belongs to the Specification and is a remark for later work
  ([ADR 0031](0031-agent-notes.md)); a finding is part of a judgement and holds back its result.
- **Fill undeclared verdicts of a step from the feedback its results need.** One forgotten declaration
  would silently give a result a meaning its author did not write. The step is reported instead.
- **Keep a person's answers in the browser until they finish.** They would be lost on another device
  and when the rest of the work is handed to an agent, which would correct the same findings again.
- **A separate draft of a finish, or one file per answer.** Either is a second store that has to follow
  the attempt through every way it can end. The record of the attempt does that already.
- **Restrict a repeated review to the corrections.** It would hide real problems the first review
  missed.

## Known limitations

- **A verdict does not say whose work the step judges.** The results cannot tell a step that reviews from
  one that does the work and may send it back. The agent brief therefore only says what to do if the step
  changes the work or judges it.
- **A saved answer has no commit of its own.** Like the start of the step it is part of the run record,
  which the next owner's commit of the run takes. Until then it is not in another clone.
- **An older SpecFlow does not read a run with saved answers.** It refuses the run record. Runs without
  them are stored as before.
- **The entries of a refused finish exist only in the local journal of the attempt.** In another clone,
  or when the journal was removed, the next attempt does not get them.

## Consequences

- A point nobody settled is shown to every later attempt of the run, with its last answer.
- Finishing with a passing result needs a verdict on each blocking finding the step raised. One finish
  can settle all of them: its entries are bounded by their total size, never by their number.
- Runs recorded before this decision have no findings and read as before.
- A fix that was reported and later disputed still counts as a reported fix in the signals.
- The owner lists and decides them on the "Review findings" screen or with `workflow findings`; the
  finish form asks for an outcome of each open finding that holds a result back.
- Declaring a verdict or changing the thresholds of the signals in a workflow definition is a new revision
  of the workflow, like any other change of it: a run in progress is finished on the definition it
  started with ([ADR 0041](0041-a-run-carries-its-workflow-definition.md)).
