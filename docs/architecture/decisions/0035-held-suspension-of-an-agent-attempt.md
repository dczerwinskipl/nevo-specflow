---
id: adr.0035-held-suspension-of-an-agent-attempt
type: adr
title: 'An agent suspension with uncommitted work waits for the owner'
status: current
date: 2026-12-15
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [agent, escalation, suspension, attempt-commit, confirmation, git]
summary: >
  An agent's escalating finish (a suspension of a Task's step) that leaves uncommitted work is held
  inside its open attempt for the owner. Confirm publishes the escalation and commits the work as
  work in progress (`Nevo-Outcome: suspended`, `Nevo-Work: commit`); Reject refuses the proposal and
  the same attempt continues with the owner's reason. Without work the suspension takes effect at
  once. While it is held no attempt starts in its checkout and its attempt cannot be returned,
  continued or its Specification abandoned. A definition may delegate the disposition
  (`work.delegated`: `commit`, `set-aside`, `discard`); the agent proposes one with
  `workflow finish --work`, and the owner's Confirm starts from it.
related:
  - adr.0026-agent-step-execution
  - adr.0029-owner-commit-of-checkout-files
  - adr.0032-agent-note-lifecycle
  - architecture.workflow.workflow-agent-attempts
  - architecture.workflow.workflow-definitions-and-gates
---

# 0035 — An agent suspension with uncommitted work waits for the owner

## Status

Current. Owner decisions of issue 328, rounds 2 to 4 (2026-12-13 to 2026-12-15), slice S3a, option H.
Amended by [ADR 0037](0037-discarded-work-snapshot.md): Confirm takes the work's disposition,
`commit`, `set-aside` or `discard`. Amended by the agent's proposal and delegated dispositions
(issue 328, 2026-12-16; see "Agent proposal and delegated dispositions").
It amends [ADR 0026](0026-agent-step-execution.md) D15 for escalating finishes only. The ordinary
finish and D17 are unchanged. Private refs, stash, discard and restore of suspended work (S3b, S3c)
are not part of it.

## Context

A Task workflow's escalating transition (`escalate: true`) puts the Task on hold and tells its
Specification why. When an agent takes one mid-step it suspends the step with unfinished work. D15
committed that work at the finish like any finished step's, so the history read it as a finished,
verified step, and the owner had no say in whether unfinished work should be committed at all.
The product has no stash or discard operation, and an agent must not use Git itself.

## Decision

**Held inside the open attempt.** The finalize of an agent proposal whose transition escalates, on
a Task subject, with Git on and uncommitted work of the attempt (declared files, or documents
SpecFlow wrote for its Turns other than its own records), judges the finish as ever, records the
judged work, and then holds it: the proposal is `held` and the journal's `suspension` is `held`.
Nothing is published or committed; the Turn's claim settles as usual. The attempt stays active.
Its paths are held with reason `held-suspension` by the one hold query (`attemptCommitHolds`), so
the document writer, the manual commit and Close refuse them as they refuse a waiting attempt
commit's paths. The Specification's other workflow writes are not refused
(`specificationWaitOf` skips the reason).

**Checkout-wide while held.** No new attempt (owner or agent, any subject) starts in the checkout,
Run with agent and Close wait, and the projection says so before the click (`held-suspension`).
The held attempt's Continue and Return and its Specification's abandon are refused
`WORKFLOW_SUSPENSION_HELD`, naming the attempt and the actions available. A Task cancel or hold, by the owner or by a Specification step's Task decisions, is refused
`WORKFLOW_SUSPENSION_HELD` too, naming Confirm, Reject and Take over (finishing or returning the
step, as the refusal says for any other active attempt, is not possible while it is held). Take over
stays available and is no disposition of the work: the proposal ends refused, the suspension is kept
as `taken-over` (the history still says it was proposed), nothing is committed, and the owner's
attempt takes the files as any take-over does.

**Confirm** names the digest of what the owner was shown (the attempt, the transition and the
judged work, `confirmsDigest`; else `WORKFLOW_CONFIRMATION_CHANGED`) and re-verifies the work: every
declared file still has the content it was judged with, and nothing the attempt wrote is mixed with
another author's change (else `WORKFLOW_SUSPENDED_WORK_CHANGED`, naming the paths; nothing is
adopted or committed). It records `confirming` with the decision, publishes the escalation as the
attempt's own write (its last Turn's ledger author), records `confirmed` with the attempt commit
pending, and runs the commit after the section. The commit keeps `Nevo-Action: attempt-commit` and
adds `Nevo-Outcome: suspended` and `Nevo-Work: commit`; its subject says "work in progress,
suspended". A crash after `confirming` is completed by the same Confirm again or by startup
recovery; a published finish replays by its request digest, so nothing is applied or committed
twice. The same request again replays; another request after the decision is a mismatch. A failed
commit waits like any failed attempt commit (`attempt-commit-failed`, Retry commit). A transition
that also needs the owner's confirmation (D17) waits for it after the suspension's Confirm.

**Reject** names the same digest as Confirm (`rejectsDigest`, else `WORKFLOW_CONFIRMATION_CHANGED`;
the digest covers the Turn that proposed and when it was held), so a retried Reject whose answer was
lost never rejects a suspension the attempt proposed after it; the same request again replays. It
has no Git effect: the proposal is refused (`WORKFLOW_SUSPENSION_REJECTED`), the owner's
reason is queued as their message for the attempt's next Turn, and the paths are no longer held.
Reject and Continue are two requests. The UI offers "Reject and continue", which sends the Continue
after the Reject went through; a Continue refused then (a changed baseline, a lost native Session)
leaves the attempt as it is, resumable.

**No work, no wait.** With no uncommitted work, or with Git off, the suspension is published at the
finish; its commit (if any) is still labelled suspended. A definition may delegate the commit of an
escalating transition's work to the agent (`work: { delegated: [commit] }`): then it is published
and committed at once, labelled `Nevo-Delegated: definition`. The shipped seeds do not delegate.

**Readers.** A suspended attempt's commit is unfinished, unverified work: the attempt history marks
it (`commit.suspended`, events `suspension-held`, `suspension-confirmed`, `suspension-rejected`),
the prior-work brief and `workflow` CLI label its commit work in progress, and a note resolution
recorded by a suspended attempt is marked `suspended` in the brief (not "without commit").

**Recovery.** Everything is in the attempt journal and survives a restart, a lost response and a
provider failure: a held journal parses only with its `suspension`, a finalize run again of a held
attempt changes nothing, and the hold is read from the journal, not from the Turn's claim.

## Consequences

- The ordinary finish, D17 and the attempt commit of every non-escalating finish are unchanged.
- The seeds' Task `implement` step declares the escalation `blocked-by-specification`, so an agent
  can suspend implementation; its `implemented` transition now has `result: done` (the core requires
  a result on every transition of a step that has one with a result).
- **A finish without a result (owner decision round 5, rule B)** takes the step's one ordinary
  transition, however many escalating ones the step has; two or more ordinary transitions, or only
  escalating ones, need the result named. An escalation is never taken without its result, even when
  the ordinary transition is unavailable (that finish is refused for the ordinary transition's
  reason), so an escalating work-step transition must declare a `result`. Escalation is read from
  `escalate`, never from names; no definition declares a default result. One Engine function
  (`transitionWithoutResult`) decides it for every finish, and the projections mark the transitions
  `withoutResult` and `escalates`, so `implement` still finishes without `--result`. See
  [workflow definitions and gates](../workflow/workflow-definitions-and-gates.md#finish-without-a-result).
  Of the existing definitions (the Engine seeds, `.nevo/definitions`, the demo seed and the test
  fixtures), none has a step with only escalating transitions, so none changes how it finishes.
- Definition validation is stricter: a work-step transition that escalates without a `result` is
  refused when the definition loads, so a step whose only transition escalates without a result is
  now invalid. None of the existing definitions has one.
- `workflow actions` shows the held suspension with its Confirm digest; `workflow confirm` and
  `workflow reject` decide it. A CLI `workflow stop` is not part of this decision: it is a known
  limitation of this slice, followed up in #377.
- The Specifications list row shows a held suspension as **Needs you**, with the Overview's own
  item (#378). The row takes it from the per-row reading of its open attempts that the list already
  makes for a row with an active agent attempt or a Task in progress (the same Engine reading as the
  Overview's Tasks, `createEngineRowAttempts`); a held attempt is active, so that reading always
  runs for it, and no read is added. The Specification's listing itself reads no attempt journal,
  so the item is counted once. It is as current as that reading: a Confirm, Reject or Take over
  made after it shows on the next read, as in the other views. If that reading fails (an attempt
  journal that cannot be read), the list logs it and keeps that row with its workflow's facts; the
  other rows are unaffected.

## Amendment: agent proposal and delegated dispositions (2026-12-16)

Owner decisions of issue 328 (CLI and managed-agent parity). Nothing here adds a state, a
permission or an approval mechanism: the agent's proposal is a field of its finish proposal and the
delegation extends the existing `work.delegated`.

- **Proposal.** An agent's escalating `workflow finish` may name `--work commit|set-aside|discard`
  (through the broker, as any finish proposal). It is recorded with the proposal in the attempt
  journal and makes two proposals different. It is refused (`WORKFLOW_INPUT_INVALID`) on a result
  that does not escalate, with Git off, and for `set-aside` or `discard` without a changed file of
  the agent's. The broker's answer says what was proposed and what the workflow applies without the
  owner.
- **Delegation.** `work.delegated` holds any of `commit`, `set-aside`, `discard`. The finalize
  applies the agent's explicit choice if delegated; without one, the set's only one of `commit` and
  `set-aside`. `discard` is never implicit: only a delegated, explicitly named `--work discard`
  applies it. A delegated set-aside or discard is checked as the owner's is
  (`assertWorkSecurable`); a check that fails holds the suspension for the owner instead of refusing
  the finish, and the Confirm's own check shows why. Applied by delegation, the attempt's post
  actions are the owner's (`work-snapshot`, then the records commit), labelled
  `Nevo-Delegated: definition`. With no file of the agent's to secure (only documents SpecFlow
  wrote), a delegated set-aside sets nothing aside and the documents are committed, as with
  `commit`. The decision (held, or the disposition applied) is recorded with the finish's judgement
  (`proposal.judged.suspension`) before the step state is published, so a finalize run again after
  a crash never decides it again on the checkout as it is by then. The shipped workflows delegate
  nothing.
- **Owner's Confirm.** A held suspension shows the proposal (`heldSuspension.proposedWork`).
  `workflow confirm` without `--work` applies it (a proposed discard still needs `--yes`); the UI
  makes it the primary action and offers the others in the row's `⋯`. The owner's choice is final.
- **Several set-asides of a Task.** Each attempt's set-aside work has its own ref, snapshot and
  attribution; Restore takes one at a time per subject and refuses, keeping the work, when a file
  of it changed since. A new set-aside of a Task that already has set-aside work is allowed.

## Rejected

- **Committing unfinished work at the finish as before** (D15 unchanged): it reads as a finished
  step and gives the owner no say.
- **Leaving the work uncommitted after the escalation**: another attempt would start on it and the
  attribution of the next agent would fail.
- **Reject that also starts the Continue in one request**: a refused Continue would make the Reject
  look failed; the two stay separate.
- **Stash, discard or private refs for the suspended work** now: deferred to S3b and S3c.
