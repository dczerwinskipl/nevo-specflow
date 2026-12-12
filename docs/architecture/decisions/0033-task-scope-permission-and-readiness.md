---
id: adr.0033-task-scope-permission-and-readiness
type: adr
title: 'Task scope: declared permission and readiness condition'
status: current
date: 2026-12-11
scope: specflow
areas: [workflow, runtime, cli]
tags: [tasks, task-scope, gates, broker, scope, documents, content-state, breakdown]
summary: >
  A Task's scope is its whole `task.md`. A Task's own agent attempt changes it only when its step
  declares `taskScope: edit` (#360); the Engine judges every Task document change of an agent
  attempt, the broker refuses earlier. A producing step may require each draft Task's scope to be
  past its generated first text with an exit gate `scope: drafts`, `content: non-baseline` (#361);
  `accept-initial` is a documents operation that accepts a document's initial content as it is.
  The gate is judged on the state the finish would leave, and a refused finish applies nothing.
related:
  - adr.0026-agent-step-execution
  - adr.0017-definitions-as-project-data
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-tasks
  - architecture.runtime.agent-step-execution
---

# 0033 — Task scope: declared permission and readiness condition

## Status

Current. Owner decisions of issues 360 (permission) and 361 (readiness), 2026-12. It amends
[ADR 0026](0026-agent-step-execution.md#scope-of-an-attempt): a Task subject's attempt no longer
writes every document of its Task.

## Context

A Task's `task.md` is its scope, the source of truth for what to do and when it is done (#359). Two
gaps remained. A Task's implement or review attempt could rewrite the scope it was judged against.
And a breakdown could finish with drafts whose `task.md` was only the text SpecFlow generated from
the title and a one-line summary, so the owner approved Tasks with no scope written.

## Decision

**Permission (#360).** `taskScope: edit` on a work step of a Task workflow lets the step's agent
attempts change `task.md`; absent, it is read-only for them. It is an explicit per-step
declaration, never inferred from an archetype or profile, and a definition error on a Specification
workflow. The Engine judges every Task document change of an agent attempt (`DOCUMENT_PROTECTED`,
causes `task-scope-read-only`, `task-scope-not-own`, `task-scope-unresolved`); the broker refuses
earlier with the same explanation. The owner's writes are never limited. A `produces: tasks` step
keeps writing its own drafts' `task.md`: that right comes from `produces: tasks`.

**Readiness (#361).**

- A `document` gate gains optional `content: non-baseline`: one more condition on the document
  that satisfies the gate, which must be past the initial content SpecFlow wrote (content state
  `baseline`). The gate stays existential: it holds when ONE registered document of the type in its
  scope meets every condition together (readable file, required sections, past its initial
  content); other documents of the type do not matter, and two documents never combine (one with
  the sections, another written). Unmet, the reason is the furthest any document got:
  `content-baseline` for a document with every section still at its initial content, else
  `sections-missing`, `unreadable`, `file-missing`. There is no configurable any/all. The value
  names what the content is not, not who wrote it.
- A gate scope `drafts`, valid only in an exit gate of a step that produces Tasks, judges the gate
  on each Task the step owns as a draft, in the state the finish would leave (new drafts with the
  `task.md` the same change writes, so `baseline`; revised drafts as they are; dropped drafts not
  judged); every such draft must satisfy the gate in its own Task scope (for `task`, its single
  `task.md`). Unsatisfied: the status and the refusal name every failing Task (id, title, document,
  reason) and how to fix it, for the actor who finishes.
- **The gate judges only the drafts the step itself produced** (origin `produced` by the step: the
  Tasks its attempts create with `tasks create` and the Tasks its finish's list creates). A manual
  Task, one the owner creates by hand (New task, `tasks create`), is never judged, also when the
  owner creates it while the Breakdown runs. In practice the gate applies to the drafts the step's
  attempts make. No drafts: the gate shows as satisfied, but a finish whose list creates new Tasks
  is refused, since those get only their generated `task.md`. The fix differs by actor: an agent
  planner creates the draft first (`tasks create --content-file`) and lists it; an owner adds the
  Task by hand and leaves it out of the `--tasks-file` list, since a list entry naming a Task
  created by hand is refused (a breakdown cannot revise it).
- `accept-initial` is a documents operation for Specification and Task registries: the registry
  entry drops `baselineRevision` in one Engine change, the file is unchanged, and a document past
  its initial content is a no-op. Owner: HTTP `document-operations` and
  `specs documents accept-initial`; agent: broker `documents.accept-initial`, admitted like
  `documents.save` and judged by the #360 rule (a planner accepts its drafts' `task.md`; a Task
  attempt cannot accept a read-only one).
- The `specification-standard` Breakdown declares the gate, in the repository's definitions and in
  the Engine's shipped seed alike. It stays optional configuration: projects already installed are
  not migrated (ADR 0017). Task workflows declare nothing. A finish's `--tasks-file` is not
  restricted and gains no fields: the gate decides.
- **Atomicity.** The exit gates are part of planning the finish (`completeFinish`), for the owner's
  finish, an agent's proposal and finalize, and a confirmation alike. A refused finish applies
  nothing: no Task, no `task.md`, no run, journal or transition change, no attempt commit, no claim
  left.

## Consequences

- An agent drafting Tasks writes each scope (`tasks create --content-file`,
  `specs documents save --task`) or accepts the generated text; the brief and the refusal say so.
- An owner finishing a Breakdown adds Tasks by hand and leaves them out of the `--tasks-file`
  list; the refusal tells the owner that, the brief and the CLI help say both ways.
- The content state `authored` now also covers accepted initial content; texts say "written or
  accepted". The contract value is unchanged.
- Projects whose installed definitions predate this keep their Breakdown without the gate until
  they add it (ADR 0017); new projects install it from the seed.
