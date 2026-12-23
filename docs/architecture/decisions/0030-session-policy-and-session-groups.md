---
id: adr.0030-session-policy-and-session-groups
type: adr
title: Session policy, session groups and the owner's Session choice
status: current
date: 2026-12-08
scope: specflow
areas: [workflow, runtime, ui]
tags: [session, session-policy, session-group, agent-step-execution, archetype, idempotency]
summary: >
  Which Session a new agent attempt works in is decided by three separate things: the agent
  archetype's sessionPolicy (any, own or fresh; a constraint), the work step's sessionGroup (a
  preference read from the run's recorded history) and the start's own selection (a new Session, the
  run's current Session or the group's). One resolution serves the projection, the explicit check and
  the start; clients get resolved options, never policy to interpret. The selection is part of the
  start request's digest. Replaces the transition's `session: reuse` and the archetype's
  `independent` facet; amends ADR 0026 D18, ADR 0019 decision 7 and ADR 0023 decision 8.
related:
  - adr.0026-agent-step-execution
  - adr.0019-workflow-kernel-and-automatic-continuation
  - adr.0023-neutral-workflow-coordinator-and-manual-execution
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-continuation-and-attention
  - product.specflow.ui.workflow-execution
---

# 0030 — Session policy, session groups and the owner's Session choice

## Status

Current. Owner decisions of 2026-12-08 (session policy redesign). It **replaces** the transition
annotation `session: fresh | reuse` and the archetype facet `independent`, and **amends** ADR 0026
D18 (which Session), ADR 0019 decision 7 (how an automatic continuation resolves its Session) and ADR
0023 decision 8 (no Session to reuse after a manual step). Old definitions are not migrated: a
definition that still names `session` on a transition or `independent` on an archetype is invalid.

## Context

- A transition's `session: reuse` tied "continue the Session" to one edge of the graph: a review that
  asked for changes could not send the implementer back to its own Session, a second review could not
  continue the first one's, and a person's attempt in between left nothing to reuse (D10).
- `independent: true` on an archetype forced a new Session for every attempt, also where the role's
  own earlier Session was what the owner wanted.
- The UI derived where an agent works from the launch (`session.mode`) and the `independent` flag, so
  the notice, the dialog and the Now block each interpreted policy on their own.

## Decision

1. **Session policy (archetype).** `sessionPolicy: any | own | fresh`, default `any` (the least
   restrictive mode when a definition gives none). `own`: only a Session in which, in this run, only
   agents of this archetype worked; judged from the archetype identity (not the role name, provider
   or model) in the recorded attempt history, so a Session another archetype's agent continued no
   longer satisfies `own`. `fresh`: always a new Session (what `independent: true` meant). The shipped
   `reviewer` is `own`.
2. **Session group (work step).** `sessionGroup: <local id>` replaces the transition's `session`. A
   group is a preference only: once an agent attempt of a step of the group started in the run, the
   group prefers the Session of the **latest** such attempt, read from the run's attempts (ordered by
   their sequence). No registry is kept: after the owner chose a new Session for a grouped step, later
   steps of the group prefer that new Session because it is the latest. A step without a group prefers
   a new Session. Groups are scoped to the run (one subject's workflow instance); nothing crosses runs.
   Load rules: a group on a human-only step, a group on a step whose archetype is `fresh`, and an `own`
   archetype in a group shared with other archetypes are refused. The shipped Task workflows give
   every work step its own group; `specification-standard` puts requirements and specification in one.
3. **Choices.** A new attempt may start in a new Session, or continue one of at most two existing
   Sessions: the run's **current** Session (its latest agent attempt's) and the step group's Session,
   deduplicated. No historical search. `preferred` is the group's Session once the group has one,
   **even when it cannot be continued now**, otherwise a new Session. Three cases stay distinct: no
   group Session yet (a normal first start, preferred new), an existing group Session that cannot be
   continued (said, never replaced by a new one on its own), and the owner's deliberate choice of a
   new Session (valid).
4. **One resolution.** The Engine resolves the choices (`sessionChoices`) and judges the definitions
   (`session-policy`, `provider-not-allowed`); the Runtime adds what only it knows (`session-missing`,
   `session-busy`, `provider-not-ready`) and the agent the Session really runs (its model, effort and
   work mode). The projection, the explicit check and the start use this same resolution. Clients get
   `SessionOptions {preferred, canStartFresh, canReuseCurrent, reuse: SessionReuseOption[]}` on the
   agent option, each reuse option with `{sessionId, source, origin, available, reason?, detail?,
launch, workMode?}`; there is no `freshOnly` or `independent` flag. `canStartFresh` is the
   definitions' answer (the policy allows a new Session), not the preselected agent's readiness: with
   that agent down, a new Session still starts with another ready agent the role allows.
5. **The start names its Session.** A new attempt's request carries `session: {kind: 'fresh'} |
{kind: 'reuse', sessionId}` (required; refused with Continue, which always works in its own
   Session, and resuming an attempt never chooses again). The Runtime judges the chosen Session again
   at the start (existence, busy, provider readiness) and refuses one that cannot be continued with
   `WORKFLOW_AGENT_UNAVAILABLE` reason `session-unavailable` and the current options; the Engine
   refuses a selection that is not a candidate, that its policy refuses, or whose actor names another
   Session, with `WORKFLOW_EXECUTOR_NOT_ALLOWED`, inside the start's serialized section. A new attempt
   that continues a Session is judged and started one at a time with the other starts and owner
   messages of that Session; the Session's own Turn admission still refuses one that is busy.
   Provider, model and effort are the owner's choice only for a new Session.
6. **Idempotency.** The selection is part of the request content the digest covers, not a key: the
   same request id with the same Session replays the result; with another Session, or a new Session
   instead of a continued one, it is `WORKFLOW_STATE_CONFLICT`; a new request id naming a stale
   attempt or position is refused as before.
7. **Automatic continuation.** An `auto` transition continues in the preferred Session when it can be
   continued; a preferred Session the policy refuses gives attention `session-unavailable` (after an
   agent's attempt) or an owner action (after a person's), never a new Session in its place.
8. **UI.** The Session's notice and the next step's preview show at most two starts, only ones that
   are available now: "Run in a new session" when only a new Session can start; otherwise "New
   session" and "Continue here" (the Session in view) or "Earlier session", the preferred one
   primary. When the preferred Session cannot be continued now, "New session" is primary (no other
   Session takes the preference's place) and another Session that can be continued is offered beside
   it; with none, the notice shows "Run in a new session" alone. With no new Session possible, the
   notice continues the Session that can be continued. The clicked action preselects its choice in the existing
   start dialog, which lists every choice in a `SegmentedControl`; the Now block's Run with agent
   opens it with the preferred choice. A preferred Session that cannot be continued for now (busy,
   its provider not ready) is a disabled segment with its reason, one that never can (policy,
   provider not allowed, gone) is not listed, and "New session" is selected instead: the owner's explicit start, never
   a dead end and never an automatic substitute. A Session the owner chose explicitly (in the notice
   or the dialog) is never replaced: when it is no longer offered or can no longer be continued, it
   stays selected, disabled with its reason, and the owner changes the choice deliberately. The info line is the role's name, with "or
   manually" when a person may do the step.

## Consequences

- Every workflow revision changes (the transition annotation is gone), so every in-flight run sees
  its definition as changed and needs the owner's decision; nothing is migrated or abandoned
  automatically.
- Reviews continue their own earlier Session on a re-review, and a requested change goes back to the
  implementer's Session, without a graph edge naming it.
- The handoff and artifact semantics are unchanged: a continued Session still gets the step's brief
  with the previous step's hand-off. Amended 2026-12-09 (owner decision D3, superseding the earlier
  "no delta brief"): in a continued Session that brief is incremental. The header, the step's
  purpose and instructions, the hand-off, the operations allowed in the Turn, the routing table, the finishing rules and
  the owner's messages are sent every Turn; every other section is left out while the same native conversation holds it unchanged,
  sent again marked updated when it changed, and withdrawn by name when it no longer applies. A new
  native conversation or a reported compaction gets the full brief, and `workflow brief` prints the
  full brief whenever the agent lost what was left out ([ADR 0026 D13](0026-agent-step-execution.md#d13--context-as-references)).

## Rejected

- **A strategy list or a second grouping mechanism.** Groups alone express the preference; the policy
  alone the constraint.
- **At most one reuse option.** The current Session and the group's can differ and both be allowed.
- **A mutable group registry.** The recorded attempts already say which Session a group last used.
- **Falling back to a new Session when the preferred one cannot be continued.** It would hide that
  the workflow's preference failed.
- **The selection as part of the idempotency key.** A retry that chose another Session must be a
  conflict, not a second start.
