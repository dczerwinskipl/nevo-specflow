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
  archetype's sessionPolicy (any, own or fresh; a constraint), the step's role (its archetype or its
  sessionGroup; a preference read from the run's recorded history) and the start's own selection (a
  new Session or any Session of the run the policy allows). One resolution serves the projection, the explicit check and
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
Decision 3 was amended on 2026-12-23 (owner decision): every compatible Session of the run is a
choice, and the default is the newest one of the same role, not only of the same group.
Decisions 3 and 4 were amended and decision 9 was added on 2026-12-24 (owner decisions): the start
proposes one default, and the archetype's providers are a preference that refuses nothing.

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
   group is a preference only: it makes the steps in it one role for decision 3, also when their
   archetypes differ. The preference reads the **latest** attempt from the run's attempts (ordered by
   their sequence). No registry is kept: after the owner chose a new Session, later steps of the role
   prefer that new Session because it is the latest. Groups are scoped to the run (one subject's workflow instance); nothing crosses runs.
   Load rules: a group on a human-only step, a group on a step whose archetype is `fresh`, and an `own`
   archetype in a group shared with other archetypes are refused. The shipped Task workflows give
   every work step its own group; `specification-standard` puts requirements and specification in one.
3. **Choices** (amended 2026-12-23). A new attempt may start in a new Session, or continue any
   Session of the run that the archetype's `sessionPolicy` allows. They are listed newest
   first, by the latest attempt in each; one the definitions refuse is not listed, so `own` never
   offers an author's Session to a reviewer. Each says what it did last and when (`origin`), its
   agent, and whether it can be continued now or why not.

   `preferred`, the default, is the newest allowed Session of the **same role**: one in which an
   attempt of the step's archetype, or of a step in its `sessionGroup`, worked, whichever step that
   was. The role comes from the definitions and the recorded attempts, never from a step's name.
   Whether a Session can be continued counts too. Automatic continuation uses the same default. The
   cases stay distinct:
   - the role has no Session in the run yet: a normal first start, preferred new;
   - a Session of the role that can **never** be continued (archived, or gone: deleted, or recorded by
     an attempt that ended, for example taken over, before its Session was created) is no default: the
     next older one of the role is; it stays listed with its reason. With none left, preferred new;
   - a Session whose latest attempt in the run ended `interrupted` is no default either, only listed.
     After a rejected, returned or taken-over attempt its Session stays the default for the rework;
   - the default cannot be continued **now** (a Turn runs in it or may still run, its provider is not
     ready): it stays the default and says why; no other Session takes its place;
   - the provider of the newest Session of the role has **used its limit** (amended 2026-12-24): a
     Session that took part in this step is the default: one that can work, else one at its limit whose
     provider is ready (the owner can still start it), without a recommendation, because the loss of its context weighs more. Only when none took part,
     another Session of the role that can work is, else a new one. A Session whose provider is
     confirmed to be blocked (decision 9) is never the default;
   - a finding came back after it was reported fixed: preferred new for the step that corrects it
     (decision 9), whatever Sessions the role has;
   - the definitions refuse every Session of the role that still exists: the newest is listed with
     the reason and nothing starts in a new one on its own. The start dialog may preselect "New
     session" then, since the default can never be continued (decision 8); starting it is the owner's
     act;
   - the owner deliberately chooses a new Session, or another listed one: valid.

   A `fresh` archetype and a continuation of an interrupted attempt always start new, with no list.
   The list holds at most 20 Sessions (`SESSION_CHOICE_LIMIT`), because the Runtime judges each one on
   every read: the newest ones, with the preferred one always among them; `omitted` counts the older
   ones left out. The bound limits only the list: a start may name any allowed Session of the run.

4. **One resolution.** The Engine judges every Session of the run by the definitions
   (`session-policy`), marks the ones that may be the default, in order, and owns the choice
   (`recommendAgent`, decision 9). The Runtime makes that choice with what it knows, and again without
   the Sessions that can never be continued (`neverContinuable`, the one place that separates them
   from the ones that only cannot be continued now). The archetype's `providers` are **preferred**
   providers: they give the order and the recommendation and refuse nothing. Allowed providers, a
   mandatory limit, would be a separate, optional setting; it does not exist (amended 2026-12-24). The Runtime adds what only it knows (`session-missing`,
   `session-archived`, `session-busy`, `session-outcome-unknown`, `provider-not-ready`) and the agent the Session really runs (its model, effort and
   work mode). The projection, the explicit check and the start use this same resolution. Clients get
   `SessionOptions {preferred, canStartFresh, canReuseCurrent, reuse: SessionReuseOption[], omitted?}` on the
   agent option, each reuse option with `{sessionId, source, origin, available, reason?, detail?,
launch, workMode?, context?}`; `source` is `current` (the run's latest agent attempt's Session) or
   `earlier`; `context {occupiedTokens, capacityTokens}` is the Session's last recorded observation, in
   the explicit check only and only when its provider reported it (no provider is asked for it); there
   is no `freshOnly` or `independent` flag. `canStartFresh` is the
   definitions' answer (the policy allows a new Session), not the preselected agent's readiness: with
   that agent down, a new Session still starts with another ready agent.
5. **The start names its Session.** A new attempt's request carries `session: {kind: 'fresh'} |
{kind: 'reuse', sessionId}` (required; refused with Continue, which always works in its own
   Session, and resuming an attempt never chooses again). The Runtime judges the chosen Session again
   at the start (existence, archived, busy, provider readiness), only that one, and refuses one that cannot be
   continued with `WORKFLOW_AGENT_UNAVAILABLE` reason `session-unavailable` and the current options; the Engine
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
   continued. The Engine's own decision knows only the definitions and the run's history; whoever
   carries it out takes the default of decision 4, so an archived or deleted Session never stops it.
   A preferred Session that cannot be continued now waits for the owner (the start dialog waits for a
   busy one and unlocks by itself, decision 8; nothing starts without the owner); a preferred Session the policy refuses gives attention `session-unavailable` (after an
   agent's attempt) or an owner action (after a person's), never a new Session in its place.
8. **UI** (amended 2026-12-23). The start dialog lists every Session of `reuse` beside "New session",
   with the preferred choice selected. A preferred Session that cannot be continued only for now
   (busy, its outcome unknown, its provider not ready) stays selected in the dialog and stays the
   main action of the Session's notice, the next step's preview and the Now block: the dialog says why,
   and the start waits for it and becomes available by itself.

   An agent holds its whole checkout: while one works, no other Session of that checkout can start,
   nor a new one. So the message follows the cause and not the selection: a busy checkout is said once
   for the whole dialog, every choice stays open meanwhile, and the start unlocks for whatever is
   selected then. A card says that its Session is busy only when another choice could start (a Session
   busy in another checkout). While nobody can tell whether the holder still runs, the dialog points at
   Check outcome in its Session, and the agent's action is not the main one: that is resolved first.

   Nothing falls back to a new Session;
   that is the owner's explicit choice, one click away. A Session that can never be continued (policy,
   archived, gone) is listed with its reason and cannot be selected; when the
   preferred one is such, "New session" is selected. The one exception to listing them: with no
   Session that could be continued now or later, the choice is hidden and only a new Session is
   offered. The menus beside a main action name at most the
   `current` and the `preferred` Session, only while they are available. A Session the owner chose
   explicitly is never replaced: when it is no longer offered or can no longer be continued, it stays
   selected with its reason, and the owner changes the choice deliberately. The info line is the
   role's name, with "or manually" when a person may do the step.

9. **One default** (added 2026-12-24). The start proposes one default: a Session, or a new Session
   with an agent. The Engine owns the rule (`recommendAgent`); the Runtime applies it with readiness
   and usage limits, the same way in the projection, the check and the start. The default is marked as
   recommended only when its inputs are known. A preference changes the default and never refuses a
   start. A start that accepts the default is refused when the default has changed.
   - The agent of a new Session, in this order: one that can run and has not used its limit; for a step
     that judges work, another provider than the ones that did the work in this run; one not near its
     limit; the archetype's own order. When only the author's provider can run and another one is set
     up here, nothing is preselected. When no enabled provider can run, also not one the archetype does
     not name, the option is `unavailable` (`provider-not-ready`), so that nobody takes the step for
     one that can start.
   - When a finding came back after it was reported fixed, the default of the step that corrects it is
     a new Session with the next higher effort. Only efforts whose rank is known are proposed; a provider
     may list others (Codex `persistent`), which are passed over. With the same provider and model the
     default is never below the previous effort; when the rank of that one is not known, it is the
     highest known one.
   - Usage limits are the stored readings: choosing a default asks no provider and starts nothing. An
     old or missing reading, or a caller who may not see the limits, gives a default without a
     recommendation. A used-up limit never refuses a start.
   - A provider is **blocked** when it stopped a Turn on its own limit and reported a reset that is
     still ahead. That is a fact and no preference: no agent starts on it, wherever the start comes from
     (a step in a new or an existing Session, also when chosen by hand, Continue of an open attempt, a
     Session outside a workflow, resolving a branch update). The Runtime's Sessions give the one answer,
     whether an agent of the provider can start now and until when not; every start is refused by it
     before anything is written, and the recommendation and the screens show it. A Turn that already
     runs is left alone.
   - The hold ends at the reset, or earlier on evidence: a Turn of the same account that started after
     the stop completed, or a newer reading of the account's limits shows room for the limit that
     stopped the Turn. Other limits say nothing: one at 100 % without a stop neither starts nor keeps a
     hold. Which reading is evidence for which limit is decided by the provider's driver
     (`limitHasRoom`), from the provider's own name of the limit kept with the stopped Turn. A stop
     whose limit is not known, or is not part of the reading (the weekly limit of one Claude model), is
     not ended by a reading.
   - The end is final. It is recorded with the stopped Turn in the transaction that stores the evidence,
     so no later reading, missing reading or restart brings the stop back; only a new stop holds again.
     Another account is no end: the stop does not count while the provider runs under it, and holds
     again when the provider is back on its account before the reset.
   - A caller without `session.view-provider-limits` is refused too, and told only that the agent is
     unavailable (cause `agent-unavailable`), without the reason, the limit or its reset. A caller who
     has it gets the cause `provider-limit` and `until`, and the option names such providers
     (`stoppedProviders`). Session reads and the live stream tell the first one of a Turn a limit ended
     as an ordinary provider error; the notice in the conversation keeps the error it repeats, and is
     replaced by it, never by its text.
   - Known limitation: the whole provider is held, also by the limit of one model.
   - The owner can have the limit checked at any time (`POST /api/session-providers/{id}/limits/check`):
     the provider's limits are read now, without a Turn. Room in the limit ends the hold as any reading
     does; no answer, or a limit that is still used up, changes nothing (#501).
   - Bought usage (extra usage, credits) never counts by itself, because it costs money. The check only
     says whether the provider reports it as on, as off, or not at all. Unless it is reported as off, the
     owner may allow starts in spite of the limit until its reset (`.../limits/allow`, which checks once
     more first). That is a permission, not evidence that the provider works: the reading stays as it is.
     It ends the hold and lets the agent be the default again, and every other check of a start stays.
     Automation then goes on by itself only where the limit refused a start before an attempt existed. An
     attempt the limit cut short waits for the owner to resume it
     ([ADR 0042](0042-automation-of-a-specification.md), points 5 and 10). The account's next stop by a
     limit takes the permission back and holds starts again, so nothing repeats a start on a permission
     that did not help; a stop during the check before the permission prevents it.
   - The permission covers the whole provider account, not one Session, and the owner can withdraw it before
     the reset (`.../limits/withdraw`). The limit then holds again as if it had never been allowed, for
     automation too: the stops it suspended were not ended, and a Turn that completed on it is no evidence
     that the limit is over. A running Turn is not stopped. The withdrawal names the permission it is about,
     so it never removes a newer one.
   - Extra usage counts as off while the plan is used up and the provider reports none, whichever limit
     stopped the Turn. While the plan has room, it does so only for a limit the reading carries and was
     asked after; otherwise the answer cannot tell.
   - A stop without a reported reset is only a past event and blocks nothing, so no provider is locked
     for good.
   - Known limitation: Codex does not report a reset with the Turn it stops, so its stop blocks nothing.
     Only its limits reading, once it shows a used-up limit, keeps it from being the default; until then
     Codex may still be proposed and stop again. The check and the permission work on that reading.
   - Known limitation: Claude goes on into extra usage by itself while it is on in the Claude account.
     Such a Turn does not stop, so SpecFlow neither sees it nor asks before it; the permission is about
     starts after a stop or a used-up reading.
   - The answer is data (`recommendation` on the agent option: `state`, `reason`, `cause`, `excluded`,
     `insteadOfSession`); clients word it. A start sends `asRecommended` while the owner changed
     nothing; when the default is another one by then, it is refused with `recommendation-changed` and
     the new default before anything is written. A choice made by hand is never replaced. A page opens the
     start without a choice; only a Session the owner picked in its menu is one. An effort
     the client took over from earlier work is no choice either: the start names the default's own effort
     beside it, which is compared.
   - The option also carries the archetype's agents as their providers offer them (`roleAgents`), so that
     an agent picked by hand starts with the model and effort the archetype names for it. Create, which
     has no run to judge, preselects the first of them that can start. A start that
     names a model and no effort runs with the model's own default.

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
- **At most one reuse option.** The current Session and the role's can differ and both be allowed.
- **At most two reuse options, the default by session group only** (the first version of decision 3).
  A review in another step than the earlier ones offered only an older Session of the same step, and
  not the reviewer's newest one, which knew the context.
- **A mutable group registry.** The recorded attempts already say which Session a role last used.
- **Falling back to a new Session when the preferred one cannot be continued.** It would hide that
  the workflow's preference failed.
- **The selection as part of the idempotency key.** A retry that chose another Session must be a
  conflict, not a second start.
