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
scope of [ADR 0026](0026-agent-step-execution.md#scope-of-an-attempt) (`notes.escalate`). The amendment
of 2026-12-23 (requests and Tasks) is recorded under "Amendment: decision requests and Tasks" below, the
one of 2026-12-25 under "Amendment: decisions carried out without another click", and the one of 2026-12-26
under "Amendment: a decision while an agent works".

## Context

An agent sometimes finds that the approved Specification cannot be done as written: the scope, a
design choice or the Tasks need the owner. Before this decision it could only record a note and
finish, and nothing stopped the run from completing with the question unanswered; or it failed its
step, which threw its work away. The owner needs to see these questions, answer them where the work
continues, and know that the run cannot complete around them. A decision request marks where the
agent's delegated authority ends; it is not every problem an agent meets.

## Decision

**A decision request is a note.** It is an agent note (ADR 0031) whose history holds an `escalate`
or `decide` event (`isDecisionEventChange`): optionally an `escalate` reason (what is to be decided)
and a recommended checkpoint (a declared return of the Specification workflow that its run reached).
There is no separate record and no flag on the note file. An agent records one with `notes add --decision`
(the note and its `escalate` in one change) or turns an open note into one with `notes escalate`. A
decision request is always about the whole Specification: it has no Task target, never falls back, and
cannot be retargeted.

**The owner decides.** A `decide` event records the owner's instruction and its route: `in-place`
(the run stays where it is) or `return` to a checkpoint. The owner may decide on an escalated note
or directly on any open ordinary note (atomically in one `decide` event, promoting a Task-scoped note
to Specification scope and clearing any prior closed status). A return is applied together with the
decision in one Engine change, with the decision as the return's feedback, or not at all: it is
refused while an agent's result waits for confirmation, while the active step's attempt is an
agent's, and while an agent Turn holds the checkout (BUSY; there is no deferred queue). The
Specification's projection names the holder in `checkoutHold`, including a Session's own Turn on the
Specification (`sessionTurn`), so Notes shows BUSY with a link to that Session before the owner
submits anything, and creating a note waits for it as well. Such a claim names only its Session, so
BUSY names the Session, not the Specification the Turn works on (a checkout may be shared). The owner may
change the decision (a later `decide`); the last one in force is current. Two decisions on the heads
of a forked history conflict: neither is in force and the request waits for the owner again. A
`reject` clears the decision; a `reopen` keeps it.

**An agent carries it out.** After the owner decided, a Specification step's agent or an agent in a
Specification Session carries out the instruction and resolves the note naming the decision it
carried out (`--decision`). A resolution naming a replaced, conflicting or missing decision is
refused; so is any agent resolution, rejection or retarget while the request waits for the owner.
Task agents get no extra rights (but see the amendment below for a request resolved into their Task), and a decision request grants none: an agent may change the approved
scope only as far as the owner decided, within its own scope (`taskScope`, permissions and review
are unchanged). The owner may resolve or reject a decision request at any time.

**The owner may create notes.** The owner creates ordinary notes and decision requests (source
`owner`, no actor). An owner's decision request has no recommended checkpoint, whether the owner
adds it or escalates an open note; a recommendation from the owner is refused
`WORKFLOW_INPUT_INVALID`.

**One definition.** A note is a decision request when any event of its history uses the decision
vocabulary (`escalate`, `decide`, a resolution naming a decision: `isDecisionEventChange`). The fold,
the completion guard, attention and the `notes` gate all use this one
predicate, so a partial or inconsistent history (a `decide` without its `escalate`, from a fork or
an older write) still counts as a request and blocks completion: fail closed. A decision event whose
note file is missing cannot be folded: the completion guard refuses with `WORKFLOW_STATE_CORRUPT`
(as for a note that does not read back), and attention names the file (`notes-unreadable`).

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
human-only step or the end). Clients never derive either from the workflow graph. The executor is a
path an agent really takes now, not what the step declares: while the step the run is at waits for
the owner to confirm its result, or a person works on its active attempt, no agent carries the
decision out (`none` with `held`: `awaiting-confirmation` or `person-working`), so `decision-
unexecuted` asks for a Session.

**History.** An agent's `notes add --decision` and the owner's own request store the note and its
`escalate` (whose id is derived from the note id, `escalationEventId`). The fold names that escalation
(`decision.raisedWith`) and a client shows the note's creation and it as one entry, **Decision
requested**, with the source, author and recommendation. The link is the id, never the times. A later
escalation of an ordinary note stays its own entry. The stored events are unchanged.

**Attention.** At most one decision item per Specification: `decision-required` while a request
waits for the owner (open the request; Return as its alternative when a return is legal), else
`decision-unexecuted` when a decision is in force and no step will carry it out (carry it out in a
Session). It is a Needs you row that does not block the Next row, and it may sit beside the
Specification's own workflow item. A decision does not resume a Task that escalated. The fold names
the escalated Task that waits for a request (`decision.heldTasks`) by identity, never by time: the
attempt that wrote the note (its source's Task, step, attempt number and attempt id) is the attempt
whose finish escalated the Task. A request the owner, a Session or another attempt wrote belongs to no
escalation, whatever Task it is about, so a changed decision on an earlier request does not answer a
later escalation. Once the owner has answered every request of the escalation, the Task has its own
item with Resume and Cancel, unless an agent works on the Specification step and may still propose the
decision, or a result that waits for the owner's Confirm decides the Task. Such a result decides
only the hold it was proposed against (the Task's `holds` number, recorded with the proposal): after a
later escalation or hold it can only be rejected, and the Task has its own item again.

**Versions.** An owner note and every event that uses the decision vocabulary (`escalate`, `decide`,
a resolution naming a decision) are `schemaVersion: 2`. A binary that does not know version 2
refuses the file instead of reading a decision request as an ordinary note.

## Amendment: decision requests and Tasks (2026-12-23)

Follows the amendment of the same date in [ADR 0032](0032-agent-note-lifecycle.md): only a recorded
statement closes a note.

- **Not planned or postponed.** `plan` and `postpone` are refused for a decision request: the owner
  decides, resolves or rejects it.
- **Resolved into a Task.** A request resolved `task-created` or `task-updated` is that Task's work and
  no longer waits for the owner. When the Task ends without a statement about it, is cancelled or is
  removed, the request waits again and holds the completion.
- **A decision handed to an agent is carried out or given back, never passed on.** This is the general
  rule, whatever command is used: whoever received the decision either does it, with the decision and the
  reason recorded, or gives it back to the owner with a reason. Who may answer follows from whom the
  request was handed to, not from the kind of agent that asks: a request handed to a Task, decided
  or not, by the owner or, once decided, by an agent of the Specification that resolved it into the Task, is only for the agents of that Task (also after one of them answered it), so an agent of
  another Task, a Session and an attempt of a Specification step are refused
  (`WORKFLOW_OWNER_DECISION_REQUIRED`). A decided request not handed to a Task is for the agents of the
  Specification. So an agent of a Task cannot resolve the
  request into another Task (existing or new), reject it, move, plan or postpone it, decide it, or
  escalate it again; one change of several notes is the owner's only. A request that was given back, or
  whose answer was taken back, waits for the owner again, and an earlier decision is no longer in force, so
  no other agent carries it out instead. An agent of the Specification gives a decided request back with
  `escalate` and the reason; the earlier decision stays in the history. It never settles a request that waits
  for the owner. The owner keeps every right.
- **The Task's agent answers it.** An agent of that Task may resolve it, also when the owner had not
  decided it: the question was delegated with the Task. The text of the resolution says what was decided
  and why. "Not done" is `reopen` with a reason, which sends it back to the owner. The finish that
  completes the Task requires one of the two, as for any note of the Task.
- **Taken back.** When a later attempt of the Task takes such an answer back, the request goes to the
  owner and not to the Task, unlike an ordinary note: a request is always about the whole Specification.
- **Always holds the completion.** `openNotesAtCompletion: allow` lets a Specification complete with
  open ordinary notes, never with an open decision request.

## Amendment: decisions carried out without another click (2026-12-25)

Owner decision of 2026-12-25. Where it differs from the text above, this holds.

- **An agent says what it would decide.** Its `escalate` has a `recommendation`: a text the owner can accept
  as it is, and why, or explicitly `none`. A recommended checkpoint is part of a recommendation. The owner's
  own request has none, and requests stored before this have none either.
- **Three answers.** The owner accepts the recommendation (its text and route are the decision), leaves the
  decision to the agent that carries it out, or decides in their own words as before. The first two name the
  request they answer and are refused when a newer one replaced it. All three are stored as a `decide` with an
  instruction and a route, so older readers of the history understand them.
- **One statement of who carries it out.** `carrier` on an open request replaces what clients derived before:
  the agent of a step, automation next, an agent at work in its Session, or the owner with the reason.
  `decision-unexecuted` is raised exactly when the owner has something to do for it: not while the step the run
  is at waits for their confirmation or for a person, which has an item of its own.
- **A Session SpecFlow starts carries it out** when no step does. While automation is on it starts one by
  itself ([ADR 0042](0042-automation-of-a-specification.md), point 15). Otherwise, or when that one did not
  do it, the owner starts the same Session with one action. Its first message holds the request, the
  decision and how to end: resolve the note naming the decision, or give it back with a reason.
- **It acts only on the decision in force.** Its Turn is refused, before its agent starts, when the owner
  decided otherwise after the start was asked for (the check runs in the section that admits the Turn, where
  the owner cannot decide). Later the owner may still change the decision: an agent names the decision
  (`--decision`) when it settles the request and when it gives it back, and a replaced one is refused.
- **It may create draft Tasks** ([ADR 0026](0026-agent-step-execution.md), D11b). It changes no existing Task
  and has no other right a decision could give it.

## Amendment: a decision while an agent works (2026-12-26)

Owner decision of 2026-12-26. Before, every change waited until no agent held the checkout, so the owner could
not answer a question while an agent worked on something else.

- **What is allowed.** The owner may decide a request in place, or change that decision, while an agent's Turn
  holds the checkout, until an agent started on that decision. `state.decision.whileAgentWorks` says so.
- **What still waits** (`WORKFLOW_SPECIFICATION_BUSY`): a return, every other change of a note, a decision
  that the step of the working agent carries out, one handed to a Task, and a change of a decision for which
  automation or the owner already started a Session.
- **It is recorded at once,** under the lock every change takes, so no agent can start on the old decision
  meanwhile. There is no queue.
- **Its commit waits for the end of the Turn** and is a commit of its own. The attempt commit never takes it. When
  that commit cannot be made, the decision stays uncommitted and holds nobody up. The end of the next Turn in
  the checkout tries again. With automatic commits off the owner's next commit takes it too, also the one before
  an agent starts.

## Consequences

- Questions only the owner can answer are visible (Notes, Needs you, the blocked completion) and
  cannot be completed around; the agent that asked keeps its work and finishes normally.
- The start of a Session that carries out a decision is a Runtime contract naming the request and the
  `decide` event the caller saw. The message is no draft in the Composer that the owner still has to send.
- A scheduler that starts Tasks continuously must not starve the owner's Specification
  operations (a decide with a return needs the checkout free of agent Turns). Nothing queues them;
  [automation](0042-automation-of-a-specification.md) starts nothing while a request of the Specification,
  or one that recommends a return, waits for the owner or for the return they decided, and the owner pauses it for the rest. See [workflow-tasks](../workflow/workflow-tasks.md#decision-requests-and-the-completion-guard).
- An older binary cannot read a Specification's notes once it holds a decision request.
- The completion guard and attention read every note of the Specification (amended 2026-12-24; before, only
  the ones a completion may wait for), because a file that cannot be read must show whatever the note says.
  Nothing is cached. Measured on a Windows host with closed notes only: 50 notes 27 → 30 ms, 200 notes
  77 → 101 ms, 500 notes 178 → 240 ms. The guard runs only when the change may complete the
  Specification and fails closed on an unreadable file; a projection names the file instead of failing.

## Alternatives considered

- **A separate decision record or a `decision: required` field on the note.** Rejected: a second
  lifecycle beside the note's, and a field that a fork could set two ways. One event kind in the
  note's own history keeps the fold, the history and the commits as they are.
- **Deciding while an agent works, applied later.** Rejected: a hidden queue the owner cannot see (the
  amendment of 2026-12-26 records such a decision at once instead);
  BUSY with a link to the Session says what holds the checkout.
- **A `workflow return --note` alias.** Rejected: one operation (`notes decide --return`) keeps the
  return and the decision in one change.
