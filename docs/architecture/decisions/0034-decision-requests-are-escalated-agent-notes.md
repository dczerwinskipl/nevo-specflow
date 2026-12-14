---
id: adr.0034-decision-requests-are-escalated-agent-notes
type: adr
title: Decision requests are escalated agent notes
status: current
date: 2026-12-14
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [agent-notes, decision-requests, escalation, completion-guard, attention, returns]
summary: >
  When an agent meets something only the owner may decide, it records a decision request: an agent
  note with an `escalate` event, always about the whole Specification. The owner decides it with a
  `decide` event (an instruction, and either in place or a return to a checkpoint applied in the
  same change); a Specification step agent or a Specification Session carries the decision out and
  resolves the note naming that decision. While any decision request is open, no transition
  completes the Specification. The owner may also create notes and decision requests.
related:
  - adr.0031-agent-notes
  - adr.0032-agent-note-lifecycle
  - adr.0026-agent-step-execution
  - architecture.workflow.workflow-tasks
  - architecture.workflow.workflow-continuation-and-attention
  - architecture.workflow.action-projections
---

# 0034 — Decision requests are escalated agent notes

## Status

Current. Owner decisions of issue 328 (S2), rounds 2 and 3, 2026-12-14. It amends
[ADR 0031](0031-agent-notes.md) (a note may come from the owner),
[ADR 0032](0032-agent-note-lifecycle.md) (two event kinds, their permissions and fold) and the
scope of [ADR 0026](0026-agent-step-execution.md#scope-of-an-attempt) (`notes.escalate`).

## Context

An agent sometimes finds that the approved Specification cannot be done as written: the scope, a
design choice or the Tasks need the owner. Before this decision it could only record a note and
finish, and nothing stopped the run from completing with the question unanswered; or it failed its
step, which threw its work away. The owner needs to see these questions, answer them where the work
continues, and know that the run cannot complete around them. A decision request marks where the
agent's delegated authority ends; it is not every problem an agent meets.

## Decision

**A decision request is a note.** It is an agent note (ADR 0031) whose history holds an `escalate`
event: a required reason (what is to be decided) and optionally a recommended checkpoint (a declared
return of the Specification workflow that its run reached). There is no separate record and no flag
on the note file. An agent records one with `notes add --decision` (the note and its `escalate` in
one change) or turns an open note into one with `notes escalate`. A decision request is always about
the whole Specification: it has no Task target, never falls back, and cannot be retargeted.

**The owner decides.** A `decide` event records the owner's instruction and its route: `in-place`
(the run stays where it is) or `return` to a checkpoint. A return is applied together with the
decision in one Engine change, with the decision as the return's feedback, or not at all: it is
refused while an agent's result waits for confirmation, while the active step's attempt is an
agent's, and while an agent Turn holds the checkout (BUSY; there is no deferred queue). The
Specification's projection names the holder in `checkoutHold`, including a Session's own Turn on the
Specification (`sessionTurn`), so Notes shows BUSY with a link to that Session before the owner
submits anything, and creating a note waits for it as well. The owner may
change the decision (a later `decide`); the last one in force is current. Two decisions on the heads
of a forked history conflict: neither is in force and the request waits for the owner again. A
`reject` clears the decision; a `reopen` keeps it.

**An agent carries it out.** After the owner decided, a Specification step's agent or an agent in a
Specification Session carries out the instruction and resolves the note naming the decision it
carried out (`--decision`). A resolution naming a replaced, conflicting or missing decision is
refused; so is any agent resolution, rejection or retarget while the request waits for the owner.
Task agents get no extra rights, and a decision request grants none: an agent may change the approved
scope only as far as the owner decided, within its own scope (`taskScope`, permissions and review
are unchanged). The owner may resolve or reject a decision request at any time.

**The owner may create notes.** The owner creates ordinary notes and decision requests (source
`owner`, no actor). An owner's decision request has no recommended checkpoint, whether the owner
adds it or escalates an open note; a recommendation from the owner is refused
`WORKFLOW_INPUT_INVALID`.

**Derived phase.** The fold derives four states from the history: an ordinary open note, a request
waiting for the owner (`awaiting-owner`), decided and not carried out (`awaiting-execution`), and
settled (done or rejected). The state is never stored and never decided by timestamp.

**Completion guard.** While any decision request is open, no transition to `terminal completed` is
taken: the owner's finish, an agent's proposal at submit and at finalize, and Confirm are refused
`WORKFLOW_DECISIONS_OPEN` with every open request. The projection says so per transition
(`unavailable: decisions-open`, after `tasks-open`). The guard never blocks a Task finish, an
independent Task, Return or abandonment. A wait whose `tasks-finished` transition would complete the
Specification stays in place while requests are open. Decision requests are not counted by the
`notes` gate: the guard covers them.

**Facts from the Engine.** The Specification's projection carries `decisions`: the checkpoints a
decision may return to and who carries out a decision in place (the Specification agent step the run
is at or reaches next without an owner step, through a wait's `tasks-finished`, or none before a
human-only step or the end). Clients never derive either from the workflow graph.

**Attention.** At most one decision item per Specification: `decision-required` while a request
waits for the owner (open the request; Return as its alternative when a return is legal), else
`decision-unexecuted` when a decision is in force and no step will carry it out (carry it out in a
Session). It is a Needs you row that does not block the Next row, and it may sit beside the
Specification's own workflow item.

**Versions.** An owner note and every event that uses the decision vocabulary (`escalate`, `decide`,
a resolution naming a decision) are `schemaVersion: 2`. A binary that does not know version 2
refuses the file instead of reading a decision request as an ordinary note.

## Consequences

- Questions only the owner can answer are visible (Notes, Needs you, the blocked completion) and
  cannot be completed around; the agent that asked keeps its work and finishes normally.
- "Carry out in a session" starts an ordinary Specification Session whose first message names the
  request, the decision and its instruction; it has no other rights.
- A future scheduler that starts Tasks continuously must not starve the owner's Specification
  operations (a decide with a return needs the checkout free of agent Turns). Nothing queues them
  now; see [workflow-tasks](../workflow/workflow-tasks.md#decision-requests-and-the-completion-guard).
- An older binary cannot read a Specification's notes once it holds a decision request.
- The completion guard, the projection's decision facts and attention read only decision requests:
  the Store lists the notes folder, reads the event files and then only the notes that hold an
  `escalate` event. Nothing is cached. The guard fails closed on an unreadable file; a read-only
  projection treats an unreadable note as no decision item instead of failing the whole
  Specification.

## Alternatives considered

- **A separate decision record or a `decision: required` field on the note.** Rejected: a second
  lifecycle beside the note's, and a field that a fork could set two ways. One event kind in the
  note's own history keeps the fold, the history and the commits as they are.
- **Deciding while an agent works, applied later.** Rejected: a hidden queue the owner cannot see;
  BUSY with a link to the Session says what holds the checkout.
- **A `workflow return --note` alias.** Rejected: one operation (`notes decide --return`) keeps the
  return and the decision in one change.
