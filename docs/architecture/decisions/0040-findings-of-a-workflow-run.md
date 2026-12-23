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

Current. Owner decision of 2026-12-23. It extends the routing table of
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
2. **It changes only with a finish or a decision of the owner.** The entries of a finish are recorded
   in its result and take effect exactly with it. A result that waits for the owner's confirmation,
   a rejected one and an attempt that ended without a result change no finding. A refused finish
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
   is read from the step's results (the ordinary ones that need no feedback, beside ordinary ones that
   do), never from a name. Where the results do not tell, nothing is refused. A finding never blocks a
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
   are computed. They accept nothing, lower no standard and refuse no start.
10. **The owner's decision outside a finish is a create-only file** beside the history entries of the
    run. The run record is not rewritten and no sequence number is used, so the decision can be made
    while an attempt is open, and a second one is refused. It is the record of an accepted risk, so the
    owner's commit takes it at once, by itself, and a later owner's commit when Git refused that one. The
    commit of an agent's attempt never holds it, and it never keeps an agent from starting.

## Alternatives considered

- **Keep the points in the feedback and carry all earlier feedback.** The brief grows with every round
  and nothing says which points still count.
- **A stored list of open findings.** It has to be kept consistent with the history through
  confirmation, rejection, take-over and interruption. Computing it needs no such rule.
- **Agent notes.** A note belongs to the Specification and is a remark for later work
  ([ADR 0031](0031-agent-notes.md)); a finding is part of a judgement and holds back its result.
- **Restrict a repeated review to the corrections.** It would hide real problems the first review
  missed.

## Known limitations

- **The meaning of a result is read from whether it needs feedback.** A positive result that requires
  feedback cannot be told from a negative one, so a step whose results all need it refuses nothing. The
  results also cannot tell a step that reviews from one that does the work and may send it back; the
  agent brief therefore only says what to do if the step changes the work or judges it. An explicit
  verdict of each result in the workflow definition would separate these cases.
- **The entries of a refused finish exist only in the local journal of the attempt.** In another clone,
  or when the journal was removed, the next attempt does not get them.

## Consequences

- A point nobody settled is shown to every later attempt of the run, with its last answer.
- Finishing with a passing result needs a verdict on each blocking finding the step raised. One finish
  can settle all of them: its entries are bounded by their total size, never by their number.
- Runs recorded before this decision have no findings and read as before.
- The owner lists and decides them on the "Review findings" screen or with `workflow findings`; the
  finish form asks for an outcome of each open finding that holds a result back.
- Changing the thresholds of the signals in a workflow definition is a new revision of the workflow,
  like any other change of it.
