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
  operation `notes.add`, whose source (step, attempt, Session, Task) the broker fills from the Turn's
  binding. Note registration is an attempt-scope capability of its own, independent of code
  modification. Notes are not in the workflow snapshot, do not block a retry and are taken by owner
  commits once their Turn holds no attempt commit (a narrow amendment of the #259 rule of ADR 0029).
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

Current. Owner decisions of the Agent QoL initiative, slice S5 (persistence model D+, 2026-12-09).
It **amends** ADR 0029's #259 rule for one kind of file (agent notes) and ADR 0026's attempt scope
(one more operation).

## Context

An agent often sees something it must not act on: a defect outside its Task, a contradiction in the
Specification that does not block its work, an idea. Until now it could only mention it in the
conversation, where it is lost, or stop the attempt, which blocks the work for something that does
not need to block it.

## Decision

1. **Record.** `AgentNote` (stored file schema in `@nevo/specflow-contracts/documents`,
   `agent-note-files.ts`, schema version 1; HTTP and broker result schemas in `.../notes`): `id`, `kind`
   (`issue | idea`), `title` (at most 200 characters), `body` (bounded markdown), `source {step,
stepTitle?, attempt, attemptId, sessionId, taskId?}` (`stepTitle`: the step's title in the pinned
   definition, for display), `target {taskId?}` (absent: the whole Specification),
   `refs [{path, line?, endLine?}]` (repository-relative paths), `createdAt` and `actor {archetype,
provider, model}`. One immutable file per note: `<spec>/.execution/notes/<id>.yaml`. Create only:
   no status, owner, lifecycle, accept or reject; a note is never edited or removed by SpecFlow.
2. **Written through the broker.** `notes add` is a brokered command (`notes.add`); the agent gives
   kind, title, body, an optional target Task and refs. The request cannot carry a source: the broker's
   `notes.add` operation schema is closed (`additionalProperties: false`), so a request naming
   `source`, `sessionId`, `actor` or any other field is refused (`AGENT_REQUEST_REFUSED`) before it
   reaches the Engine. The Engine then fills the source and actor from the broker's binding (attempt,
   Session, actor) and the run's active attempt (step, attempt number, Task), and refuses a Turn whose
   attempt is no longer the active one (`WORKFLOW_ATTEMPT_MISMATCH`). The note id is the broker operation id,
   so a retried request returns `replayed` and other content under the same id fails
   `WORKFLOW_NOTE_EXISTS`. The target must be a registered Task; a terminal Specification refuses
   (`WORKFLOW_SPECIFICATION_ENDED`); an add is refused once the Specification holds 500 notes. Reads
   tolerate more (checkouts merged in parallel can hold more): the HTTP list returns at most 500,
   oldest first, with `total` counting every matching note.
3. **A capability of its own.** `notes.add` is a separate operation in the closed list of agent write
   operations and is in every attempt scope (never ad-hoc). Note registration is independent of code
   modification: a future read-only attempt (a read-only reviewer) can be granted `notes.add` alone.
   No read-only attempt kind is added now.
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
6. **Owner view.** Specification Overview shows an "Agent notes" section only when notes exist,
   read only. Delivery to briefs, tasks from notes and notifications are not part of this decision;
   a later decision (#328) may reference a note by its id.

## Consequences

- A note survives every automatic SpecFlow path: a finished attempt commits it, an error or Stop
  leaves it in the checkout, a retry or Reject neither removes nor is blocked by it, the next owner
  commit of execution state takes it, Close moves it with the archived `.execution/` (and its archive
  commit), journal recovery only replays writes forward, and worktree disposal refuses a checkout
  with an untracked note (non-force `git worktree remove`).
- **Accepted limitation.** An uncommitted note can still be lost by a manual `git restore`/`git
clean`, a manual file removal or a manual worktree removal. No extra persistence or commit guards
  this (owner decision).
