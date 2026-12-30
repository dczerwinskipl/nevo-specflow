---
id: architecture.workflow.workflow-agent-attempts
type: architecture
title: Workflow agent attempts, owner confirmation and the attempt commit
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - changing how an agent attempt starts, proposes, finalizes or commits (Run with agent)
  - implementing owner Confirm, Reject, Stop, Return, Take over or Interrupt of an agent attempt
  - reviewing attempt attribution, the attempt journal or the workflow history
summary: >-
  Engine side of agent step execution: attempt binding and journal, the finish proposal, attribution
  checks, finalize after the agent's process stopped, owner confirmation of owner-only decisions,
  Stop/Return/Take over, the workflow history and the attempt commit.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-storage-and-recovery
  - architecture.runtime.agent-step-execution
  - architecture.runtime.document-commit-policy
  - adr.0026-agent-step-execution
---

# Workflow agent attempts

## Agent attempts

An agent attempt is the attempt an agent works on when the owner runs a step with an agent ("Run
with agent"; [ADR 0026](../decisions/0026-agent-step-execution.md)). The Engine side is
`workflow/agent/`; the Runtime side (capability, broker, Session and Turn) is
[agent step execution](../runtime/agent-step-execution.md). Every operation below runs in the
workflow's `serialize` section (the project control lock) and is admitted against the writer
claims like every other workflow write.

**Start and binding.** `startAgentAttempt` is the ordinary start with three additions: a trusted
`AgentActor` whose `sessionId` the Runtime chose, an **expected position** (a new attempt of
`step`, or Continue of the active attempt `step#attempt`; a stale one refuses before anything is
written), and the baseline admission (below). The attempt's `hostData` is its binding
`{kind: agent-attempt, attemptId, workspaceId, contextDigest?, launch: {session, effort?}, configuration?, configurationChanges?}`
(`agentAttemptBindingOf`), committed with the run. `contextDigest` is the Task context digest of
the agent context the start reads in the same section, before anything is written; the start
returns that context, so the Turn is briefed with exactly what the attempt records. The same section
then records the Turn `{invocationId, turnId, boundAt, contextDigest?}` in the attempt's local
journal (the digest the Turn is briefed with: a Continue's is the context when it is bound); each Continue appends a Turn (at
most 100), and a Turn is bound only once the one before it settled, because every write is refused
while an unsettled agent claim exists. A crash between the two leaves an active attempt with no
Turn, which the same Session continues.

**What the attempt worked with.** `configuration` (`AgentAttemptConfiguration`,
[ADR 0041](../decisions/0041-a-run-carries-its-workflow-definition.md)) records the archetype, its
instructions, the path and hash of its profile, its session policy, the tool rules and the work mode. The
start takes them from the values it uses: the Engine the archetype and the profile file its brief names
(one that changed in between refuses the start with `WORKFLOW_STATE_CONFLICT`), the Runtime the rules and
the mode of the first Turn. The profile's text is stored
[beside the history](workflow-storage-and-recovery.md#storage-layout-and-revisions), once per content.
That text and the text of the instructions are recorded only when they are the committed ones
(`recordedText`): the profile in the `HEAD` of the Specification's checkout, the instructions in the
definition file in the `HEAD` of the Project Home. Otherwise the record has the hash and
`textLeftOut: true`, also when Git is off or cannot tell; the start goes on. A
later Turn (a Continue, or a first Turn whose dispatch is completed after a crash) is started with the
current archetype, profile and rules, and in the mode its request or its Session names. When that is not
what the attempt records, `recordTurnConfiguration` adds an entry to `configurationChanges` before the
Turn is dispatched: its time, the settings that differ and, in `removed`, those the Turn no longer has.
Nothing is written when nothing differs. An attempt of a person, and one from before the record existed, has no
`configuration`.

A start that restores secured work ([ADR 0037](../decisions/0037-discarded-work-snapshot.md)) is briefed
with, and records, the profile as it is after the restore. It reads that text from the secured work, so
every refusal comes before a file is written.

**Journal** (`journal/`, `<stateRoot>/engine/operations/agent-attempt/<attemptId>.json`, `settled/`
once nothing is left to run): the subject, step, attempt and actor, the Turns, the finish proposal,
the last settled Turn's dirty set, the owner's return request, the take-over, the confirmation state
and the post actions with what their last run reported (for the attempt commit: the commit's sha
and how many of its paths SpecFlow wrote and the agent declared, counted when the run is recorded,
which the history's `work.commit` serves). It is local and never committed, so a refused proposal is never part of the
Specification's history. A journal that does not parse fails closed (`WORKFLOW_STATE_CORRUPT`).

**Proposal** (`proposal/propose.ts`). The agent's `workflow finish` is not a finish:
`proposeAgentFinish` validates the input completely with `planFinish` (legal transition, feedback,
exit gates, open Tasks, draft conflicts, [findings](workflow-findings.md)) plus the attribution checks, and records it as the
journal's `proposal` (`pending`), with its changed files (`changes.paths`) and the finish digest.
The changed files are the agent's explicit list, validated against the dirty set (an empty list
declares none and is refused while a file changed), or, with no `changes` in the request, the dirty
set outside SpecFlow's folders (`detectedChangedPaths`, the set an explicit list must equal),
resolved when the proposal is submitted. The detected set is every dirty file there that the Engine
did not write, whoever changed it (an owner's edit in the same checkout during the Turn included);
`--changed` and `--no-changes` are the strict forms that refuse a file the agent did not name; the finalize judges and commits the recorded list either way. With Git
off nothing is detected or checked, so no file is recorded. Only the
attempt's current Turn submits, while its claim is `dispatched`; the same proposal again (same input,
same changed files) is `replayed`, a different one `replaced` while not finalized; a proposal of a
stopped or replaced Turn, or of an attempt the owner returned or took over, is
`WORKFLOW_ATTEMPT_MISMATCH`. The answer names the changed files the proposal carries (`declared` or
`detected`) and informational notices that never refuse it: `whitespace-only` names carried files
tracked in HEAD whose change is only whitespace or line endings (`boundary/whitespace.ts`: two
`git diff --numstat HEAD` runs, plain and with `--ignore-all-space --ignore-cr-at-eol
--ignore-blank-lines`; a file Git status reports with no diff counts as line endings only; binary,
added and deleted files are skipped). Its wording never tells the agent to undo with Git: rewrite the
file with its original line endings and finish again, or keep it and say why.

**Attribution** (`boundary/`, with Git on; with Git off nothing is checked). The facts are the
checkout's `git status` (ignored files never count) and, for each dirty path, the Engine's
uncommitted writes of it; a path is the Engine's when its bytes are the post-image of its latest
uncommitted write. Facts that cannot be read in full attribute nothing (fail closed).

| Check                                                  | When                                                  | Refusal                           |
| ------------------------------------------------------ | ----------------------------------------------------- | --------------------------------- |
| Clean baseline but for the Engine's own writes         | a new attempt, or one none of whose Turns settled yet | `WORKFLOW_DIRTY_BASELINE`         |
| Nothing changed since the previous Turn's dirty set    | Continue (start and dispatch)                         | `WORKFLOW_BASELINE_CHANGED`       |
| No uncommitted file without a type in a Spec directory | proposal and finalize                                 | `WORKFLOW_UNREGISTERED_DOCUMENTS` |
| No SpecFlow file differs from its Engine post-image    | proposal and finalize                                 | `WORKFLOW_ENGINE_FILE_EDITED`     |
| No project file that controls agents changed           | proposal and finalize                                 | `WORKFLOW_PROJECT_CONFIG_EDITED`  |
| Changed files equal the dirty set outside SpecFlow's   | proposal and finalize                                 | `WORKFLOW_UNDECLARED_CHANGES`     |
| No untracked Git repository inside the checkout        | proposal and finalize                                 | `WORKFLOW_NESTED_REPOSITORY`      |

"Outside SpecFlow's" means outside the Specification directories (from the configured
Specification root) and the Engine's namespace (from the Project Home), never hardcoded paths.
`details.attribution` names the paths (at most `ERROR_DETAIL_PATHS_MAX`, with the count).

The project files that control agents are the files of the Project Home outside the Engine's local
state: the agent instructions, agent profiles, definitions and configuration. SpecFlow did not write
them, so they have their own refusal: an attempt never commits a change of one. The agent restores
the file, or the owner commits the change and the agent finishes again. SpecFlow's own files are
checked first.

**Finalize** (`finalize/finalize.ts`). Once a Turn ended and its process is proven stopped, the
Runtime calls `finalizeAgentAttempt(attemptId, intent, receipt)`. It takes the control lock once
and, admitted under the `finalize` form of the Turn's own claim
([workspace execution claims](../runtime/workspace-execution-claims.md#the-checkout-is-the-claim)):

1. publishes the step state: the owner's recorded return request applies as `returned`; else the
   pending proposal is re-validated with exactly its recorded actor and input (attribution
   included) and published as the attempt's finish, with the declared paths' content hashes as
   judged now; a refusal publishes nothing and is recorded on the proposal (`refused`);
2. records the journal: the outcome, the Turn's `finalizedAt` and the checkout's dirty set, and the
   post action `attempt-commit` as `pending`;
3. settles the claim with the native-result receipt (`settleWorkspaceExecutionInSection`).

Store change first, settlement last: two durable publications, not one transaction; no other
writer is admitted in between. The same finalize again is the recovery (a published finish replays
by its request digest, a recorded journal is not written again, the settlement repeats with the
same receipt). Errors that are no verdict (corrupt state, busy, source unavailable, a document write
of the Turn still open) leave the claim held and the proposal pending. A Turn without a proposal
ends as `turn-ended`: the attempt stays active and the owner can Continue, Take over or Return.
Post actions run after the lock is released (`finalize/post-actions.ts`); a failed one stays
`failed` for the owner's Retry commit and is never retried by recovery on its own. One a crash left
`pending` is run by recovery at the next Runtime start, or by the owner's Retry commit at once
(the same operation id and locks; refused `WORKFLOW_SPECIFICATION_BUSY` `commit-in-progress` while it
runs in this process, `agent-turn` while the last Turn's claim is not settled yet).

What the finalize judged a proposal on (`proposal.judged`, the declared paths' hashes) is journaled
before the step state is published, and once recorded it is final: a finalize run again after a crash
at any point past that record takes those hashes and never judges the checkout again, so an edit
made in between is refused by the attempt commit (naming the path), never committed as the agent's.

### Attempt commit

The attempt commit (`finalize/attempt-commit/`, ADR 0026, D15) is the attempt's one commit, in place
of `commit-execution-state` ([commits of the execution state](workflow-storage-and-recovery.md#commits-of-the-execution-state)).
A finalized agent attempt runs the post action `attempt-commit` whatever `git.commits.auto.documents`
says, after the finalize section released the lock: one manual commit (lease, journal,
verification, prune) on the branch the checkout is on, holding the Specification's ledger entries
that only the attempt's Turns made (judged by each entry's durable `authors`, never truncated, see
[the ledger](../runtime/document-commit-policy.md#uncommitted-ledger);
the attempt's start and finalize attribute their execution state to its Turns) and the declared
paths whose content still has the hash recorded at publication. With automatic commits on, the
Specification's document queue drains first. The agent notes its Turns recorded
([ADR 0031](../decisions/0031-agent-notes.md)) are ledger entries of those Turns, so the attempt
commit takes them, with the note changes (resolutions) of
[ADR 0032](../decisions/0032-agent-note-lifecycle.md), so an `implemented` resolution lands in the
same commit as its fix; a note or note change left by an attempt that ended without its commit
never blocks the next start, whose commit takes it without the agent's code. A note decision recorded by an
attempt the owner interrupted is marked `interrupted` (its work is unfinished, unverified work in
progress), like a suspended one.

- Subject `spec(<task id | specification>): <step title> (attempt n) by agent in <slug>` (a shorter
  form is taken whole when it does not fit), a body naming the agent's provider and model by the
  model's catalogue title recorded at the start, trailers `Nevo-Action: attempt-commit`,
  `Nevo-Attempt`, `Nevo-Step`, `Nevo-Model` (the model id) and, for a Task, `Nevo-Task`.
- An entry the attempt changed together with someone else (`ATTEMPT_COMMIT_MIXED_AUTHORS`), a
  declared path that could not be hashed (`ATTEMPT_COMMIT_UNATTRIBUTABLE`) or a path changed since
  (`MANUAL_COMMIT_CONFLICT`, a genuine foreign edit: restore it or commit it by hand) refuses the
  whole commit. A mixed entry is unreachable through SpecFlow's actions (see
  [While an attempt commit waits](#while-an-attempt-commit-waits)): its refusal names the files and
  suggests no Git remedy; the step stays published, the
  result reports `postActions: [{action: attempt-commit, status: failed, code}]`, and the owner
  retries it (`.../workflow/attempt-commit/retry`, `workflow retry-commit`). On another branch than the one of
  the attempt the code is `ATTEMPT_COMMIT_BRANCH_CHANGED`.
- During an unfinished Git operation the commit is not tried: it stays pending and is made after it, only while it is
  still the same commit ([ADR 0047](../decisions/0047-one-rule-for-an-unfinished-git-operation.md), point 9).
- When Git itself refuses, the failure carries `gitMessage` next to its code: Git's own `fatal:` and
  `error:` lines of the forms SpecFlow knows (`version-control/commits/git-message.ts`), at most three
  lines and 500 characters. Git prints configured commands with their arguments, remotes, identities
  and paths, so a line of another form is not repeated: the message then says that it is not shown.
  A path is shown only when it is one of the files of that commit; a filter's name is not shown. The attempt
  journal keeps it, and the history, the hold and the CLI show it. SpecFlow's commits run no hooks,
  so a refusal never comes from one. A common cause on Windows is `Filename too long`: shorten the
  path, or enable long paths in Git (`git config core.longpaths true`), then Retry commit. Git run in
  another language gives no message, only the code.
- It runs also for a result that then waits for the owner's confirmation; the owner's later Confirm
  is committed by `commit-execution-state`. A Take over commits nothing. Push stays out of scope
  (ADR 0018).
- The owner's `commit-execution-state` takes only what its own operations wrote, closed under shared
  operation ids (#259, [document commit policy](../runtime/document-commit-policy.md#task-and-auto-commit-policy)),
  and leaves out what an attempt commit still takes: the entries of the Turns of an attempt in
  progress, or of a finished one whose attempt commit is pending or failed (`executions` of the
  attempt holds of the Specification's own checkout, see below). The execution state of an attempt
  that ended without its own commit (taken over, returned) goes with the owner's next commit of the
  same subject whose operations reach it (the same run record); anything else of it stays for the
  owner to commit on the Branch page.
  It is never `completed` while it left an owner change uncommitted because of agent work: an
  owner's change tied to waiting agent work (closed under operations, or inside the same entry)
  fails `WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, and agent-written execution state while the attempt
  journals cannot all be read fails `WORKFLOW_STATE_CORRUPT`; both name the held paths (`held`).

### While an attempt commit waits

**One source of truth.** Which uncommitted paths finished agent attempts hold, and which operation
may take them, is one query: `readAttemptCommitHolds` (`finalize/attempt-commit/holds.ts`), the
engine port `attemptCommitHolds(workspaceId)`, keyed by the checkout of the Specification acted on.
Per attempt whose commit is pending or failed it returns the wait (named attempt, reason, code), the
Turns whose writes are its own and the paths its commit takes (its ledger entries, mixed ones
included, and its declared files); it also returns the agent executions an attempt commit still
takes (the Turns of an attempt in progress or of a held one). It fails closed (`readable: false`)
when an attempt journal or a ledger record cannot be read, or a listing was cut short. Every
admission below is a thin adapter over it: the workflow's (`specificationAttemptCommitWait`, which
resolves the Specification's checkout), the document writer's and the document tree's, the manual
commit's, Close's and the owner's `commit-execution-state`.

With Git on, while a finished attempt's commit is pending or failed
(`specificationAttemptCommitWait`), every workflow write of its Specification is refused before
anything is written (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, naming the attempt): the execution store's
admission (`attempt-commit-admission.ts`, beside the claim and Close guards) refuses every non-empty
change not made under a Turn's own claim, so start, finish, return, wait re-evaluation, abandon,
Confirm, Reject, the Task commands and an agent's start are refused alike; Confirm and Reject ask
it before they plan. A Turn's own writes and its finalize are not guarded: one claim at a time, so
a running Turn was admitted before the attempt finished; refusing its finalize would hold its claim,
which the waiting commit's retry needs settled. The wait fails closed: a journal that cannot be read
(or a listing cut short) may be the one that waits, so every workflow write is refused
`WORKFLOW_STATE_CORRUPT` until it is repaired. Other Specifications are unaffected.

The agent's files are guarded at the document writer too (the same holds): while the commit
waits, a document write not made under one of the attempt's
own Turns to a path that commit takes (its ledger entries, mixed ones included, and its declared
paths) is refused under the reservation lock before anything is written or queued
(`DOCUMENT_COMMITS_PENDING`, `cause: attempt-commit`, naming the attempt and the paths; the owner's
save, create, rename, move, delete and Task document edits alike). The other paths stay writable.
The document tree reports the same holds (`attemptCommit`, actions `attempt-commit`); holds that
cannot be read refuse every write `COMMIT_BLOCKED` and show `commit-blocked`. See
[document commit policy](../runtime/document-commit-policy.md#agent-writes).

No other commit takes those paths either: the manual commit (Specification and Workspace scope, and
the owner's `commit-execution-state`) refuses a selection that contains one, at its admission and
under the lock of its reservation, with the same `DOCUMENT_COMMITS_PENDING`, `cause:
attempt-commit`; only the attempt's own attempt commit is exempt, proven by an in-process authority
the attempt commit runner mints for that attempt. Close never accepts them as execution state it
archives along, pending or failed alike, and refuses before it reserves
([Close lifecycle](../runtime/specification-close-lifecycle.md)). So a Retry always holds all of the
agent's work.

The projection (`withAttemptCommitWait`) shows it for every affected action: `attemptCommit` names
the attempt and its subject (Retry commit), `start`, `finish`, `return`, `confirm` and `reject`
carry `unavailable {reason: attempt-commit-pending | attempt-commit-failed, code?}`, the next
step's agent option is unavailable with that reason (`detail`: the code), the Task actions and New
task are `attempt-commit`.

**Owner commits around an attempt.** Reject and a Return (applied now, by the finalize once the agent's
Turn stopped, or by the owner's next Return or Take over when the Turn never ran) commit the owner's
change at once (`afterOwnerChange`, the ordinary `commit-execution-state` seeded by the change's own
operation ids, results in `postActions`). A new agent attempt (Run with agent, Hand to agent) starts
where SpecFlow's own workflow state of the Specification is committed, without a sweep (#259, option
B): once the start's own checks passed in a section that writes nothing, it commits only the owner's
own workflow state of the subject (`ownerStartCommit`: the owner's operations on the subject's run
record, with what travels with them; never another subject's records, an agent's entries or the
owner's drafts another operation wrote). Any other uncommitted workflow state
(`ownerWorkflowState`: another Task's take-over or edit, a held or failed commit) refuses the start
`WORKFLOW_OWNER_STATE_UNCOMMITTED`, naming the files: before action in the start form (Runtime
reason `owner-state-uncommitted`, "commit them on the Branch page"), in the start's probe before
anything is committed, and again after the start's commit for what that commit held. An agent note and
an owner's [decision about a finding](workflow-findings.md#the-owners-decision-outside-a-finish) never
refuse it. A Take over
commits nothing: the owner's attempt it starts is committed by its finish, and no agent can start
meanwhile. A Runtime that stops between a change and its commit leaves the files of that change
uncommitted; the owner's next start of the same subject commits them, and until then other starts of the
Specification are refused `WORKFLOW_OWNER_STATE_UNCOMMITTED`. So no agent entry ever shares a ledger entry with another author through SpecFlow's
actions.

### Owner confirmation

A decision only the owner takes (see [effect authority](workflow-definitions-and-gates.md#executor-admission))
does not apply from an agent's proposal. The finalize publishes the proposal as the core `finish`
with `confirmation`: the attempt ends with its transition and `outcome`, the record carries
`confirmation: {state: pending, hostData?}` (the host data holds the Task decisions,
`owner-decisions`, each with the hold of its Task at the proposal), and the run is
`awaiting-confirmation`. The Task drafts the attempt produced are written; nothing else applies. The
attempt commit runs now, as for a finished attempt (owner decision 2026-11-21), so the owner decides
on committed work.

- **Confirm** (`confirmAgentResult`, core `confirm`): takes the held transition with the owner as
  actor, with the Task decisions and the effects (for example `approve-draft-tasks`), judged again by
  every finish rule on the state as it is now (a refusal leaves the result waiting). It applies
  exactly what the projection showed: the request names `confirmsDigest` (the drafts it approves
  with the content revisions of their manifests and documents, and the Task decisions); another
  digest is `WORKFLOW_CONFIRMATION_CHANGED`. With Git on, it applies only once the attempt commit
  ran ([while an attempt commit waits](#while-an-attempt-commit-waits): `actions.confirm.unavailable`,
  Retry commit first). The change is an ordinary owner write,
  committed by the owner's `commit-execution-state` post action, never attributed to the agent's
  Turns; that commit never takes a ledger entry an agent Turn wrote.
- **Reject** (`rejectAgentResult`, core `reject`): the transition is not taken; the run is `ready` at
  the attempt's step with the owner's feedback (required) as its handoff (`kind: return`). Nothing the
  agent wrote is undone; it was committed with its attempt. With Git on it waits for the attempt
  commit exactly like Confirm (`actions.reject.unavailable`), and its run write is committed by the
  owner's `commit-execution-state` at once (`postActions`), so the next attempt starts clean.
- Both take a request id: the same request again is replayed; a confirm or reject of an attempt
  another request decided is `WORKFLOW_ATTEMPT_MISMATCH` (for a confirmed one: repeat that request,
  or Retry commit for its owner commit); with nothing waiting `WORKFLOW_POSITION_INVALID`. While a
  result waits, start, finish and return are `WORKFLOW_POSITION_INVALID`. The confirmation state is
  recorded in the attempt's journal after the store change, and repaired from the run by the next
  decision after a crash.
- The attention item `awaiting-confirmation` (actions `confirm-result`, `reject-result`) names the
  waiting result on the Specification or the Task.

**While an agent works in the checkout** (its Turn's claim is not settled, or its outcome is unknown) the
answer is saved instead of applied
([ADR 0049](../decisions/0049-saved-answer-to-an-agents-result.md), `agent/confirmation/`):

- `confirmAgentResult` and `rejectAgentResult` decide it in their control-lock section, the one that also
  admits Turns. They judge the answer as if it were applied, write nothing to the run and record it as
  `confirmation.answer` of the decided attempt's journal: `state`, `decision`, `requestId`, `actor`,
  `savedAt`, `order`, the `operationId` of its commit, and the `confirmsDigest` or the feedback. The same
  request replays; another one is `WORKFLOW_ANSWER_SAVED`.
- The projection's position stays `awaiting-confirmation` with `answer`: `saved` (and `waitsFor`:
  `agent-turn`, `agent-turn-unknown`, `git-operation` or `attempt-commit`; without it, `reason` when the
  last try was refused) or `needs-review` with its `reason`. A saved answer has no attention item and offers `actions.withdrawAnswer` instead of `confirm`
  and `reject`; automation waits with `answer-saved`. With `needs-review` the item is back
  (`answer: needs-review`), and Confirm and Reject work as before.
- `applySavedAnswers` applies the answers of a checkout in their order, each with its own commit (with automatic
  commits, as the queue groups them). One that
  still waits stays saved, one that is refused becomes `needs-review`, and both leave the others alone.
  It waits for commits that run in the checkout, about ten seconds in one run, and never for another
  checkout: a run for all of them takes them side by side. What passes by itself keeps the answer saved with its
  `reason`: `WORKFLOW_SPECIFICATION_BUSY`, `WORKFLOW_TASK_BUSY`, `SPEC_SOURCE_UNAVAILABLE` and `SPEC_BUSY`,
  except its causes `held-limit` and `recovery-required` and a Task document change whose commit failed or
  needs recovery (`WORKFLOW_TASK_BUSY`), which the owner has to clear, and a
  `COMMIT_BLOCKED` that the commit queue would try again too (`index-locked`, for example).
  While the run does not read back, the answer stays saved with that error as its `reason`; when the checkout reads
  but has no such Specification, Task, run or attempt, it becomes `needs-review`. An answer whose files are not all
  committed stays `applied` in the journal, and each run looks again. Its `reason`, which the Git state shows as
  `uncommittedDecisions` while files of it are uncommitted, is `COMMIT_HELD` at once when the commit left files of it
  out, and the error of the commit from its second failure. With automatic commits it is `COMMIT_QUEUED`, which is
  not shown, and `COMMIT_BLOCKED` once Git refused the queue more than once.
  The host calls it ([when](../runtime/agent-step-execution.md#saved-answers)).
- The admission of a Turn refuses `WORKFLOW_ANSWER_SAVED` while an answer that waits for nothing is saved
  in the checkout, and `WORKFLOW_STATE_CORRUPT` while the journal of an attempt cannot be read: it may
  hold one. The message names the files and what to do. An answer that waits for a commit or a Git operation refuses no Turn, because an agent may be
  what ends that wait.
- `withdrawSavedAnswer` removes a `saved` or `needs-review` answer by its request id and returns its
  decision and feedback, which nothing keeps. Once the result is decided it is `WORKFLOW_ATTEMPT_MISMATCH`
  with that decision (`resultDecision`); while another answer is saved, `WORKFLOW_ANSWER_SAVED`. A
  repeated withdrawal succeeds with nothing to return. Without the run in the checkout, the state of the
  answer in the journal decides. While the run does not read back, nothing is
  withdrawn: `WORKFLOW_GIT_OPERATION_IN_PROGRESS` during an unfinished Git operation, else `WORKFLOW_STATE_CORRUPT`.
- A held suspension is decided at once, never saved: no agent starts in its checkout.

### Held suspension

An agent's escalating finish of a Task step (a suspension, `escalate: true`) that leaves uncommitted
work is held for the owner inside the open attempt ([ADR 0035](../decisions/0035-held-suspension-of-an-agent-attempt.md)):

- **When.** A Task subject, Git on, and the attempt has work: declared files, or ledger entries of
  its Turns other than SpecFlow's own records. Without work (or with Git off) the escalation is
  published at the finish. A transition that delegates the disposition (`work.delegated`, see
  [workflow definitions](workflow-definitions-and-gates.md#delegated-work-of-a-suspension)) is
  published at once with the delegated disposition applied (`Nevo-Delegated: definition`): the
  agent's explicit `--work` if delegated, else the set's only one of commit and set-aside; discard
  only when named. A delegated set-aside or discard whose check fails is held instead.
- **Proposal.** The agent's `--work` is recorded with its proposal (`proposal.work`) and shown as
  `heldSuspension.proposedWork`; the owner's Confirm without `work` applies it.
- **Held.** The finalize judges the finish, records the judged work, then sets the proposal `held`
  and the journal's `suspension` (`held`, `stepTitle`, `heldAt`); nothing is published, the Turn's
  claim settles. `attemptCommitHolds` holds the attempt's paths with reason `held-suspension`
  (with `suspension`: the transition, feedback, `heldAt` and `digest`), so the document writer,
  the manual commit and Close refuse them. `specificationWaitOf` skips the reason: the
  Specification's other writes go on. No attempt starts in the checkout (`assertNoHeldSuspension`
  in start and Hand to agent; the projection's `start`, `handToAgent` and next agent are
  `unavailable`, `held-suspension`). The held attempt's Continue (`admitAgentTurn`) and Return and
  the Specification's abandon are refused `WORKFLOW_SUSPENSION_HELD`. Take over ends the proposal
  refused (`WORKFLOW_SUSPENSION_TAKEN_OVER`) with no Git effect.
- **Confirm** (`confirmHeldSuspension`, routed by `confirmAgentResult`): `confirmsDigest` is the
  held digest (`heldSuspension.confirmsDigest`), the work must be as judged
  (`WORKFLOW_SUSPENDED_WORK_CHANGED`). The journal records `confirming` with the decision, the
  finish is planned again with the agent's actor and published through `attributedStore` of the
  last Turn, then `confirmed` with the attempt commit pending (`suspended: {work: commit, by:
owner}`), which runs after the section. `recoverAgentAttempts` completes a `confirming` journal
  first (`recoverHeldSuspension`); a published finish replays.
- **Reject** (`rejectHeldSuspension`, routed by `rejectAgentResult`): the proposal is refused
  (`WORKFLOW_SUSPENSION_REJECTED`), `suspension` is `rejected` with the decision, and the reason is
  queued as an owner message for the next Turn. The result names `continues` instead of a
  `continuation`. Continue is the owner's next request.
- **Projection and history.** `heldSuspension` on the held subject's projection (paths at most 50,
  `count`, `confirmsDigest`, and `findings`: what Confirm also changes in the run's findings, in the
  shape of `findings.pending`), `actions.confirm`/`reject` naming the attempt, and an
  `awaiting-confirmation` attention item for the active attempt. The history adds the events
  `suspension-held`, `suspension-confirmed`, `suspension-rejected` and `commit.suspended`.

### Interrupt

The owner ends an open agent attempt without a result, so that the step's next attempt (any agent
the step allows, in a new Session) continues its work
([ADR 0036](../decisions/0036-interrupted-agent-attempt.md)). `interruptAgentAttempt`
(`agent/interruption/`, HTTP `POST .../agent-execution/interrupt`, CLI `workflow interrupt`):

- **Core.** The command `interrupt` ends the active attempt with outcome `interrupted` and the run
  rests `ready` at the same step (continuation `owner-action`); the handoff passes through. A wait
  step is refused. Replay accepts an `interrupted` record as the last one.
- **Refusals**, in order, in the control-lock section: an actor other than the owner
  (`WORKFLOW_EXECUTOR_NOT_ALLOWED`; the broker refuses `workflow interrupt`); not the active agent
  attempt (`WORKFLOW_ATTEMPT_MISMATCH`); another attempt commit waits
  (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`); the last Turn's claim admitted, dispatched or unknown, or a
  Turn write still open (`WORKFLOW_SPECIFICATION_BUSY`: `agent-turn`, `agent-turn-unknown`,
  `write-in-progress`); another writer of the checkout; a held or confirming suspension
  (`WORKFLOW_SUSPENSION_HELD`); a pending proposal or a requested return
  (`WORKFLOW_POSITION_INVALID`); facts that cannot be read in full (`WORKFLOW_STATE_CORRUPT`); a
  digest other than the one shown (`WORKFLOW_CONFIRMATION_CHANGED`); work that cannot be attributed
  to the attempt (`WORKFLOW_INTERRUPT_WORK_CHANGED`, `details.attribution.paths`: a ledger entry
  shared with another author, a dirty path new or changed since the last Turn's dirty set, an
  oversize file, an unregistered or hand-edited SpecFlow file, a nested repository, or a partially
  staged file, whose Git status has both an index and a worktree change); `work` that does not fit
  (`WORKFLOW_INPUT_INVALID`).
- **The work** (`interruption/work.ts`, Git-free): the ledger paths only its Turns wrote (the attempt
  commit's selection), split into SpecFlow's records and documents, and the files of the last dirty
  set no ledger entry holds, with their recorded hashes. `work: commit` when there are documents or
  files, else `none`. `interruptsDigest` covers the attempt, its last Turn, when the dirty set was
  recorded, those files and hashes, the ledger paths and the proposal state; the projection and
  `workflow actions` show it, a new Turn changes it.
- **Phases.** The journal records `interruption` `interrupting` (the decision, the judged work, the
  last Turn's invocation id, the owner messages not confirmed as read); from then on
  `attemptCommitHolds` holds its paths as `attempt-commit-pending`, and Continue
  (`admitAgentTurn`), Take over, Return and owner messages refuse `WORKFLOW_ATTEMPT_INTERRUPTED`.
  The run change is written through `attributedStore` of the last Turn (the write guard exempts the
  attempt's own wait), then `interrupted` with the attempt commit pending, labelled
  `interrupted: {work?: commit, by: owner}` (`Nevo-Outcome: interrupted`, `Nevo-Work: commit`;
  subject "work in progress, interrupted"). The commit runs after the section; with no claim of the
  last Turn (a Turn that never started) it runs as for a settled one.
- **Idempotency and recovery.** The same request id completes an `interrupting` journal (the run
  change unless written, then `interrupted`) or replays an interrupted one; another request is
  `WORKFLOW_ATTEMPT_MISMATCH`. `recoverAgentAttempts` completes an `interrupting` journal and runs a
  pending commit (`recoverInterruption`), each only after checking that the last Turn is the one the
  interrupt was judged with (else `WORKFLOW_STATE_CORRUPT`, nothing committed). A failed commit is
  an ordinary `attempt-commit-failed` wait: Retry commit; the owner's own commit (ADR 0029) is the
  recovery exception and is recorded as `by: owner`.
- **The next attempt.** An ordinary start judged by every rule. While the run's last record is an
  interrupted attempt of the step, `sessionChoices` offers no Session to reuse (`preferred: fresh`)
  and a start naming one is refused `WORKFLOW_EXECUTOR_NOT_ALLOWED`. Its link to the interrupted
  attempt is the record just before it (`continuesOf`); its prior work carries `interrupted` (at
  most `INTERRUPTED_CHAIN_MAX` = 3 interrupted attempts of the step just before it, newest first,
  and their total; same-step attempts the owner took over or whose result the owner rejected are
  passed over, a Return, another step or any other same-step attempt ends the chain), and every
  finished `PriorAttempt` carries `interruptedBefore`, so Review's handoff names the
  work-in-progress commits too, also after the owner took over and finished the step.
- **Reads.** `interruptOptionOf` (Git-free availability for the attempt view),
  `checkAgentInterrupt` (with the checkout read, and `successor`: the next attempt's agent option,
  readiness and entry gates judged on the run with the interrupt applied in memory),
  `interruptedAttemptOf` (the interrupted attempt while the run rests ready at its step) and
  `agentInterruptFactsOf` (`workflow actions`).

### Set-aside and discarded work

The owner's Confirm of a held suspension and the interrupt may set the agent's work aside or
discard it instead of committing it ([ADR 0037](../decisions/0037-discarded-work-snapshot.md),
`agent/work-snapshot/`); both are _secured work_:

- **Input.** Confirm `work: commit | set-aside | discard` (default `commit`), interrupt
  `work: none | commit | set-aside | discard`; `discard` needs `confirmDestructive` (CLI `--yes`),
  else `WORKFLOW_INPUT_INVALID`; `set-aside` loses nothing and needs none. Only the agent's
  declared files are secured; SpecFlow's records and documents are always committed. So while a Git
  operation in the checkout is unfinished every one of these, `none` and `commit` included, is refused
  before anything is recorded (`WORKFLOW_GIT_OPERATION_IN_PROGRESS`).
  `assertWorkSecurable` refuses before anything is recorded: Git off, no agent file, or a file Git
  cannot secure exactly (`WORKFLOW_WORK_UNSUPPORTED`, naming the paths: oversize, symlink,
  submodule, unmerged, partially staged, filtered, changed since judged). `workSecureOptionOf`
  gives the same answer before the click (`checkAgentInterrupt`'s `secure`,
  `checkHeldSuspensionSecure`).
- **Post actions.** `securePostActions` records `[work-snapshot, attempt-commit]`, the
  disposition in the snapshot action.
  `currentPostActionOf` is the first action not done; `runSelectedNow` runs it, records it, and
  stops at the first failure. Holds, waits, recovery and Retry commit read the current action, so
  the commit never runs before the snapshot.
- **Snapshot** (`runWorkSnapshot`, under the checkout lease). Preflight, build S (parents HEAD and a
  commit of the files' index entries; tree HEAD plus the raw bytes; manifest and trailers in the
  message; fixed identity and date), create the ref
  `refs/nevo/<set-aside|discarded>/<specId>/<task/<id>|specification>/<attemptId>` create-only, then
  `cleanWorkPaths`: refused `base-changed` when HEAD's entries moved, each file must hold its
  secured bytes or be clean already, index from HEAD, tracked files checked out, new files removed,
  the result verified. Each blob comes from the buffer whose hash was checked; ignored files are
  never secured or cleaned. An existing ref goes straight to the cleanup (a retry). The attempt
  commit then commits the records only: label ` <outcome>, work set aside` or
  ` <outcome>, work discarded`, `Nevo-Work: set-aside | discard`, `Nevo-Snapshot`. Projections name
  the waiting action (`work-set-aside`, `work-discard` or `attempt-commit`), so the UI offers Retry
  set aside or Retry discard while the snapshot waits and Retry commit after it.
- **Restore** (`restoreSecuredWork`) moves the ref to `refs/nevo/restore-requested/...` (one
  `update-ref --stdin` transaction); refused when the run is not ready at the step
  (`WORKFLOW_POSITION_INVALID`), another Restore of the subject waits, or the plan fails. The next
  fresh agent start of that step (not a hand-over) applies it inside the start section, before the
  agent: `planRestore` (tier A: HEAD is the base; tier B: HEAD moved but none of the files did; both
  restore the files and their staged state; else `WORKFLOW_WORK_RESTORE_REFUSED` with the paths,
  ref kept, nothing written). Every other refusal of the start (baseline with the restored files,
  owner state, agent context, write admission) runs first; `applyRestore` runs last, then the new
  journal's `inherited` (accepted by the clean-baseline check, owned by the new attempt at finish,
  `Nevo-Inherited` on its commit, the brief's "Restored work" section), then the ref is deleted.
  ADR 0037 describes the residual window between the files and the journal.
- **Close and set-aside work.** Set-aside work (a restore requested included) and any `set-aside`
  ref no attempt journal names block the Close: `listClosingWork` splits the located work into
  what the Close deletes (discarded) and what blocks it (`setAside`); the preview returns
  `setAsideWork`, and the admission refuses `CLOSE_SET_ASIDE_WORK` (`assertNoSetAsideWork`) under
  the lock, before the confirmed-set check. `deleteConfirmedWork` refuses a `set-aside/` ref, and
  the Close journal accepts only `discarded` and `restore-requested` refs. Cancel and abandon
  never touch secured work.
- **Drop** (`dropSecuredWork`, `confirmDestructive`) deletes the ref; a successful Specification
  Close (or its recovery) deletes the Specification's discarded refs (`deleteConfirmedWork`, the
  slice owns the ref layout): exactly the set the owner confirmed from the Close preview
  (`closingWorkOf`, the restore-free listing), which the admission verifies under the lock
  (`assertConfirmedWork`) and records in the Close journal (ADR 0037). Listing (`listSecuredWork`) reads the refs
  and each snapshot's message, and only those whose securing attempt's `work-snapshot` is done;
  Restore and Drop act on no other. On a Task, Restore and Drop find only that Task's work. Why a
  Restore is unavailable comes with a `reason` (`files`, `not-next-step`, `restore-waiting`,
  `run-unreadable`). SpecFlow never pushes them; a `--mirror` push would carry `refs/nevo/*`.

### Stop, Return and Take over

- **Stop** is the Runtime's cancel of the Turn; nothing changes in the run. Once the process is
  proven stopped the finalize records `turn-ended`.
- **Return** (`returnDuringAgentAttempt`). Every rule of the return is judged now. If no agent
  Turn may still run (its claim settled or never admitted), it applies now, as `returnToStep` does.
  Otherwise the return is recorded on the attempt (`returnRequest: requested`), admitted under the
  Turn's own unsettled claim, without writing the step state; the Runtime stops the Turn and the
  finalize applies it as `returned` (a pending proposal is then refused). A request recorded while the
  claim was only admitted applies when that admission is abandoned as never dispatched.
- **Take over** (`takeOverAgentAttempt`, core `take-over`, F17): allowed once the last Turn's claim is
  settled (or was never admitted); while it may still run `WORKFLOW_SPECIFICATION_BUSY`
  (`agent-turn` or `agent-turn-unknown`), while a return waits to apply
  `WORKFLOW_POSITION_INVALID`. In one change the agent
  attempt ends with outcome `taken-over` and the owner's attempt of the same step starts with the same
  handoff. It commits nothing and undoes nothing: the owner's own finish commits the workflow state
  as any owner finish does (the agent's Task drafts the owner keeps included); the agent's declared
  code changes stay uncommitted until the owner commits them, and Close lists them.
- A Take over or Return that lands after a Turn was bound but before its claim was admitted refuses
  that Turn's admission (`WORKFLOW_ATTEMPT_MISMATCH`): it never runs.
- **Hand to agent** (ADR 0026 D19): the owner's active attempt of a step whose executors include
  `agent` exposes `actions.handToAgent` (`step`, `attempt`, and the agent option as for a start; the
  projection never reads the checkout). `startAgentAttempt` with `expected: { step, attempt,
handOver: true }` (Runtime: `POST .../workflow/agent-execution`; `GET .../agent-execution/check`
  answers its position with `handOver`) is a new agent attempt: the core `take-over` ends the owner's
  attempt `taken-over` and activates attempt n+1 for the agent with its binding, in one change
  (summary `hand step <step> to an agent (attempt n → n+1)`); the Task's readiness, context and entry
  gates are not judged again. Its checks are a start's (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`, the
  project hold, the provider's validation) plus `admitAgentTurn`'s owner-work check, run in the
  start's probe before the owner's commit: every dirty path but the owner's workflow state
  (`ownerWorkflowState`) refuses `WORKFLOW_OWNER_WORK_UNCOMMITTED` (attribution paths; Runtime
  reason `owner-work-uncommitted`), and the owner's workflow state the hand does not commit refuses
  `WORKFLOW_OWNER_STATE_UNCOMMITTED` (reason `owner-state-uncommitted`), so a refused hand commits and
  writes nothing. The new attempt's
  position carries `handedOverFrom`; its history detail `handedOverFrom` and its first event
  `handed-over` instead of `started`. The CLI has no command: an agent attempt needs the Runtime's
  Sessions.

### History

`readWorkflowHistory` (route `GET .../workflow/history`) lists every attempt and return of the
subject's run, newest first (at most 200), and for an agent attempt its provider, Session, Turns,
how it ended, the proposal and return request, its step events (`started` or `handed-over`, `turn-started`,
`turn-ended`, `proposal-refused`, `return-requested`, `returned`, `finished`, `committed`,
`commit-failed`, `taken-over`, `abandoned`, `interrupted`, `awaiting-confirmation`, `confirmed`,
`rejected`) and
the work it left (`readAgentAttemptWork`: uncommitted SpecFlow files only it wrote and those mixed
with another author, its Task drafts, its declared paths, the last dirty set, and the commit state).
An attempt whose result was held for confirmation carries the owner's decision once made
(`confirmation`: `confirmed` or `rejected`, when, by whom, a Reject's feedback), read from the run
record. What a committed attempt changed comes only from the paths its commit recorded; a commit without
recorded paths lists none (the dirty set holds every uncommitted path of the checkout, so it is
never taken for the commit), and the read never asks Git.
An interrupted attempt carries `ended: interrupted`, `interruption` (when, its `work`, and the texts
of the owner messages it never read, shown `not-delivered`) and `commit.interrupted`; the attempt
after it carries `continues`.
Partial work is never rolled back by the product.
