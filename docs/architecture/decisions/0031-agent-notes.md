---
id: adr.0031-agent-notes
type: adr
title: Agent notes are committed, create-only records of a Specification
status: current
date: 2026-12-09
scope: specflow
areas: [workflow, runtime, ui]
tags: [agent-notes, broker, scope, execution-state, owner-commit, ledger]
summary: >
  An agent records a non-blocking observation (an issue outside its Task, an idea) with `notes add`:
  one immutable YAML file under the Specification's `.execution/notes/`, written through the broker
  operation `notes.add`, whose source (step, attempt, Session, Task; for an ad-hoc Session's Turn,
  the Session) the broker fills from the Turn's binding. Note registration is a capability of its
  own, independent of code modification, in every attempt scope and in the ad-hoc scope of a
  Specification's Session. Notes are not in the workflow snapshot, do not block a retry and are
  taken by owner commits once their Turn holds no attempt commit (a narrow amendment of the #259
  rule of ADR 0029); an ad-hoc note follows the commit policy of the Specification's writes.
related:
  - adr.0026-agent-step-execution
  - adr.0029-owner-commit-of-checkout-files
  - adr.0018-engine-commit-policy-and-manual-commit
  - architecture.runtime.agent-step-execution
  - architecture.workflow.workflow-agent-attempts
  - architecture.workflow.workflow-storage-and-recovery
  - architecture.runtime.document-commit-policy
---

# 0031 — Agent notes are committed, create-only records of a Specification

## Status

Current, amended by [ADR 0032](0032-agent-note-lifecycle.md): a note now has a lifecycle (resolve,
reject, reopen, retarget) recorded as append-only event files beside it; the note file itself stays
immutable, as below. Amended by [ADR 0034](0034-decision-requests-are-escalated-agent-notes.md): the
owner may also create notes, and a note may be a decision request. Owner decisions of the Agent QoL initiative, slice S5 (persistence model D+, 2026-12-09),
extended to ad-hoc Specification Sessions (owner decision 2026-12-10, after dogfood: an agent that
may edit the Specification's documents in a conversation may also record an observation). It
**amends** ADR 0029's #259 rule for one kind of file (agent notes) and ADR 0026's attempt scope and
D11b ad-hoc scope (one more operation each).

## Context

An agent often sees something it must not act on: a defect outside its Task, a contradiction in the
Specification that does not block its work, an idea. Until now it could only mention it in the
conversation, where it is lost, or stop the attempt, which blocks the work for something that does
not need to block it.

## Decision

1. **Record.** `AgentNote` (stored file schema in `@nevo/specflow-contracts/documents`,
   `agent-note-files.ts`, schema version 1; HTTP and broker result schemas in `.../notes`): `id`, `kind`
   (`issue | idea`), `title` (at most 200 characters), `body` (bounded markdown), `source`,
   `target {taskId?}` (absent: the whole Specification),
   `refs [{path, line?, endLine?}]` (repository-relative paths), `createdAt` and `actor {archetype?,
provider, model?}`. One immutable file per note: `<spec>/.execution/notes/<id>.yaml`. Create only:
   a note is never edited or removed by SpecFlow (its status, resolution and target are separate
   events since [ADR 0032](0032-agent-note-lifecycle.md)).
   `source` is one of two shapes:
   - an agent attempt's note: `{step, stepTitle?, attempt, attemptId, sessionId, taskId?}`
     (`stepTitle`: the step's title in the pinned definition, for display). It names no `kind`: it is
     the shape every note had before ad-hoc notes, so stored notes read unchanged, with no migration;
   - an ad-hoc Session's note: `{kind: "session", sessionId}`. No step or attempt exists, so none is
     invented; the agent (provider, model) is the note's `actor`.

   Either kind of note may be about the whole Specification or one of its Tasks.

2. **Written through the broker.** `notes add` is a brokered command (`notes.add`); the agent gives
   kind, title, body, an optional target Task and refs. The request cannot carry a source: the broker's
   `notes.add` operation schema is closed (`additionalProperties: false`), so a request naming
   `source`, `sessionId`, `actor` or any other field is refused (`AGENT_REQUEST_REFUSED`) before it
   reaches the Engine. The Engine then fills the source and actor from the broker's binding (attempt,
   Session, actor) and the run's active attempt (step, attempt number, Task), and refuses a Turn whose
   attempt is no longer the active one (`WORKFLOW_ATTEMPT_MISMATCH`); for an ad-hoc Turn the binding
   names no attempt, and the source is its Session alone. The note id is the broker operation id,
   so a retried request returns `replayed` (first finishing the note's store change if it stopped
   midway, through the store's journal recovery: the note file and its commit record once, under
   the same id) and other content under the same id fails `WORKFLOW_NOTE_EXISTS`. The target must be a registered Task; a terminal Specification refuses
   (`WORKFLOW_SPECIFICATION_ENDED`); a Specification holds any number of notes, and the HTTP list returns
   every matching note, oldest first. (Amended 2026-12-23: the first version refused an add past 500
   notes and cut the list at 500, so the newest notes were the missing ones.)
3. **A capability of its own.** `notes.add` is a separate operation in the closed list of agent write
   operations. It is in every attempt scope and in the ad-hoc scope of a Turn of a Session associated
   with a Specification (D11b: that Specification's documents and its notes). A Session that is not
   associated with a Specification, and a Turn of an associated Session that does not write (no
   capability is minted for a read-only Turn), have no broker write at all, so they get no
   `notes.add`. Note registration is independent of code modification: a future read-only attempt (a
   read-only reviewer) can be granted `notes.add` alone. No read-only attempt kind is added now.
4. **Not workflow state.** Notes are not in the workflow snapshot (`readNotes(specId)` reads them
   apart) and decide nothing: no gate, transition or attention reads them. Reads: `notes list|read`
   (CLI) and `GET /api/specs/:specId/notes[?targetTaskId=]`, `/notes/:noteId` (`spec.view`).
5. **Commits (amends ADR 0029, #259).** A note is an execution-state write of its Turn, attributed to
   it in the uncommitted-changes ledger:
   - a finished attempt's commit takes the notes its Turns wrote;
   - a note never blocks a new attempt: the owner-state blocker (`assertOwnerStateCommitted`)
     ignores `.execution/notes/**`, the paths stay in the owner workflow state otherwise;
   - an owner commit of execution state (a start's commit and the commit after an owner change)
     also takes **orphan** notes: ledger entries whose authors are only Turns that hold no waiting
     attempt commit and whose operations wrote notes only. A note of a Turn whose attempt commit
     still waits stays with that commit.
   - **An ad-hoc Session's note** (owner decision 2026-12-10) has no attempt and so no attempt
     commit. It is committed right after it is written by the commit policy of the Specification's
     writes (`git.commits.auto.documents`), exactly like that Session's document writes and every
     other execution-state change: its store change takes the note id as its operation id, so the
     note is one document operation of action `workflow`. Automatic commits on: the document queue
     commits it with a pathspec of its batch, which holds only queued SpecFlow operations (another
     write of the checkout queued in the same settle window can share the batch, as for any queued
     write), never a file outside them, such as foreign work in the checkout; a commit the queue
     cannot make keeps the note and is reported as any queued document commit (Branch page; retry,
     abandon or recover there), and the queue's own retries complete it. A Git preflight that
     refuses the commit (a detached HEAD, a locked index, a protected branch) never refuses the
     note, unlike a document write: the note is recorded as with automatic commits off, its
     operation `uncommitted` with reason `commit-blocked` and the refusal in `blockedBy` (e.g.
     `detached`); the ledger entry keeps its own reason, `auto-commit-off`. With automatic
     commits on, no owner commit of execution state takes it (that path applies only with them
     off): it stays in the ledger, listed as uncommitted on the Branch page, until the owner commits
     it there. Automatic commits off: it stays in the ledger (`auto-commit-off`)
     and, its Turn holding no attempt commit, is an orphan note the next owner commit of execution
     state takes. Git off: nothing is committed. The broker's `notes.add` result carries that
     document operation's commit state (`commit`, as `CommitInfo`), also on a replay while the
     record is kept. A replay of the same broker request never writes a second note; as for an
     attempt's note, a new Turn that sends the same content again makes a new request id, so a new
     note. An operation id another operation already used (a document write whose request id the
     note reused) is refused (`DOCUMENT_OPERATION_CONFLICT`) before anything is written.
6. **Owner view.** Specification Overview shows an "Agent notes" section only when notes exist,
   read only. A step's note says the step and attempt it came from; an ad-hoc note says "From the
   conversation “<Session title>”" (the Overview's Sessions), or "From a conversation" when the
   Session is not among them. Delivery to briefs, tasks from notes and notifications are not part
   of this decision; a later decision (#328) may reference a note by its id.

## Consequences

- A note survives every automatic SpecFlow path: a finished attempt commits it, an ad-hoc note is
  committed by the commit policy (queue or the next owner commit), an error or Stop
  leaves it in the checkout, a retry or Reject neither removes nor is blocked by it, the next owner
  commit of execution state takes it, Close moves it with the archived `.execution/` (and its archive
  commit), journal recovery only replays writes forward, and worktree disposal refuses a checkout
  with an untracked note (non-force `git worktree remove`).
- **Accepted limitation.** An uncommitted note can still be lost by a manual `git restore`/`git
clean`, a manual file removal or a manual worktree removal. No extra persistence or commit guards
  this (owner decision).
