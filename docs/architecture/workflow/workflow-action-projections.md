---
id: architecture.workflow.action-projections
type: architecture
title: Owner workflow actions and projection semantics
status: current
scope: specflow
areas: [workflow, runtime, ui, security]
tags: [workflow, task, transitions, gates, projection, authorization]
read_when:
  - changing manual owner workflow actions or projections
  - implementing gated Task/Specification completion and replay
  - rendering workflow documents, steps, Tasks and exit blockers in UI
summary: >-
  Workflow action projections are Engine-owned decisions over pinned definitions,
  gates and Task state. Owner commands carry trusted actor identity, deterministic
  attempts, idempotent finish and typed refusals.
related:
  - architecture.workflow.workflow-kernel
  - reference.api.specification-workflow
  - reference.api.specflow-specification-operations
  - architecture.runtime.task-read-composition
  - product.specflow.ui.workflow-execution
  - architecture.workflow.workflow-agent-attempts
---

# Owner workflow action projections

The Engine owns workflow definitions, pinned revisions, runs, transitions, gates and Task effects
(see [workflow kernel](workflow-kernel.md)). The HTTP transport is described in generated
[OpenAPI](../../reference/api/openapi.md) under the `Workflow` tag.

## Owner actor and read boundary

- **Actor:** HTTP actions are human-owner operations. Runtime derives actor/trust from authenticated or trusted-local `request.authz`; never accept actor, executor or trust from request bodies. Managed agents use a separate authorized path: the agent broker with the Turn's capability ([agent step execution](../runtime/agent-step-execution.md)).
- **Capabilities:** `spec.view` for projections, history and `agent-execution/check`; `spec.manage` for start/finish/return/reevaluate, `agent-execution` (run, Continue, stop, take-over), confirm/reject and `attempt-commit/retry`; `spec.close-specification` for Abandon. Check trusted Specification scope before reading bodies (max 64 KiB, a finish 1 MiB). Responses: `Cache-Control: no-store`.
- **Runtime:** demo uses the same Engine rules in memory (ADR 0025); missing Engine returns `503 WORKFLOW_UNAVAILABLE`.
- **Authority:** `GET .../workflow/actions` is definitive. Clients render available typed actions and never infer choices from file presence, history, labels or message text. `kind`/`reason`/`code` are stable; explanatory strings are not.

## Position, outline and next-step certainty

### Run position and next-step certainty

- **Projection:** subject, pinned workflow (or start candidate), `not-started`/`ready`/`active`/`waiting`/`blocked`/`terminal` position, last handoff, allowed actions and terminal abandonment attribution.
- **Outline:** `stepCount` and 1-based step positions follow the **definition**, not runtime progress; runs can branch or loop. `steps` lists every declared step in declared order with its `kind` (`work` | `wait`) and position; the Engine derives no phase from it (phases, such as preparation before the one wait step, are UI presentation and never derived from step names).
- **Certainty:** `current` is absent before start/after terminal. `next` exists only if all possible transitions reach the same step; before start it is the entry. `tasksStep` is the first certainly reachable `produces:tasks` step without branch/terminal edge.

### Agent option, agent attempt and project hold

- **Agent option.** A step the owner may do has `human: true`; `agent` states whether an agent could do it, and nothing is dispatched by reading it: `available` with the `launch` of a new Session (`{archetype, provider, model, effort?}`) and `session` (ADR 0030): `{preferred, canStartFresh, canReuseCurrent, reuse[], omitted?}` (`canStartFresh` is whether the definitions allow a new Session, not whether the preselected agent is ready: a new Session may start with another ready agent), where `preferred` is the default: the newest Session of the step's role (its archetype or session group) that is not archived, gone or interrupted (even when it cannot be continued now), or `{kind: fresh}` when there is none; a used-up or blocking provider limit and a finding that came back may change it (ADR 0030, decisions 3 and 9), and `reuse` lists every Session of the run the archetype may continue, newest first (at most 20; `omitted` counts the older ones left out): each is `{sessionId, source: current | earlier, origin: {step, stepTitle, attempt, at}, available, reason?, detail?, launch, workMode?, context?}` with the agent that Session really runs, how full its context was when its provider last reported it (`context: {occupiedTokens, capacityTokens}`, in `agent-execution/check` only) and, when it cannot be continued, `reason` `session-policy`, `session-missing`, `session-archived`, `session-busy`, `session-outcome-unknown` (nobody can tell whether its last Turn still runs) or `provider-not-ready` (with `cause: provider-limit` and `until` when its provider stopped a Turn on its limit) (a client shows the options, never interprets definitions), `recommendation` and `stoppedProviders` (below), `modelRequired: true` with an empty `launch.model` when no model is assigned (the archetype lists the fresh Session's provider without a model, or the provider does not offer the configured one; the owner chooses one of the provider's models, and a start without one is refused), `providerRequired: true` with an empty `launch.provider` as well when no agent is preselected: the archetype names no preferred provider, or `recommendation.state` is `none` (the owner chooses the agent and its model; the Runtime judges that one at the start; when no provider enabled in the Runtime can run, also not one the archetype does not name, the option is `unavailable` with `provider-not-ready`, and `cause: provider-limit` with the earliest `until` when a limit stops one of them). An `unavailable` option keeps both flags with its `launch`: what the archetype leaves to the owner is independent of what blocks the start now (a busy checkout, the agent limit, a pending attempt commit) and `baseline: unchecked` (the projection runs no Git; `agent-execution/check` judges the checkout), or `unavailable` with a `reason`: `not-an-executor`, `archetype-missing`, `provider-not-chosen`, `model-missing`, `session-unavailable` (the definitions), `demo`, `recommendation-changed` (only the refusal of a start with `asRecommended`), `provider-not-ready` (with `checking: true` while the Runtime has not finished its first check of the provider after a start, so the UI reads again by itself), `checkout-busy` (another agent works in the subject's checkout; `holder` names the agent attempt holding it, its subject and Session, when one does), `agent-limit` (as many agents as the project allows work elsewhere), `profile-missing` (the archetype's agent profile is not a file the agent can read in the subject's checkout; read with the baseline, `detail` says what to fix), `dirty-baseline`, `baseline-changed` (the Runtime; `paths` and `count` name the files; for `dirty-baseline`, `leftBy` names the `stopped` or `taken-over` agent attempt of the Specification whose recorded dirty set holds every path, when one does), with an optional `detail`, an optional `cause` for a fact the Runtime knows itself (`sessions-disabled`, `provider-not-enabled`, `provider-limit` with `until`, `attempt-working`, `attempt-outcome-unknown`, `holder-outcome-unknown`; a client words it instead of `detail`, which then stays an English fallback) and the `launch` that would run once resolved.
- **Recommendation** (`agent.recommendation`, Runtime only, ADR 0030 decision 9): what the default of a new attempt is worth. The default itself is `session.preferred` and, for a new Session, `launch`. `state` is `recommended`, `default` (selected, but something about it is not known, or it is a Session kept for its context at a used-up limit) or `none` (nothing is preselected; `cause` is `none-suitable`, `limits-used-up` or `none-available`). `reason` (`other-than-author`, `repeated-finding`) says what the choice itself does not show. `excluded` lists the providers passed over, each with `reason` (`author`, `limit-used-up`, `limit-near`, `provider-limit`, `not-ready`) and `until` when it is known. `insteadOfSession` is the role's Session a new one replaces, whose context is not carried over. It is absent for Continue, for an option the definitions or a pending commit make unavailable, and for a role without a preferred agent that has no Session to continue. The Task list's `nextExecution` carries none. `agent.stoppedProviders` (`{provider, until?}[]`, absent when empty) names every provider that stopped a Turn on its own limit and is not free since: no new attempt starts on it, in a new Session or an existing one, so a client shows it as not selectable with `until`.
- **Agent attempt.** While the active attempt is an agent's, the projection carries `agentAttempt`: `{attemptId, step, attempt, sessionId, provider, model?, turn, turns, proposal?, continue, returnRequest?, takeOver, interrupt, work}`.
  - `turn.state` is `working`, `stopping` (stopped, its process not yet proven ended), `unknown` (every write in its checkout is blocked until it is known; checkouts of other worktrees are not), `ended`, `session-missing` (the fresh Session was never created: Continue creates it) or `unrecorded` (this clone has no record of the attempt and no unsettled claim of its Turn: `turnId` is empty, and the owner takes the step over).
  - `turn.end` (on an `ended` Turn, when its Session recorded the outcome) says why it ended, read from the Session's structured Turn record (outcome, error `code`, `reason` and `stop`), never from error text: `cause` is `owner-stopped` (only a stop request: the owner's Stop, Return or Take over; a Turn SpecFlow cancelled itself is `interrupted`), `runtime-interrupted` (error `RUNTIME_STOPPED`: the Runtime's shutdown or restart), `process-stopped` (error `PROCESS_STOPPED`: native-stop recovery; `owner-stopped` when its record says a stop request ended the process), `interrupted` (stopped before it finished for a reason SpecFlow cannot attribute, e.g. the provider reported an interruption), `provider-limit` (with `limit {kind: usage | rate | budget | unspecified, resetsAt?}`, `resetsAt` only when the provider reported it for that stop), `provider-auth`, `provider-error` (the provider or its process failed without a finer classification), `failed` (a failure that is not the provider's), `git-operation-in-progress` (the agent never ran: a Git operation began in the checkout while it was starting), `no-result` (the agent finished without proposing a result; not an error), or `native-resume-refused` (the provider refused to resume the attempt's native conversation in that Turn, classified by the phase of the adapter's resume: ADR 0036). It is absent when the agent proposed a result in that Turn. An interrupted Turn also carries `stoppedBy: specflow | provider` when its record names who ended the agent's process (`error.stop.by`); without it nobody is named. It is the cause of that stop only: `continue` alone says whether Continue can start now, and the cause never blocks it. A Turn whose outcome is not known has no cause (`turn.state: unknown`). The Engine journal does not record it; the Session store is its source.
  - `proposal` is `{transition, state: pending | refused | finalized, submittedAt, refusal?: {code, message, paths?}}`; `continue` is an agent option (Continue possible now, or why not); `returnRequest` (`requested` with `stop: sent | failed` and `appliesOn: next-action` once no Turn runs, or `refused`) and `takeOver` (`available`, or `unavailable`: `agent-working`, `outcome-unknown`, `return-requested`, `interrupting`: the owner's interrupt of the attempt has started). `continue` is `unavailable` with `interrupted` once the owner interrupted the attempt.
  - `interrupt` (ADR 0036) is `available` with `work: none | commit`, the path `count` and the `digest` to send, or `unavailable`: `agent-working`, `outcome-unknown`, `write-in-progress`, `held-suspension`, `proposal-pending`, `return-requested`, `attempt-commit-pending`, `attempt-commit-failed`, `checkout-busy`, `facts-unreadable`. It is read without Git; `interrupt/check` reads the checkout.
  - `work` is what the attempt left, never rolled back: `documents` (uncommitted SpecFlow files only it wrote), `mixed` (those someone else changed too), `tasks` (its drafts), `declared` (its declared code paths), `changed` (dirty when its last Turn ended) and `commit {state: none | pending | committed | failed, code?, runs?, sha?, documents?, files?, interrupted?}` (`interrupted: true` for a work-in-progress commit of an interrupted attempt): once `committed`, its `sha` (absent when every path already equalled HEAD), how many of its paths SpecFlow wrote (`documents`) and how many are the agent's declared files (`files`). The workflow history serves the same `work`.
- **Interrupted attempt.** A run that rests ready, or blocked, after the owner interrupted an agent attempt carries `interrupted` `{attemptId, step, attempt, provider, model?, at, work, commit {state, sha?, files?, code?, by?}}`; the next attempt's position names it in `continuesFrom`. `leftBy.ended` is `interrupted` for files such an attempt left.
- **Checkout hold.** While an agent working on another subject holds the subject's checkout (its Turn's execution claim on that checkout is unsettled: another Task of the Specification, or a Specification sharing the checkout), the projection carries `checkoutHold`; an agent in another checkout never sets it: `{kind: agent-working | agent-outcome-unknown, subject: {specId, taskId?, title}, sessionId}`; `agent-outcome-unknown` means SpecFlow cannot tell whether that agent's process still runs. It is absent for the holder's own subject, and read without Git (the execution claims and the attempt's journal). A Specification's projection also names a Session's own Turn that holds the checkout without an attempt (`sessionTurn: true`, the Specification read as subject; the claim does not say which Specification the Turn works on, so clients name only its Session), on its own projection too.

### Action availability and Task types

- Task edit/remove/status/approval and Specification `createTask`/`exit` are typed `allowed` or `unavailable`. Once Specification ends, Create/Edit/Remove are `specification-ended`; mutations refuse `WORKFLOW_SPECIFICATION_ENDED`.
- `specification.taskTypes` lists allowed Task types in effective order: pinned workflow policy after start, otherwise archetype binding. Each type lists declared Task workflow steps. Exclude unresolved/invalid workflow types; the client offers no others.

## Gates and document relations

- Entry and exit gates are Engine checks, projected as `GateStatus` with stable type, scope
  and reasons (`no-document`, `file-missing`, `sections-missing`, `unreadable`).
  `requiredSections` is the declared heading list and `scope` points to the
  Specification or Task whose documents were searched. Textual `label` may be
  Engine-derived when `labelDeclared:false`; never parse it for rules.
- A transition's `gates` are evaluated for its result, including `when` conditions.
  `active.exits` are read-only status facts even when an agent owns the attempt.
  `actions.finish.transitions` additionally says what the **human owner** can finish
  now; a result is unavailable with `gate-unsatisfied` when any applicable exit gate
  fails. A next step's unsatisfied entry gates block start. The same gate check runs
  on the mutation, fail-closed.

### Document relations

- Project `documentRelations` only for one Specification or Task with resolved, unchanged workflow, not multi-Task lists.
- Relate active exit gates and certain next-step entry gates as `needed-to-finish`, `needed-to-start` or `used` with `blocksNow`. Only unmet exit gates shared by **every** result block finish; conditional gates do not. Next-step entry gates block only without an active step.
- A missing section points to the closest registered document; a missing file points to registered documents of that type, or none. Consolidate duplicate relations by strongest, preferring active step. Terminal runs have none. UI does not infer relations from text.

### Terminal Task blockers

A completed transition reports `unavailable:tasks-open` while Tasks remain. `openTasks` lists stable causes. `resolvableByFinish:true` / `closableTasks` appear only if this finish's `tasks`/`taskDecisions` close **all** blockers. `documentChangePending` identifies Tasks held by queued writes; an active/broken Task cannot be silently cancelled.

### Tasks undecided at a wait step

- A transition into a wait step reports `unavailable: tasks-undecided` while a Task is a draft or escalated after the transition's own effects. `undecidedTasks` names each with its `cause` and `settledBy`; the finish itself is refused `WORKFLOW_TASKS_UNDECIDED` with the same list.
- `resolvableByFinish: true` appears when the finish's Task list and `taskDecisions` can decide all of them; `documentChangePending` names the Tasks no decision reaches until their queued write is saved.
- `actions.confirm.unavailable` reports the same (`reason: tasks-undecided`) for an agent's result that enters a wait step, judged after the result's own Task decisions and effects. Reject stays available.
- A Task decision of the result that is already in effect (the owner resumed or cancelled the Task meanwhile) is done: Confirm stays available and leaves the Task as it is. A decision applies only to the hold it was proposed against: once the Task was put on hold again (a second escalation or the owner's own hold), it is a conflict (`cause: held-again`). A conflict, or a decision the Task no longer allows, makes Confirm `unavailable` with `reason: task-decisions-conflict`, before `tasks-undecided`; `conflictingDecisions` names each with the proposed `status`, the `current` one and the `cause`. Confirm is refused then too, and Reject stays available.

## Task context and dependency authoring

- **Scope:** `taskAuthoring` appears only for one non-broken Task. Engine `context` entries are `resolved`, `unresolved` or `awaited`; `artifact:true` marks an expected process artifact.
- **Default:** without explicit context, require `task.md`, other Task documents and registered Specification overview. `defaultEntries` is Engine's read-time default; `context:null` resets to it, not to UI-calculated rules.
- **`task.md` first:** `entries` always start with the whole `task.md`, required, also for an explicit list that leaves it out or makes it optional ([effective context](workflow-tasks.md#effective-context)); the UI shows that row locked.
- **Dependencies:** `dependencyCandidates` gives ordered Tasks and `dependency`/`would-create-cycle`/`cancelled`/`broken` refusals. Empty when editing is unavailable; UI never approximates graph checks.

## Start, finish, return, wait and Abandon

### Start and pinned revisions

- First Task start should send the `expectedWorkflowRevision` confirmed by the
  projection. Changed definitions refuse `409 WORKFLOW_DEFINITION_CHANGED`.
  A pin preview shows all declared steps and their possible next steps so an
  owner can explain what changed after a stale confirmation.

### Finish attempts and idempotency

- Finish names **step and attempt**; a stale attempt refuses
  `409 WORKFLOW_ATTEMPT_MISMATCH`. Repeating the **same successful finish**
  returns the recorded result with `replayed:true`, without rerunning the
  transition. A different finish for that same attempt is a conflict.

### Draft Task proposals and decisions

- A step declaring `produces:tasks` receives the **complete set of draft Task
  proposals** that step owns, possibly empty. A retained draft is revised;
  an omitted one is cancelled. Manually created drafts or drafts from another
  step are untouched. Keeping a draft that depends on one cancelled in the
  same finish refuses `WORKFLOW_INPUT_INVALID` with `draftConflicts`.
- A Specification finish may include `taskDecisions` (ready/on-hold/cancelled),
  applied after the draft list and before transition effects. A Task finish may
  **not** send them. One invalid decision fails the entire finish. A terminal
  completion is judged after those decisions, allowing the same finish to
  resolve previously open Tasks when the projection says so.

### Post-action outcomes

- `postActions` is a **separate effect outcome**, not part of whether finish
  succeeded. `commit-execution-state` can complete, skip or fail; a failure
  does not undo finish and may be retried on an identical finish request.
  `held` lists user-edited execution paths and every path that travels in the
  same atomic commit operation. The Engine does not commit user-edited files
  by surprise.

### Agent step execution and results

- **Run with agent** (`POST .../agent-execution`, `{requestId, expected: {step, attempt?}, session?, provider?, model?, effort?, asRecommended?, message?}`): without `expected.attempt` a new agent attempt of the step the owner was shown, in the Session `session` names (`{kind: fresh}` or `{kind: reuse, sessionId}`, required; judged again at the start, and a reuse is started one at a time with the other starts of that Session; the selection is part of the request digest, so the same `requestId` with another Session is `WORKFLOW_STATE_CONFLICT`); with it (Continue) a new Turn of that active agent attempt in its own Session. `provider`, `model` and `effort` choose the agent of a fresh Session only (naming them for a continued Session, or `session` with Continue, is `WORKFLOW_INPUT_INVALID`); `message` is the owner's note after the brief. `asRecommended: true` accepts the default the owner was shown (for a new Session with its `provider`, `model` and `effort`): when the default is another one by now, the start is refused with reason `recommendation-changed` and the option of now, before anything is written; it is not part of the digest, and Continue refuses it. It answers `started | continued` with the attempt, Session and Turn; the same `requestId` again returns the same attempt and Turn and completes what a failure left out. Every refusal that can be known comes before anything exists: `WORKFLOW_AGENT_UNAVAILABLE` with `details.agent` (a Session refusal on the way is mapped to `provider-not-ready`, `checkout-busy`, `agent-limit` or `session-unavailable`), `WORKFLOW_ATTEMPT_MISMATCH` for a stale position, `WORKFLOW_DIRTY_BASELINE`, `WORKFLOW_BASELINE_CHANGED`. `GET .../check` answers the position and the agent option with the same reasons, the checkout's baseline included. Without an Engine (the demo) these routes answer 503 `WORKFLOW_UNAVAILABLE`.
- **Stop** (`{requestId, attemptId}`) cancels the Turn; the step stays locked until the process is proven ended. **Take over** (`{step, attempt}`) ends the agent attempt `taken-over` and starts the owner's attempt; while the agent may still run `WORKFLOW_SPECIFICATION_BUSY`, while a return waits `WORKFLOW_POSITION_INVALID`. Take over commits nothing.
- **Interrupt** (`POST .../agent-execution/interrupt`, `{requestId, step, attempt, work: none | commit, interruptsDigest}`) ends a non-finishing agent attempt whose last Turn is settled as `interrupted`; the run rests ready at the same step and the attempt's work becomes a work-in-progress commit (`work: commit`) the next attempt continues from in a new Session. `interruptsDigest` is the digest the owner was shown; another set of paths refuses `WORKFLOW_INTERRUPT_WORK_CHANGED` with the paths. Further refusals: `WORKFLOW_ATTEMPT_MISMATCH`, `WORKFLOW_SPECIFICATION_BUSY` (the agent may still run), `WORKFLOW_POSITION_INVALID` (a return or result waits), `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`. The same `requestId` again completes or replays it. Once interrupting starts, Continue, Take over, Return, messages and the agent's writes are refused `WORKFLOW_ATTEMPT_INTERRUPTED`. `GET .../interrupt/check?step&attempt` reads the checkout and answers the paths, the digest, and the next attempt's agent option.
- **Return during an agent attempt (D19).** When an agent Turn of the active attempt may still run, `return` answers `kind: return-requested` (with the attempt, Turn and `stop?: sent | failed`): the return is recorded, the Runtime stopped the Turn (`failed`: stop it again), and it applies once the process is proven stopped (a late proposal is then `WORKFLOW_ATTEMPT_MISMATCH`). Otherwise it returns now (`kind: returned`).
- **Owner confirmation (D17).** An agent result that takes a decision only the owner takes (an owner-authority effect such as `approve-draft-tasks`, a transition marked `confirmation: owner`, or `taskDecisions`) leaves the run `awaiting-confirmation` (projection with the agent's `proposal`, `confirms` and `confirmsDigest`; `actions.confirm` / `actions.reject`; attention item `awaiting-confirmation` offers `confirm-result` and `reject-result`). The agent's drafts are written and its attempt commit ran; nothing else applies until Confirm.
  - `confirm` (`{requestId, step, attempt, confirmsDigest}`) applies the transition, the Task decisions and the effects with the owner as actor, judged again by every finish rule, as an ordinary owner write (`postActions`: `commit-execution-state`). A digest that no longer matches (a draft added, removed or edited, its `task.md` included) is `WORKFLOW_CONFIRMATION_CHANGED`; with Git on, while the attempt's own commit has not run or failed, `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` (`actions.confirm.unavailable` says which, with the failed commit's `code`): retry the attempt commit first.
  - `reject` (`{requestId, step, attempt, feedback}`, feedback required) makes the step ready again with the feedback as its handoff (`kind: return`); the agent's work stays committed. With Git on it is refused `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` exactly like `confirm` while the attempt's own commit has not run or failed (`actions.reject.unavailable`, the same as `actions.confirm`'s).
  - The same `requestId` again is replayed; a confirm or reject of an attempt another request decided is `WORKFLOW_ATTEMPT_MISMATCH`, one with nothing waiting `WORKFLOW_POSITION_INVALID`. While a result waits, start, finish and return are `WORKFLOW_POSITION_INVALID`. An agent finish outside an agent attempt that takes such a decision is `WORKFLOW_OWNER_DECISION_REQUIRED`.
  - While an agent works in the checkout, `confirm` and `reject` answer `{subject, answer, replayed?}` instead: the answer is saved and applied after that agent ([ADR 0049](../decisions/0049-saved-answer-to-an-agents-result.md)). The position then has `answer` (`state: saved` with `waitsFor?` or `reason?`, or `state: needs-review` with `reason {code, message}`; both with `decision`, `requestId`, `savedAt`, `feedback?`). While it is `saved`, there is no attention item and `actions.withdrawAnswer` (`{step, attempt, requestId}`) stands in place of `confirm` and `reject`. Another answer is `WORKFLOW_ANSWER_SAVED`.
  - `withdraw` (`{requestId, step, attempt}`, the `requestId` of the saved answer) takes it back and answers `{subject, withdrawnAt, answer?: {decision, feedback?}}`; repeating it is a success without `answer`, one that was applied already is `WORKFLOW_ATTEMPT_MISMATCH` (`details.resultDecision`), and one that names another answer than the saved one is `WORKFLOW_ANSWER_SAVED`.
  - For a client: take the feedback it offers again from `position.answer.feedback` before it sends the withdrawal, not from the response, which may be lost and is not repeated. Keep `actions.withdrawAnswer` while `checkoutHold` is `agent-outcome-unknown`: unlike other writes, a withdrawal works during an unknown outcome. The workflow inspector (`WorkflowNow`) still hides every action then.
- **Retry commit** (`attempt-commit/retry`, `{step, attempt}`) answers `postActions` (`attempt-commit`: `completed` with `commit {sha?, paths}`, `skipped` with a reason, or `failed` with `ATTEMPT_COMMIT_MIXED_AUTHORS`, `ATTEMPT_COMMIT_UNATTRIBUTABLE`, `MANUAL_COMMIT_CONFLICT` or another commit code, and `gitMessage` when Git gave a reason). It runs an attempt commit that failed, or that a crash left pending (while that commit runs in this process `WORKFLOW_SPECIFICATION_BUSY` `commit-in-progress`; while the last Turn is not finalized yet, `agent-turn`; during an unfinished Git operation `WORKFLOW_GIT_OPERATION_IN_PROGRESS`, with nothing recorded). For a confirmed attempt whose commit ran it runs the confirmation's owner commit again. Not a finished agent attempt: `WORKFLOW_ATTEMPT_MISMATCH`; its commit ran: `WORKFLOW_POSITION_INVALID`.
- **History** (`GET .../history`) lists `attempt` and `return` items newest first (at most 200, `truncated?`); an agent attempt adds `agent` with its provider, Session, Turns, how it ended, proposal, return request, step `events` (`started`, `turn-started`, `turn-ended`, `proposal-refused`, `return-requested`, `returned`, `finished`, `committed`, `commit-failed`, `taken-over`, `abandoned`, `awaiting-confirmation`, `confirmed`, `rejected`, `interrupted`), `ended: interrupted`, `continues` (the interrupted attempt it continues) and `interruption` (by whom, when, the work) and `work`.

### Findings of the run (ADR 0040)

- `findings` is present when the run has any [finding](workflow-findings.md): `open`, the `closed`
  counts, `pending` (part of a result that waits for confirmation) and `signals`.
- A result that passes the judged work reads `unavailable: findings-open` with `openFindings` while
  blocking findings of the step are open; the finish is refused `WORKFLOW_FINDINGS_OPEN`.
- `POST .../workflow/findings/decision` (`{finding, state: rejected | risk-accepted, reason}`) is the
  owner's decision outside a finish.
- `POST .../workflow/findings/answer` (`{step, attempt, finding, answer: {kind: addressed | disputed, text?} | null, expectedAt}`)
  saves or removes a person's
  [answer](workflow-findings.md#answers-a-person-saves-while-they-work) in the attempt they work on.
- Every answer has `actor` and `at`. `text` is absent when a person reported a fix without a note.
- `GET .../workflow/findings` lists every finding of the run, the closed ones with why, when and by
  whom, and `pending`. It is what `workflow findings list` prints; the projection has only the
  counts of the closed ones.

### Decision requests (#328 S2)

- **Facts.** Every subject's projection of a Specification whose run has not ended and whose pinned
  workflow is unchanged carries `decisions` (`DecisionFacts`): `returns`, the declared returns the
  run reached (`step`, `title`, `label?`; the checkpoints a decision may return to and an agent may
  recommend), and `executor`, who carries out a decision in place: `{kind: step, step, title}` (the
  Specification agent step the run is at, or reaches next without an owner step on the way, through a
  wait's `tasks-finished`) or `{kind: none, until?}` (a human-only step `until` comes first, or the run
  ends). `carrier` says who would carry out a decision in place made now, automation and the owner included, and
  `requests` lists the decided requests not carried out yet with theirs; `carrier` is what a client shows. Clients
  never derive any of it from the definition; the CLI prints the checkpoints and the carrier.
- **Completion.** A finish transition to `terminal completed` reads `unavailable: decisions-open`
  with `openDecisions` (`noteId`, `title`, `phase`) while decision requests are open. Precedence:
  `task-document-change`, then `tasks-open`, then `decisions-open`, then `notes-unreadable`, then `notes-open`, then `tasks-undecided`, then
  `gate-unsatisfied`, then `findings-open`. The
  refusal of the write is `WORKFLOW_DECISIONS_OPEN` with the same list. While note files
  do not read back, it reads `unavailable: notes-unreadable` (the attention item of that name has the
  files), and the refusal is `WORKFLOW_STATE_CORRUPT`. While other open notes nobody accounted for hold it, it reads `unavailable: notes-open` with `openNotes` (`noteId`, `title`,
  oldest first), and the refusal is `WORKFLOW_NOTES_OPEN`. When the workflow allows open notes
  (`openNotesAtCompletion`), the transition lists `openNotes` without being unavailable for them.
- **Decide** (`POST /api/specs/:specId/notes/:noteId/decide`, `{requestId, instruction, route}`) with
  `route: {kind: return, step}` applies the return in the same change, with the decision as the
  return's feedback (`Owner decision on note <id> "<title>": <instruction>`); refused
  `WORKFLOW_POSITION_INVALID` while a result awaits confirmation or the active attempt is an agent's,
  `WORKFLOW_SPECIFICATION_BUSY` (with `sessionId`) while an agent Turn holds the checkout, and
  `WORKFLOW_INPUT_INVALID` for a step that is not in `decisions.returns`.

### Wait, return and Abandon

- `reevaluate-wait` carries the named `step/attempt` of a waiting
  Specification. It returns `settled` or `already-settled` for the same
  tasks-finished outcome; other stale outcomes conflict. Open/escalated/broken
  Tasks produce `WORKFLOW_TASK_BLOCKED`; corrupt Task records can refuse 503.
- `return` is only to a declared earlier step; optional reason becomes handoff
  feedback. `abandon` is final and requires a reason. A same-reason retry
  replays the outcome but does not bypass pending writes, broken Tasks or
  conflicting operations. Close remains a different operation and also
  checks Git/workspace admission.

## Refusals and authoritative sources

- The Runtime sends typed `WorkflowError`: `error` repeats stable `code`,
  `message` is display-only and `details` contains structured blockers.
  `WORKFLOW_EXIT_BLOCKED` includes blocker groups. `WORKFLOW_TASK_CONTEXT_UNRESOLVED`
  distinguishes unresolved entries and awaited process artifacts.
  `WORKFLOW_GATE_UNSATISFIED` includes entry/exit phase and all failed gates;
  `WORKFLOW_TASKS_OPEN` lists each still-open Task after finish decisions, and
  `WORKFLOW_TASKS_UNDECIDED` each draft or escalated Task that keeps a wait step from being entered.
  `WORKFLOW_SPECIFICATION_BUSY` carries `details.cause` (`agent-turn` and `agent-turn-unknown` with
  `details.sessionId`: an agent Turn holds the write claim of the Specification's checkout, or ended without a verified
  outcome; `claim-not-held`; `close`; `write-in-progress`; the commit admission's causes). The
  attribution codes (`WORKFLOW_DIRTY_BASELINE` ... `WORKFLOW_NESTED_REPOSITORY`,
  `WORKFLOW_PROJECT_CONFIG_EDITED` among them) carry
  `details.attribution` `{paths, count, undeclared?, unchanged?, remedies?, incomplete?}`: the first
  paths of `count`; for `WORKFLOW_UNDECLARED_CHANGES` the undeclared and the declared-but-unchanged
  files; for `WORKFLOW_UNREGISTERED_DOCUMENTS` the remedies (`classify`, `delete`, `restore`);
  `incomplete` when the checkout could not be read in full, so nothing was attributed.
- Client-visible 404, 409, 422 and 503 codes and error bodies live in
  generated OpenAPI and the `WorkflowErrorSchema`; `CONTROL_LOCK_BUSY`
  is retryable with `Retry-After`, other lock-corruption/ownership errors
  are not blindly retried. This same contract is used by Task commands.
- `specification.exit.close` describes **workflow** readiness only; a successful
  workflow gate does not guarantee Git Close will succeed. The Close preview
  and mutation can additionally refuse repository, pending document commits
  or occupied worktrees ([Close admission](../runtime/specification-close-admission.md)).
