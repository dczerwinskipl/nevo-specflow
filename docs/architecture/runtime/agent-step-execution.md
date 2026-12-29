---
id: architecture.runtime.agent-step-execution
type: architecture
title: Agent step execution — broker, invocation capability and the agent attempt lifecycle
status: current
scope: specflow
areas: [runtime, workflow, ai, security, cli]
tags: [agent-execution, broker, capability, claims, finalize, recovery, redaction, permissions]
read_when:
  - changing how an agent runs a workflow step (Run with agent), Continue, Stop, Return, Take over or
    Interrupt
  - changing the agent broker, the invocation capability or what an agent Turn may write
  - adding a product CLI command (it must be placed as a read, a brokered write, a brokered read or
    refused)
  - changing the finalize, the attempt commit or the recovery of an agent attempt
  - diagnosing an AGENT_* broker refusal or a WORKFLOW_* attribution refusal
summary: >
  How one agent attempt of a Specification or Task step runs end to end: the owner route, the
  Engine start with the trusted agent actor, the Session and Turn, the per-Turn capability and the
  per-user local broker through which the agent's product CLI writes as the Turn's own claim, the
  derived scope, the finish proposal, the finalize that publishes the step and settles the claim in
  one lock section, the attempt commit, the owner's Stop, Return, Take over, Confirm, Reject and
  Retry commit, redaction, the provider allowlist, and recovery after a crash.
related:
  - adr.0026-agent-step-execution
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-agent-attempts
  - architecture.runtime.workspace-execution-claims
  - architecture.runtime.specification-documents
  - architecture.ai.session-storage-and-lifecycle
  - reference.api.specification-workflow
  - reference.cli.specflow-specification-commands
  - reference.protocols.session-provider-driver
---

# Agent step execution

The decisions are [ADR 0026](../decisions/0026-agent-step-execution.md). This page is the
vertical: what each part does, in the order a Turn meets it. The UI calls the action **Run with
agent**; code and API call it agent step execution.

## Where the code lives

| Part                                                                                                                               | Code                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agent attempt (start, scope, context, proposal, boundary, finalize, attempt commit, confirmation, owner actions, history, journal) | Engine `packages/specflow-engine/src/workflow/agent/` (`index.ts`)                                                                                                       |
| Writer admission of workflow writes, owned-claim forms                                                                             | Engine `workflow/write-admission.ts`, `workflow/state/claim-guard.ts`, `specs/coordination/resources.ts`, `specs/durable/claims.ts`                                      |
| Ledger authors, foreign-ledger refusal                                                                                             | Engine `specs/durable/ledger/model.ts`, `specs/documents/write/foreign-ledger.ts`                                                                                        |
| Neutral core: `hostData`, `awaiting-confirmation`, `confirm`, `reject`, `take-over`, outcome `taken-over`                          | `packages/workflow/src/execution/` (`run.ts`, `coordinator.ts`, `replay.ts`)                                                                                             |
| Capability, broker, owner routes, brief, availability                                                                              | Runtime `packages/specflow-runtime/src/features/agent-execution/` (`capability/`, `broker/`, `step-execution/`, `brief/`, `feature.ts`)                                  |
| Managed invocation (mint, activate, revoke, settle), allowlist plan                                                                | Runtime `features/sessions/lifecycle/managed-invocation.ts`, `lifecycle/permission-allowlist.ts`, `effects/engine.ts`; Claude `providers/claude/`                        |
| Wire contracts                                                                                                                     | `@nevo/specflow-contracts`: `runtime/agent-broker.ts`, `runtime/agent-permissions.ts`, `documents/agent-commands.ts`, `documents/agent-permission-rules.ts`, `workflow/` |
| CLI routing and broker client                                                                                                      | `packages/specflow/src/agent-broker/` (`routing.ts`, `client.ts`)                                                                                                        |

The Engine owns every rule (scope, admission, attribution, finalize, commit). The Runtime holds what
only a running process can hold (the capability, the broker endpoint, the provider process and its
native-stop evidence) and renders the brief.

## Lifecycle of one attempt

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner (UI or HTTP)
  participant RT as Runtime
  participant EN as Engine
  participant AG as Agent process

  O->>RT: POST .../workflow/agent-execution {requestId, expected, provider?, model?}
  RT->>RT: availability (demo, provider ready, other writer, baseline)
  RT->>EN: startAgentAttempt(AgentActor, expected, workspace, Turn ids)
  EN-->>RT: journal with the Turn binding, then attempt (hostData binding)
  RT->>RT: create the fresh Session (id from the actor) or join the Task
  RT->>EN: admit the Turn's claim (intent.attempt), Turn admissible?
  RT->>RT: mint capability (scope from the Engine), baseline admitted again
  RT->>AG: launch with NEVO_AGENT_BROKER, NEVO_AGENT_CAPABILITY, allowlist
  RT->>EN: claim dispatched, capability active
  loop During the Turn
    AG->>RT: product CLI write over the broker
    RT->>EN: same use case, owned execution (turn form), AgentActor
  end
  AG->>RT: workflow finish (proposal + changed paths)
  RT->>EN: proposeAgentFinish (validated, recorded in the journal)
  AG-->>RT: Turn ends; capability revoked, calls drained, process proven stopped
  RT->>EN: finalizeAgentAttempt(intent, native-result receipt)
  EN->>EN: one lock section: publish step, record journal, settle claim
  EN->>EN: post action: attempt commit
  EN-->>O: projection: finished, awaiting confirmation, refused or Turn ended
```

1. **Refuse before anything exists.** `startAgentStepExecution`
   (`step-execution/operation.ts`) checks the position the owner was shown (`expected.step`, and
   `expected.attempt` for Continue), the projection's agent option and the Runtime's reasons
   (`availability.ts`, in this order: the definitions' reason, `demo`, Sessions that are
   off, `git-operation-in-progress` (a merge, rebase, cherry-pick or revert in the checkout is not
   finished; `gitOperation` names it), `checkout-busy` (another agent works in the subject's checkout),
   `provider-not-ready`,
   `agent-limit` (as many agents
   as the project allows work elsewhere, `sessions.maxConcurrentAgents`), and, from the checkout
   read with the baseline, `profile-missing` (the archetype's agent profile is not a file the agent
   can read there; `detail` is the Engine's sentence), `dirty-baseline` or `baseline-changed`). Both are judged
   with the secured work the start would restore, as the start itself judges them. A refusal is
   `WORKFLOW_AGENT_UNAVAILABLE` with the option in `details.agent`, so the form can explain it; the
   dialog asks `GET .../agent-execution/check` when it opens. Before a Specification exists,
   Create with an agent asks `GET /api/agent-execution/check` (`admission`): the project's limit of
   agents at once, judged by the same `agentLimitDetail`, as `blocker`.
2. **Engine start.** `startAgentAttempt` runs the ordinary start in one `serialize` section with
   the trusted `AgentActor {archetype, provider, model, sessionId}`, an expected position (a stale
   one refuses), the baseline admission and the attempt binding as `hostData`
   (`{kind: agent-attempt, attemptId, workspaceId, contextDigest?, launch, configuration?, configurationChanges?}`). Just before that
   write it records the Turn binding `{invocationId, turnId, contextDigest?}` in the attempt's journal,
   so an attempt of a run always has a journal in the clone that started it. The start's own store
   change is attributed to the first Turn, so the attempt commit takes it. The agent context is read
   once, in the same section, in the start's admission hook: after the start's own checks
   (position, readiness, executors, entry gates), so a refusal never hashes it, and before anything
   is written. The start returns it, the Runtime renders the brief from it, and its Task context
   digest is what the attempt (a new attempt) and the Turn record. Process context entries (Task and
   Specification documents, project documents, sections and inline instructions) are pinned by their
   content digest; repository `path` references (source files, directories, tests and globs) are
   validated for existence and checkout path safety without hashing their contents. A reference to
   a section of a document is pinned by that section's bytes and briefed with its lines
   (`id#section`, `lines a-b`; see [context sections](../workflow/workflow-tasks.md#context-sections)),
   so an edit elsewhere in the file does not change the digest. A retried
   request whose Turn is not dispatched yet reads the context again (`resumeAgentTurnContext`) and is
   refused `WORKFLOW_STATE_CONFLICT` when its digest is not the Turn's; Continue briefs a new Turn
   with the current context. A Continue's `message` (the owner's note for the agent, at most
   `AGENT_OWNER_NOTE_MAX_LENGTH` = 4000 characters) is appended to that brief, after the queued
   owner messages, under "Messages from the owner (instructions, in order)" in the same Turn (D23), with the attempt's scope and allowlist, and recorded on the Turn in the
   journal (`ownerNote`; a `turn-started` history event carries it as `note`). A retried request whose Turn was dispatched already is answered from
   the attempt without a new brief.
3. **Session and Turn.** Session, Turn and invocation ids are derived from the request id, so a
   retried request finds what the first one made. The Turn records the digest of the request's
   payload (subject, expected position, provider, model, effort, note): the same request id with
   another payload is refused `WORKFLOW_STATE_CONFLICT` before anything is dispatched, so a resend
   never finishes the earlier choice under a new one. A fresh Session is created with the id the actor
   already names (origin `workflow`, title "Agent step execution"); a continued Session that moves
   into a Task's step is associated with that Task (`associate-tasks`). The Turn starts in
   Session's currently selected mode with the brief, the owner's messages and optional note
   (instructions, quoted and in order, never fenced as untrusted) and the allowlist. A queued owner
   message records its selected mode in the Engine journal; a later Session mode change does not
   alter the Turn that eventually carries it. Messages queued in different modes are carried by
   separate continuation Turns. The bound Turn request digest and message journal make this choice
   stable across retries and Runtime recovery.
4. **Claim and capability.** The claim intent carries `attempt {attemptId}`. Inside the admission
   section the Turn must still be the attempt's last Turn, and the attempt neither ended, returned
   nor taken over (`assertAgentTurnAdmissible`). The capability is minted with the scope the Engine
   derives from the journal; the baseline is admitted again now, under the claim, before the
   provider process exists. A write Turn of an attempt is never dispatched without a capability.
5. **During the Turn**, writes go through the broker (below). Each one (documents, Task drafts,
   execution state) is recorded in the uncommitted-changes ledger with the Turn as its author,
   whatever `git.commits.auto.documents` says: only the attempt commit commits it. A Turn ending
   finishes nothing.
6. **End of the Turn.** The capability is revoked; the Runtime waits up to 30 s for broker calls
   still running. If one still runs then, the Turn is recorded `unknown` instead of settled. With
   positive native-stop evidence the settlement of an attempt-bound claim calls
   `finalizeAgentAttempt` instead of the bare settlement (also from startup recovery and reconcile).

## Invocation capability

`capability/registry.ts`. One capability per write Turn of a Specification-associated Session
(an attempt's Turn or an ad-hoc Turn). The value is `nvcap_` plus 32 random bytes in base64url;
the registry keys entries by the value's sha256 and compares with `timingSafeEqual`. It is held only
in memory and never persisted: after a Runtime restart no capability is valid.

| State    | Admits                                                       | Entered when                      |
| -------- | ------------------------------------------------------------ | --------------------------------- |
| `minted` | nothing (`not-dispatched`)                                   | the claim was admitted            |
| `active` | broker calls, each counted until it answers                  | the claim was marked `dispatched` |
| `ended`  | nothing (`ended`); the last 256 are kept to word the refusal | the Turn ends (`revoke`)          |

The binding is `{invocationId, sessionId, turnId, specId, taskId?, workspace, scope, actor}`, built
by the Runtime from the Turn it admitted; nothing in it comes from the agent. An invocation holds at
most one capability.

## Broker

**Endpoint** (`broker/endpoint.ts`): listened on at first use, closed with the Runtime.

- Unix: `broker.sock` in a fresh `mkdtemp` directory, `chmod 0700`, verified after creation (a
  directory, not a link, owned by this user, no group or other bits).
- Windows: `\\.\pipe\nevo-specflow-agent-broker-<128 random bits>`, created by Node with the default
  pipe security (full control for the creator, SYSTEM and Administrators, read for everyone else)
  and as the first instance of its name.

**Framing** (`broker/framing.ts`, `server.ts`): one connection carries one request line and one
response line of UTF-8 JSON. A request above 2 MiB is refused unread, a response is at most 1 MiB,
the request frame must arrive within 5 s of the connection, and at most 16 connections are served
at once (one more is answered `AGENT_BROKER_UNAVAILABLE`, `busy`). The server logs nothing of a
request.

**Dispatch order** (`broker/dispatch.ts`): the frame parses; no field at any depth names what only
the broker decides (`actor*`, `claim*`, `owner*`, `ignoreClaim*`, `ownedExecution*`, `authorit*`,
`operationId`, `invocationId`, `sessionId`, `turnId`, `attempt`, `workspace*`, `scope`, `trust`,
`principal`; the top-level `capability` excepted); the envelope is protocol 1; the capability is an
active one; the operation is in scope; the request matches its schema; the Specification still
lives in the claimed workspace; the Turn is still active right before the Engine runs; a
`workflow.finish` names exactly the bound step and attempt (`stepAttempt`). Only then the Engine use
case runs with operation id `uuidv8(sha256(invocationId, requestId))`, so a client retry is an exact
replay and the same request id under another invocation is another operation.

**Operations** (`AGENT_BROKER_OPERATIONS`): `scope.describe` (always), `documents.create`,
`documents.save`, `documents.classify`, `documents.accept-initial`, `documents.authoring`, `tasks.create`,
`tasks.edit`, `tasks.remove`, `workflow.finish`, the agent note operations and the read
`workflow.previous`. `documents.accept-initial` (`specs documents accept-initial`,
issue 361) accepts a document's initial content as it is: the registry entry drops its recorded
baseline, the file is unchanged, and a document past its initial content is left as it is. It is
admitted like `documents.save` (same subject and draft rules, an optional `taskId`). A
`workflow.finish` answers `recorded`, `replaced` or `replayed`, with the changed files the proposal
carries (`changes`: `declared` or `detected`, `gitEnabled`) and informational `notices`
(`whitespace-only`); it is applied only by the finalize, and another finish of the Turn replaces it
until then. The CLI prints the list and the notices.

**Artifacts handed over with a finish** ([ADR 0043](../decisions/0043-session-artifacts.md)). An entry of the
finish's `artifacts` in the form `<artifact-id>@<version>=<path>[:<type>]` makes that version a document
of the finish's own Specification or Task; any other entry is a reference the result keeps as text.
An entry that names an artifact id with `=` behind it and does not have that form is refused
(`WORKFLOW_INPUT_INVALID`), so a mistake never passes for a hand-over that happened. The path is relative to the subject's folder. A new document needs the type; an existing one keeps
its type and gets the new content.

- **Read** (`broker/handed-over.ts`). The Session comes from the capability, so an agent hands over only
  what it may read: the artifacts of its Session and of its Specification. The Runtime checks the
  file extension against the kind of the artifact and builds the file: HTML with its style file inside,
  a Mermaid diagram as Markdown, a Markdown document and an image as they are.
- **Write** (`proposeAgentFinishWithDocuments`). The Engine plans the documents, judges the whole finish
  as if they were written, so a gate may be met by one of them, writes them as one document
  operation, and records the proposal. A finish refused while it is planned or judged writes nothing, and the
  refusal says so; a refused write says it when that is certain.
- **Again.** Every finish compares its documents with what is on disk and writes the difference, as a new
  operation: a repeat after a lost answer changes nothing (`unchanged`), and version 1 handed over after
  version 2 comes back, also when its document was changed or deleted in between. A document write of the
  same Turn that stopped half way is completed first.
- **After it.** The documents are uncommitted files of the attempt, as any document the agent saves: the
  attempt commit takes them, and they stay when the owner sends the step back or the proposal is
  replaced. A document left uncommitted by a step that was sent back during its running Turn belongs to that
  attempt, and so does the changed registry file. Another attempt's hand-over into that Specification or
  Task, to any path, is therefore refused until the owner commits them. The step's result names the path
  in the repository instead of the artifact, and the answer lists the documents (`documents`: path, type,
  `outcome`, title and version of the artifact).
- **Tasks.** A Task drafted before the finish may already name the file: as a process artifact
  (`tasks create --context artifact:path:<path in the repository>`) it is awaited until the finish writes it.
- The Engine knows no artifacts. It gets content and an `origin`, which it stores without reading its `ref`.

**`workflow.previous`** (ADR 0036, `broker/previous.ts`) is the one brokered read: the command
placement `brokered-read`, because only the Runtime holds the Session store. It reads the
conversation of an interrupted attempt the Turn's attempt continues:

- **Scope.** Admitted only for an attempt whose step's archetype has `sessionPolicy: any` (or no
  archetype), a fact the Engine puts in the binding (`readsPredecessor`); an independent archetype
  (`own`, `fresh`) and an ad-hoc Turn are refused. The Engine (`agentPreviousChain`) derives the
  chain at request time from the run records of the Turn's own attempt (the chain its continuation
  brief names, at most three) and each predecessor's journal; `agentAttemptId` only selects in it
  (default: the immediate predecessor), any other id is refused (`not-in-chain`), and an attempt
  that continues nothing is refused (`no-predecessor`).
- **Content.** Only entries of the Turns the predecessor's journal bound, newest first, through the
  Session store's `snapshot` and `history` reads (cursors bound to the Session and to this Turn).
  SpecFlow's brief is one line; tool work is its operation counts and failures only; no text of a
  tool's input or output, no content reference and no Work id is copied. The stored facts are
  already redacted.
- **Bounds.** At most 40 entries and 32 KiB per page (texts are cut to fit, marked `cut`), and 10
  pages per predecessor per Turn (`page-limit`, then the Session view). One read looks through at
  most 4 store pages for the attempt's own entries and returns the cursor to go on.

**Refusals.** An Engine refusal of an admitted operation keeps its own code and details
(`SPEC_BUSY`, `DOCUMENT_REVISION_CONFLICT`, `WORKFLOW_*`). The broker's own:

| Code                       | Meaning                                                                                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENT_REQUEST_INVALID`    | Not a request of this protocol: frame, UTF-8, JSON, shape or size. A request of a known operation is checked against that operation's own schema, and the message names the failing field, the allowed fields or the allowed values, never a value of the request.           |
| `AGENT_REQUEST_REFUSED`    | The request names a field only the broker decides (`details.field`).                                                                                                                                                                                                         |
| `AGENT_CAPABILITY_INVALID` | No capability, not this Runtime's, or its Turn is not running (`details.reason`: `unknown`, `not-dispatched`, `ended`).                                                                                                                                                      |
| `AGENT_SCOPE_REFUSED`      | Outside the Turn's scope (`details.reason`: `operation-not-in-scope`, `other-specification`, `task-not-in-scope`, `task-scope-read-only`, `workspace-changed`, `other-attempt`; for `workflow.previous` also `independent`, `no-predecessor`, `not-in-chain`, `page-limit`). |
| `AGENT_BROKER_UNAVAILABLE` | The broker could not run the operation (internal failure, or `busy`).                                                                                                                                                                                                        |

Every message says what the agent can do and never carries the capability or an absolute path.

## Scope

Derived by the Engine (`workflow/agent/scope/`), enforced by the broker:

| Turn                                         | Writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ad-hoc` (an associated Session, no attempt) | `documents.create`, `documents.save`, `documents.classify`, `documents.accept-initial`, `documents.authoring` of the home Specification; `tasks.create` (a draft, with its whole scope); `notes.add`, `notes.resolve`, `notes.reject`, `notes.reopen`, `notes.retarget`, `notes.escalate`                                                                                                                                                                                                                                                                 |
| `attempt`                                    | documents of the subject (a Task subject: its Task's documents only); `tasks.create`, `tasks.edit`, `tasks.remove` and the documents of the step's Task drafts only when the step declares `produces: tasks`; `tasks.propose-change` (a Task subject whose `task.md` is read-only); `workflow.finish` of the bound attempt; `notes.add`, `notes.resolve`, `notes.reject`, `notes.reopen`, `notes.retarget`, `notes.escalate` (a Task subject: notes about its Task); the read `workflow.previous` only when the step's archetype has `sessionPolicy: any` |

**Task scope** ([ADR 0026](../decisions/0026-agent-step-execution.md#scope-of-an-attempt), issue
360). A Task subject's attempt may change its Task's main document `task.md` (the Task's scope, the
whole document, never a heading) only when its step declares `taskScope: edit`
([workflow definitions](../workflow/workflow-definitions-and-gates.md)); otherwise `task.md` is
read-only for the attempt. It is one more fact the Engine reads from the pinned step definition into
the binding (`taskScopeEditable`, like `producesTasks`), never inferred from an archetype or profile
name. The scope carries it as `taskScope: read-only | editable` (Task subject only), and
`scope.describe` answers it. Every other write of the attempt is unchanged: other and new Task
documents, notes and the finish.

- **Engine (authoritative).** Admission of a Task document change (`specs/documents/write/task-scope.ts`)
  judges a plan that writes or removes a Task's required document (`isRequiredDocument`, the
  resolved document, not the request's id; a batch save that names it is judged whole) under an
  owned execution. It asks the workflow through the port `SpecFlowEngine.agentTaskScopeWrite`
  (`workflow/agent/scope/execution.ts`: the execution's durable intent, the attempt journal, the
  pinned step), and refuses with `DOCUMENT_PROTECTED` and `details.cause`:
  - `task-scope-read-only`: a Task attempt's own Task, its step does not declare `taskScope: edit`;
  - `task-scope-not-own`: a Task attempt and any other Task, whatever its step declares; or a
    Specification attempt and a Task that is not a draft its producing step owns in its active
    attempt (`assertAgentDraftTask`, the rule the broker applies to a draft's documents);
  - `task-scope-unresolved`: the execution, the attempt journal or the pinned step cannot be
    resolved, or the Engine has no `agentTaskScopeWrite` port (no workflow composed), so the rule
    cannot be checked. That state should never exist, so the write is refused, never admitted.

  The owner's writes (no owned execution) are never judged by it. An ad-hoc Turn's write (no
  attempt) is admitted when the port answers that no attempt owns the execution; without the port it
  is refused like any agent write (`task-scope-unresolved`). A `produces: tasks` step's write of its
  own drafts' `task.md` is admitted. Accepting the initial content of `task.md` (`accept-initial`) is
  judged the same way: its plan names the document even though only the registry changes, so a
  planner accepts its own drafts' `task.md` and a Task attempt without `taskScope: edit` cannot
  accept its read-only one.

- **Broker (early).** `admitAgentOperation` refuses `documents.save`, `documents.classify` or
  `documents.accept-initial` naming
  the document `task` of the scope's Task with `AGENT_SCOPE_REFUSED`, reason `task-scope-read-only`,
  before the Engine runs. Both messages say that `task.md` is the Task's scope and read-only in this
  step, and point to `routing` of the brief for where the text goes instead.

Every other path by which a Task's own agent could change `task.md` was already closed: a create at
the path `task.md` (path conflict) or of a second `task` document, folders, classify (refused for a
Task container), authoring and `tasks.*` (not in a Task scope), rename, delete and move (not broker
operations; the required document cannot be renamed or deleted), notes and the finish payload (no
document content). A direct edit of `task.md` or `task.yaml` in the checkout is refused at the finish
(`WORKFLOW_ENGINE_FILE_EDITED`, `WORKFLOW_UNREGISTERED_DOCUMENTS`) and blocks later agent starts, so
the attempt commit, Retry commit, Confirm, Reject and Take over never carry it; the owner alone can
commit it, where it shows as changed outside SpecFlow. **Limitation:** with Git disabled the Engine
attributes no file changes by design, so a direct edit of `task.md` is not detected; the brief's rule
and the write refusal still apply. An owner HTTP route called from an agent process is the owner's
authentication mode's responsibility and out of this scope.

`notes.add` records an agent note ([ADR 0031](../decisions/0031-agent-notes.md)): a capability of
its own, independent of code modification, in every attempt scope and in the ad-hoc scope (a Session
without a Specification has no capability at all). The broker passes its operation id as the note
id; the Engine fills the note's source and actor from the binding: an attempt's step, attempt,
Session and Task (from the run's active attempt), or an ad-hoc Turn's Session alone
(`{kind: session, sessionId}`). An attempt's note goes with its attempt commit; an ad-hoc note is
committed by the commit policy like the Session's document writes, and the `notes.add` result
carries its commit state (`commit`).

`notes.resolve`, `notes.reject`, `notes.reopen` and `notes.retarget` change a note's lifecycle
([ADR 0032](../decisions/0032-agent-note-lifecycle.md)): each writes one append-only event file
under the broker operation id, judged on the note's effective status (a note whose Task resolution
lost its Task is open again and can be resolved directly). An attempt of a Task subject changes only
the notes about its Task (`WORKFLOW_NOTE_OUT_OF_SCOPE`); a Specification-subject attempt and an
ad-hoc Turn change any note of the Specification but a decision request handed to a Task. A Task resolution's `taskId` is not the Turn's
subject, so the broker does not judge it as one. Events are committed like notes: an attempt's with
its attempt commit, an ad-hoc Turn's by the commit policy (its result carries `commit`).

Giving a note to Tasks (`plan`) and postponing it (`postpone`) are the owner's only: the broker has no
operation for them, and the Engine refuses them for an agent (`WORKFLOW_OWNER_DECISION_REQUIRED`). An
agent of a Task the owner gave a note to resolves its Task's part; it cannot reject the note or
move it to another Task while other Tasks have a part left. An agent never moves or reopens a note the owner postponed. It can
resolve one into a Task or escalate it only once the note came back, because no Task but drafts has
work left.

**Accounting for notes at the end of a Task.** An agent's result whose transition completes its Task is
refused `WORKFLOW_NOTES_UNACCOUNTED` while an open note given to the Task before the attempt started
has no statement from it. The two statements are `notes.resolve`, and `notes.retarget` to the
Specification with a reason (`notes.reopen` for a note resolved into the Task and for a decision
request), which sends the note back to the owner as `task-declined`. Each needs its text: how it was done (for a
delegated decision request what was decided, and why), or why it was not. An agent cannot answer by resolving
the note into its own Task again. A later attempt of the Task, its review for example, takes a statement
back with `notes.reopen`: the note is that Task's work again, other Tasks' parts stay handled, and the
check asks about it again (a decision request goes back to the owner). What the owner resolved or rejected
stays the owner's. The refusal names up to 20 notes
with both commands and how to list the rest. The check (`notes/accounting.ts`) runs only when the agent
submits: a replay of the same finish, a confirmation and a finalization of an accepted result are never
refused for it. A result of an earlier step, and a note given to the Task after the attempt started, get
a notice (`notes-unaccounted`) in the finish answer instead. A note file that cannot be read
stops no result of a Task; the answer names it, because its note was not checked. The brief's `notes`
names such files too and leaves the repair to the owner. An escalating result asks nothing. The brief says all this at its start
("Agent notes this Task has to answer for"), with the number of notes and the command that lists every one,
also when it shortens the list. "Given before the attempt started" compares the recorded times, so a wrong
clock can leave a note out of the check; it can never close one.

**Open notes at the end of the Specification.** An agent's result that would complete the Specification is
refused `WORKFLOW_NOTES_OPEN` while open notes nobody accounted for hold it
([the completion guard](../workflow/workflow-tasks.md#open-notes-and-the-completion-guard)). When the
workflow allows open notes, the result is accepted and the finish answer has the notice
`notes-left-open` with their number.

**Decision requests** ([ADR 0034](../decisions/0034-decision-requests-are-escalated-agent-notes.md)).
`notes.add` with `decision` (`{recommendation, recommendedReturn?}`) records a decision request: the note and its
`escalate` event in one change, about the whole Specification (a `targetTaskId` with it is
`WORKFLOW_INPUT_INVALID`). An agent gives a `recommendation`: what it would decide and why, or `none`. `notes.escalate`
(`{noteId, reason, recommendation, recommendedReturn?}`) turns an open
note into one, in the scope of `notes.add` (a Task subject's attempt: a note about its Task). A
recommended return must be one of the run's `decisions.returns`. There is no `notes.decide` for an
agent: the broker refuses it, and an agent's resolve, reject or reopen of a request that waits for
the owner is `WORKFLOW_OWNER_DECISION_REQUIRED`. After the owner decided, a Specification-subject
attempt or an ad-hoc Turn resolves it naming the decision (`decision`: the `decide` event id; a
replaced or conflicting one is refused), or gives it back to the owner with `notes.escalate` and the
reason, and the decision is then no longer in force. A Task subject's attempt can do neither, except for
a request resolved into its Task: only the agents of that Task answer it, or give it back with
`notes.reopen`. A decision request grants no other right.

A Task drafted in an attempt is recorded with origin `produced` by that step and attempt; an agent
edits, removes and rewrites the documents of only the drafts its step produced, in any attempt of
the step (a later attempt reworks them after a review). The broker asks the Engine
(`assertAgentDraftTask`) before it writes a draft's documents; an approved or started Task is refused
`WORKFLOW_EXECUTOR_NOT_ALLOWED` with the remedy: propose a `cancelled` task decision in the finish,
which the owner confirms. An agent write that would build on another author's
uncommitted change of the same path is refused (`foreign-uncommitted`, "commit it first"); two Turns
of one attempt, or two ad-hoc Turns of one Session, are the same author. Conversely, while a finished
attempt's own commit waits, any other write to a path that commit takes (the owner's included) is
refused (`DOCUMENT_COMMITS_PENDING`, `cause: attempt-commit`; see
[document commit policy](document-commit-policy.md#agent-writes)).

**CLI routing** (`packages/specflow/src/agent-broker/routing.ts`). When `NEVO_AGENT_CAPABILITY` is
set, every command is placed before its action runs:

- `READS` (from `AGENT_READ_COMMANDS`): stay local and never open the Engine for writing
  (`specs list`, `specs documents list|read|validate|status`, `tasks list|inspect`,
  `workflow actions|context|findings list`, `project inspect`, `definitions list|show|validate`, `commit status`,
  `docs list|get|find|context|search`; `docs search` starts no index catch-up);
- `READ_ONLY_FORMS`: a command that is a local read only in its read-only form, with the options it
  may be given: `docs check` with none. Any other option given refuses it with `AGENT_SCOPE_REFUSED`,
  naming the option and the read-only form, unless `ATTEMPT_OPTIONS` lists it;
- `ATTEMPT_OPTIONS`: options of such a command that write ordinary checkout files (`docs check
--write` regenerates the documentation index). They run only in an agent attempt whose scope has
  `workflow.finish`, because that finish attributes and commits the files; the CLI asks the broker
  (`scope.describe`), never a step or a role name. An ad-hoc Turn, or a broker that does not answer,
  is refused;
- `BROKERED` (from `AGENT_BROKERED_COMMANDS`): `specs documents add|save|classify|accept-initial|authoring`,
  `tasks create|edit|remove`, `workflow finish` (optionally `--changed <path>` or `--no-changes`;
  without either SpecFlow takes the changed files it detects), sent to the broker;
- `BROKERED_READS` (from `AGENT_BROKERED_READ_COMMANDS`): `workflow previous`, a read only the
  Runtime can serve, sent to the broker like a write (outside an agent Turn the command refuses
  itself with `AGENT_TURN_REQUIRED`: the Session view shows that conversation);
- everything else is refused with `AGENT_SCOPE_REFUSED` before an Engine opens, including the owner
  commands `workflow confirm|reject|retry-commit|take-over|interrupt|return|start`, `tasks status`,
  `specs close|abandon` and `commit`. The refusal of `tasks status` says that the owner decides the
  status of a Task and, in an attempt of a Specification step, how its finish proposes one
  (`--task-decisions-file`). A table test requires every registered command to be in
  exactly one of `READS`, `BROKERED`, `BROKERED_READS`, `READ_ONLY_FORMS` and `REFUSED`, so a new command is closed to
  agents until it is placed.

The brief (`brief/render.ts`, `operations.ts`) lists the writes the scope admits and the reads,
with their exact forms, from the same table (`AGENT_COMMANDS`), so it never names a refused command.
The brokered read `workflow previous` is not listed there: the `continuation` section names it,
only when the scope admits it.
Its "Finishing this step" section lists every result of the bound step (`--result` value, label,
transition, target, feedback) and, for a step with `document` exit gates, the documents its finish
requires (`StepContext.finish.documentGates`) and how to hand one over; the `workflow finish` form shows `--result (pass | fail)`, or no
`--result` for a single-exit step. Its rules name the command size limit (7000 bytes; a longer Bash
command is denied with its size, the limit and `--content-file` as the remedy), that `--path` is
relative to the Specification folder, and that SpecFlow's own records (the Specification's
`specification.yaml`, `.execution/**`, `tasks/index.yaml` and `tasks/<id>/task.yaml`) change during
the attempt and are committed by SpecFlow, so the agent never edits, reverts or declares them.
For a step that produces Tasks, after the `--tasks-file` example it says that a draft's `summary` is
one line and its scope is its `task.md`, written with `tasks create --content-file` or
`specs documents save ... --task`, or accepted as generated with `specs documents accept-initial
... --task`; when the step declares `drafts` exit gates (`StepContext.finish.tasks.draftGates`) it
lists their conditions, says that a refused finish applies nothing and names the Tasks to fix, and,
for a `content: non-baseline` gate, that a Task only the `--tasks-file` creates is not written.

**Sections.** The brief is an ordered list of sections with stable ids (`BRIEF_SECTION_IDS`:
`header`, `purpose`, `step-instructions`, `archetype`, `role`, `task`, `dependencies`, `handoff`,
`previous-attempt`, `findings`, `unconfirmed-findings`, `findings-handling`, `continuation`, `task-context`,
`documents`, `document-registration`, `task-types`, `tasks`, `notes`, `notes-handling`,
`decision-requests`,
`repository-instructions`,
`repository-knowledge`, `operations-allowed`, `operations-syntax`, `routing`, `finishing`,
`draft-tasks`, `rules`; the request appends `owner-answers` and `owner-messages`). Only `header` and
`finishing` are attempt-specific (the attempt number and the attempt's `--step` and `--attempt`;
`finishing` gives the attempt's exact `workflow finish` command line, so the agent copies it as it
is), and both are sent every Turn; every other section is a pure function of its own data, so
another attempt of the same step renders it identically, and the syntax shows `--attempt <number>`. `operations-allowed` names the allowed writes and reads;
`operations-syntax` gives their full forms. A section is rendered only when it applies: the document
type catalogue, the template ids and what the Specification archetype requires
(`document-registration`) only for a Specification subject whose scope may register or classify a
document; a Task subject with that scope gets one line pointing to `workflow context` for the types;
neither when the scope may not register or classify. The scope itself never changes with this.

**Task scope (#359).** For a Task subject, `task` names `task.md` as the Task's scope and the
source of truth for what to do and when it is done, to read first: its path, revision and content
state (`initial content only` while it holds the text SpecFlow generated from the title and summary,
else `authored` after writing or accepting it), taken from the Task document at the path of the first `task-context` entry, where
the Engine always puts the whole `task.md`
([effective context](../workflow/workflow-tasks.md#effective-context)). The summary stays inline as
the Task's one-line label, with a line saying it is not the scope and that `task.md` applies where they
differ. `task.md` is a reference, never inlined. The section also says whether the step may change
`task.md` (the scope's `taskScope`): read-only (do not save or edit it; that the scope must change is
for the owner to decide, see `routing`) or editable (save it with the revision
read).

**Where each message belongs.** `routing` is one table ("You have", "Do this", "Then") generated from
the step's own results, gates and subject; it names no step or result the workflow does not declare.
A finding about the work the step judges is an entry of `--findings-file`; the feedback holds the summary
and does not repeat it. When a finding is blocking, the row says to finish with the failing result. The
failing results are those that require feedback, in a step that also has a result that does not; an
escalating result is never one of them. Where every one of several results requires feedback, the row
says "the result that sends the work back" without naming one. A mistake or a contradiction in how the
work is described that the approved design already settles, and a small choice that is easy to change later, are not
questions: the agent follows the approved design or takes the option it would recommend, names it as an assumption,
and leaves an ordinary note for another Task that must know. A step that can send work back accepts such work
of another step and corrects nothing there itself; in its own work it settles the point the same way, because
the results do not tell a reviewer from an author step. The design settles only how something is done; work to add or leave out stays the owner's. A change of the approved scope, requirements, design or public API,
or another choice only the owner makes, is asked in the Session, in every Specification step and in a
Task automation does not run, and the agent waits for the answer. When an answer may need the solution
designed again, the question has one more option, escalate: when the owner picks it, the agent leaves a
decision request, completes what is clear and takes the escalating result when the step has one. A Task
that automation runs leaves a decision request without asking, so that one question does not stop the
others; it finishes normally only when its result does not depend on the answer, and otherwise with the
escalating result, or it asks in the Session where there is none. There the row adds
`--recommend-return` only when the Tasks that start next would have to be redone, because automation then
holds everything: without it, automation holds only this
Task and those that depend on it
([ADR 0042](../decisions/0042-automation-of-a-specification.md)). `workflow brief` reads the
automation record itself (`readAutomation`), so it shows the same table as the Turn. The feedback row asks for every
assumption the agent made. Where the owner confirms a result (`ownerConfirms`, from
[owner confirmation](../workflow/workflow-agent-attempts.md#owner-confirmation)), a row says that this is the
owner's approval of the work: the feedback says what they approve, and no question or decision request asks for the same
approval. The note row says to continue,
and that a `notes` gate counts the note where the step declares one. The owner's note handling text
(`notes-handling`) stands beside the table unchanged.

Under the table, except in a Task that automation runs, one paragraph says how the agent waits for an
answer: it ends its Turn without finishing the step, says so in its last message and puts its questions at
the very end of it. The owner sees that end above the Composer, and the answer is the next message of the
same attempt. A change proposed with `tasks propose-change` needs no question. Once the Turn ended with a
message of the owner undelivered, the attempt view says so (`ownerMessageWaits`): Continue passes it on, and
no surface asks for an answer.

**Findings.** Two sections (`brief/findings.ts`, ADR 0040). `findings` lists the open
[findings](../workflow/workflow-findings.md), blocking first, each with its last answer (its author, attempt and
time), the owner's last answer when an agent answered after it, and its latest remarks, and counts the closed ones. Its first line names the attempt that last changed an open one, so
that a change of a finding that is not shown sends the list again. A text over its budget is cut and says so, and findings that do not
fit are counted; `workflow findings list` prints everything. The list is left out of a Turn whose
conversation holds it unchanged ([incremental brief](#incremental-brief)). `findings-handling` says what
the attempt does about findings and how it writes its entries. It is sent every Turn of an attempt
whose step judges work, whose run has open findings, whose previous result the owner rejected with
findings in it, or that has unconfirmed findings of earlier attempts, and names at most 20 findings by id. The guidance depends on the step's results and on
who raised the findings, never on a name. The results cannot tell a step that reviews from an author
step that may send work back, so the text states the condition where the two differ:

- **Another step raised them:** a step whose results do not judge fixes each one or disputes it with a
  reason. A step that may send work back fixes them and answers `addressed` if it changes that work;
  otherwise it leaves them or disputes one with a reason. Neither can close them.
- **The owner answered last:** those findings are listed apart. What the owner reported fixed is not fixed
  again; the agent disputes it with a reason only when the fix does not hold. What the owner disputed is
  left to the step that raised it or to the owner. A later remark of the raising step ends this.
- **The owner rejected the step's previous result:** its entries are in `previous-attempt`, fenced, at
  most 4 000 characters, as not in effect. The step passes again what still holds.
- **An earlier attempt ended without a result after its finish was refused:** its entries are in
  `unconfirmed-findings`, fenced, at most 4 000 characters, each with its attempt and why the finish never
  took effect. The step checks each one and passes what it confirms itself. An independent archetype gets
  them too.
- **No finding of this step yet:** if the step judges work another step did, review all of it, report all
  findings in one finish and say what was not covered.
- **The step raised findings before:** by default concentrate on the open ones and on what the corrections
  could have broken. Report every real problem as a new finding, inside or outside the corrected area and
  of either severity. Review everything again when that is justified, for example for security, public
  contracts or architecture, and say so and why in the feedback.
- **Every judging attempt:** that no finding is open does not mean the work passes. The step gives its own
  verdict on the whole result and may send the work back with no earlier finding open.

**Tasks on hold and Task decisions.** `tasks` lists the Specification's Tasks and, apart from them,
those on hold (at most 10) with who held them, when and the reason (fenced, 500 characters). Where
the step's finish may propose Task decisions (`StepContext.finish.taskDecisions`, set for every
Specification work step and never for a Task step), it adds the exact entries to propose, the
`workflow finish` form shows `--task-decisions-file`, and `routing` has a row for it. The owner
confirms the decisions an agent proposes.

**Suspension.** For a result that escalates, `finishing` has one line: the `--work` choices for
changed files, who applies them, and the pointer to `workflow finish --help`, which explains each.

**Agent notes.** `notes` shows the agent notes of the step context (`StepContext.notes`, ADR 0032
"Delivery to agents"), the same at the start of an attempt, a Continue, a retry and in
`workflow brief`: the open notes about the subject (a Task step: about its Task; a Specification
step: about the whole Specification), with why one is open again (reopened with its reason, its
resolution's Task removed or cancelled, or a conflict), and the notes, whatever their target, that
an earlier agent attempt of this run resolved or rejected, each with its original observation. `notes-handling` holds the owner's instructions verbatim and the forms of
`notes list`, `notes read` and the note changes the scope admits; it is rendered only when the scope
may resolve and reject notes and `notes` is present. `finishing` adds one line counting the open
notes in scope; it is a reminder, not a gate. Ad-hoc Turns get no brief: `nevo-specflow notes
--help` carries the same instructions and forms.

**Decision requests (#328 S2).** In `notes`, a decision request carries a marker: while it waits for
the owner, `[decision request · waits for the owner · recommended return: …] Leave it open; do not
work around it.` (and when two decisions conflict, that neither applies); once decided,
`[decision request · owner decided <date>: in place | returned to <step> · decision <id>]` with the
owner's instruction, fenced like the note, and the command that gives it back to the owner when the
scope has it. `decision-requests` holds
`AGENT_DECISION_REQUEST_CARRY_OUT_INSTRUCTIONS` verbatim (never to settle one that waits for the
owner, carry out a decision then resolve with `--decision`, no extra rights) for every attempt whose
scope has `notes.add`; when to raise one is in `routing`. `notes --help` prints both parts
(`AGENT_DECISION_REQUEST_INSTRUCTIONS`). `finishing` adds one line counting the open decision
requests and whether they block this step's completing transition. The incremental brief resends
`notes` after a `decide`, so the agent that carries a decision out finds its instruction in its next
Turn.

**Nothing cut silently.** The handoff is rendered as fields (from step, result, transition,
artifacts, feedback), never raw JSON. Its feedback is never cut (its budget is the stored feedback
limit, 16 384 characters); artifacts past their own budget are counted with the read that shows the
whole handoff (`workflow context <spec> [--task <id>]`, whose text output prints it complete).
A text at most 200 characters over its budget is shown whole (`BRIEF_CUT_SLACK`): the cut and its
pointer would cost as much. Other free text is cut at 4000 characters with its sha256 and `workflow context ... --json` (which
holds it), and a list
(documents, Task context, types, Tasks) is cut between entries, saying how many are left out and
which read lists them (`specs documents list` for a Specification; `workflow context` for a Task,
whose documents are the Specification's and the Task's; `tasks list`). A single-line value is bounded
at 200 characters: a title plainly (`...`), an instruction entry, a reference or a path with
`[cut at 200 of N characters, sha256 <12 hex>; full text: workflow context ...]`, so the read is
named and a change past the cut still changes the line.

**Prior work.** The step context carries the work done before the attempt, derived from the run
records alone (`operations/prior-work.ts`, no stored data of its own); the brief renders it:

- `dependencies` (a Task subject): each direct dependency (`dependsOn`, declared order) with its
  status and, for every step its run reached, that step's last finished attempt: actor (provider
  and model for an agent), result, transition, artifacts, feedback (the executor's own account of
  what it delivered) and, for an agent attempt, its commit. The rule names no step. The brief shows
  10 dependencies, 1 500 characters of each feedback, 10 artifacts and 30 files of each commit, each
  cut with its exact count and its read; the content depends only on the dependencies' runs, so it
  renders the same in every attempt of every step of the Task.
- `previous-attempt` (attempt 2 or later): the step's own last finished attempt in this run, with
  its feedback and commit, so a retry in a fresh Session knows its earlier work (left out when the
  handoff is that very attempt).
- `continuation` (an attempt after attempts of its step the owner interrupted, ADR 0036): the facts
  from records (who, when, why its last Turn ended as its Session recorded it (`turn.end`'s cause,
  with the limit's reset time when the provider reported one; unknown when nothing is recorded),
  its work-in-progress commit with up to 30 files, or that it left no work; that no build or test
  result is recorded; the notes it resolved; older interrupted attempts one line each and their
  count), then the previous agent's claims fenced as untrusted (its refused proposal and feedback;
  left out for an archetype whose `sessionPolicy` is `own` or `fresh`, which is told to judge the
  work itself), the owner messages it never read as context only (at most 5), the uncertainties
  and how to read more (`git show`, `workflow context`, and `workflow previous` when the scope
  grants it, so never for an independent archetype). Each part has a budget, so the section stays within about 6 KiB.
- A finished prior attempt after interrupted attempts of its step (`interruptedBefore`) adds, in
  `handoff` and `previous-attempt`, that the step's work spans their work-in-progress commits too.
- In `handoff`: who handed over (`handoffAttempt`) and, for an agent attempt, its commit, so a
  reviewer knows which code state the implementer's feedback describes (the sha only; nothing is
  verified, #254); then the earlier handoffs a pass-through record did not supersede
  (`handoffTrail`, see [handoffs across a person's step, a return or a rejection](../workflow/workflow-runs-and-handoffs.md#handoffs-across-a-persons-step-a-return-or-a-rejection)),
  each labelled with why it was passed on and with the handoff's feedback budget; the brief shows
  3 of them and counts the rest with `workflow context`.

The commit of an agent attempt is only in its local attempt journal (`AgentCommitSummary`): the
agent context read fills it (`withAttemptCommits`, `AgentContextSource.attemptCommits`) with the
sha and the committed files without SpecFlow's own records. It is one batch per read (the
Specification is resolved once, a settled journal costs one file read) and, for a brief (the agent
start and a Turn briefed again), only for what the brief shows (`PRIOR_WORK_BRIEF_LIMITS`: 10
dependencies, 3 earlier handoffs); `workflow context` reads all of them. A person's attempt has no attempt commit;
an attempt whose journal this Project Home lacks (another clone) is `unknown`, and the brief names
`git log --grep "Nevo-Attempt: <id>"` (and, for a dependency with such an attempt,
`git log --grep "Nevo-Task: <id>"`).
`workflow context` prints all of it complete (text) and holds it in `--json`; that is the read the
brief names where it cuts.

### Incremental brief

A Turn's request carries only what the native conversation it resumes does not hold yet
(`brief/incremental.ts`, ADR 0026 D13, owner decisions D1-D3 of 2026-12-09). Dispatch reads the
Session's brief delivery registry (`briefDeliveries`: the last delivered sha256 of each section of
`sha256(id + text)`, see [session storage](../ai/session-storage-and-lifecycle.md#durable-model-and-indexed-access)) and compares section by section:

| Section state                                                                                                                       | In the request                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| always sent: `header`, `purpose`, `step-instructions`, `handoff`, `findings-handling`, `operations-allowed`, `routing`, `finishing` | sent every Turn, whatever was delivered                          |
| `previous-attempt`, when this conversation wrote that attempt                                                                       | left out, named in the `delivery` notice as the agent's own work |
| new (not in the registry)                                                                                                           | sent                                                             |
| unchanged                                                                                                                           | left out, named by its title in the `delivery` notice            |
| changed (A, then B, then A again is a change)                                                                                       | sent whole, marked updated under its heading                     |
| delivered earlier, not in this Turn's brief                                                                                         | withdrawn by name in the `delivery` notice ("No longer applies") |
| uncertain (sent by a Turn the model never answered), in this Turn's brief                                                           | sent whole, marked updated under its heading                     |
| uncertain, not in this Turn's brief                                                                                                 | withdrawn again by name in the `delivery` notice                 |

A change of `task.md` (a new revision) changes `task` (its revision), `task-context` (the file's
digest, and with it the context digest) and `documents`, so the next Turn sends the three again
marked updated. The registry belongs to the Session's native conversation, not to an attempt or a
step, so this holds the same for the next Turn of the attempt, a retry and any later attempt that
continues the Session, whichever step it is of (ADR 0030).

The `delivery` notice follows the header: which sections are left out (each still applies) and the
read that prints them, `nevo-specflow workflow brief <spec> [--task <id>]`; it is absent from a full
brief. With nothing delivered (a fresh Session, a new native conversation, a compaction) every
section is new and the request is the full brief, unchanged. The owner's answers and messages are
appended every time, as before. `previous-attempt` is left out
for the conversation that wrote that attempt: the last brief the conversation answered
(`BriefDeliveries.lastTurnId`) belongs to one of the attempt's Turns (`previousAttemptTurnIds`). It
is sent when that is not certain, and when the attempt's work was set aside or discarded after it,
which its agent does not know. SpecFlow never delivered it, so the registry holds its fingerprint
apart (`own-previous-attempt`): the attempt's next Turns leave the same text out as the agent's own
work too, and a different one is sent as new. A changed note sends the whole `notes` section again. The
withdrawal rule covers every recorded section: switching a reviewer Session to the task planner
announces its `step-instructions` withdrawn and sends the changed `role`, `archetype` and
`operations-syntax`; a narrower scope is always visible in `operations-allowed`, its syntax is sent
again marked updated and a `document-registration` it no longer admits is withdrawn.

The Turn's start carries `briefDelivery` (every section's digest, `null` for a withdrawn one, and
the registry `basis` it was composed against; another basis is refused `TURN_CONFLICT`). It is
recorded only at the model's first answer to the Turn, so a failed send, a Turn interrupted by a
Runtime restart before dispatch or a process stopped before the model answered never counts as
delivered: a re-send after it is full; one after a confirmed delivery is incremental. A Turn that
reached dispatch and ends before the model answered may still have put its request into the native
conversation, or not (a spawn or sign-in failure comes after the dispatch intent), so its settle
marks every section it sent differently from the registry (changed, new or withdrawn) uncertain:
the registry keeps the section with the value `uncertain`, which equals no digest. Rows it sent
unchanged stay. The next Turn sends an uncertain section whole, marked updated, when it applies and
withdraws it again when it does not; a confirmed delivery replaces the value as usual. This covers A,
then B unanswered, then A; A, then its withdrawal unanswered, then A; and a withdrawal whose dispatch
failed. A Turn that ended before dispatch leaves the registry as it was. The request
origin names the left-out sections (`omittedSections`); the stored request text is what was sent.

Compaction and native-conversation signals, per provider (verified in code and protocol tests):

| Provider    | New native conversation                                                     | Compaction signal                                                                                               |
| ----------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Claude      | reserved id, resumed only when confirmed (`persistence/worker.ts`, `start`) | `system/compact_boundary` frame (`providers/claude/protocol.ts`), reported as `context-compacted`               |
| Codex       | provider-assigned thread, resumed when confirmed                            | `item/completed` of a `contextCompaction` item (`providers/codex/protocol.ts`), reported as `context-compacted` |
| Antigravity | provider-assigned conversation, resumed when confirmed                      | none in its protocol: no detection is built; the agent recovers with `workflow brief`                           |

**Limitations.** A compaction a provider does not report (Antigravity, or one a provider performs
without its signal) leaves the registry in place: the next Turn is still incremental and the agent
relies on the `delivery` notice and `workflow brief`. A native conversation that is confirmed but no
longer exists on the provider's side cannot be told apart. `workflow brief` prints the brief of the
attempt's last Turn without the owner's messages and answers that Turn carried (they are in the
Session's conversation). When the Task context changed since that Turn was bound it prints the
current brief, first line "Task context changed since this Turn started; sections below reflect the
current files."; it is refused only without an active agent attempt. A compaction reported within a
Turn before the model's first answer forgets the registry and the pending delivery, but that Turn's
request may already lack the left-out sections: the agent relies on the `delivery` notice and
`workflow brief`; SpecFlow sends no nudge in the middle of a Turn. Owner messages are still marked delivered when the Turn is bound, not when
the provider takes them (unchanged by this work).

**What the owner sees.** The Turn's request entry carries `origin` (`specflow-step-brief`: subject,
optional Task, step, attempt, handoff as data, `continuation: true` when the Turn is a Continue
of the same attempt rather than its start, `ownerNote`, the owner's note sent with it, and
`omittedSections`, the sections an incremental brief left out); the entry's text is the brief as
sent (its content reference reads all of it). A fresh Session is titled "<step title> · attempt <n>" (and the Task
title), created in the provider's recommended mode for the active environment, unless the project
configured a provider default. The Session records its initial mode and its current selection
separately. A user may change the current selection in an existing Session, including one with an
open attempt; it applies to later Turns until changed again. A running Turn keeps its recorded mode.
A continued Session uses the current selection (the option's `workMode` is the mode's catalogue
title, shown by Run with agent and Continue). While the Turn waits on a pending question or permission of its Session,
`agentAttempt.turn.waitingForOwner` names it (`kind`, `interactionId`). A configured model the
provider does not list is reported as `modelRequired` with an empty model, as is a fresh Session
whose provider the archetype lists without a model (the Engine's option already says so). An
option with `providerRequired` (the archetype names no preferred provider) has no provider to judge:
the check reports it `available`, and a start without the owner's agent is refused
`WORKFLOW_INPUT_INVALID` before anything is recorded. After a step returned
(for example a review that requested changes), `handoff` on the projection names the step that
finished, its transition, label, result and feedback.

## Proposal, attribution and finalize

The proposal and its checks are in [workflow agent attempts](../workflow/workflow-agent-attempts.md#agent-attempts);
the claim forms in [workspace execution claims](workspace-execution-claims.md#the-checkout-is-the-claim).
In short:

- `proposeAgentFinish` runs under the `turn` form of the Turn's own claim, validates the input with
  an owner's finish rules (`planFinish`), refuses what only the owner decides outside an attempt,
  runs the attribution checks and records the proposal in the journal. Nothing in the store changes.
- `finalizeAgentAttempt` takes the control lock once and, under the `finalize` form, publishes the
  step state, records the journal and settles the claim, then runs the post actions after the lock.

**Finalize outcomes:** `finished`, `awaiting-confirmation` (both with the post actions' results),
`refused` (the proposal or the owner's return; the attempt stays active), `returned`, `turn-ended`.
Errors that are no verdict (corrupt state, busy, source unavailable, a document write of the Turn
still in flight) leave the claim held and the proposal pending for the next run of the same
finalize. At the end of a Turn it waits about a minute for a busy control lock; when that is not
enough, the Runtime makes that run itself
([native-stop evidence](../ai/session-storage-and-lifecycle.md#positive-evidence-and-operator-recovery)); after any
other error it is Check outcome or the next startup.

**Attempt commit** (`finalize/attempt-commit/`): see
[ADR 0026, D15](../decisions/0026-agent-step-execution.md#d15--one-attempt-commit-at-finish). Its post
action id is derived from `(attemptId, attempt-commit)`; a run repeated after a crash resumes the
same manual commit from its journal; an owner's retry is a new run id. During an unfinished Git operation it is not
run (`waits` of the runner, `finalize/attempt-commit/waiting.ts`): the Runtime runs it again every minute while one waits
(`agent-execution/waiting-commits.ts`), also one that Confirm or Retry commit left waiting, and at startup, which is
when one that the CLI left waiting runs
([ADR 0047](../decisions/0047-one-rule-for-an-unfinished-git-operation.md), point 9). With Git off it is
`skipped: git-disabled`; with nothing to commit `skipped: nothing-to-commit`.

**Commit of a Turn that carried out a decision** (`commitDecisionTurn`, the same `commitTurnsWork` as the
attempt commit): made after the claim settled and before the Turn's end is announced, so automation looks
at a committed checkout. Its operation id is derived from the Turn. When the Runtime stops between the
two, the recovery of the Turn makes the commit or finds it made. A refused one is logged and leaves the
files uncommitted. Only the Turn of the start is committed; a message the owner sends later in that
Session starts an ordinary ad-hoc Turn.

### Saved answers

The owner's Confirm or Reject given while an agent worked in the checkout is saved
([owner confirmation](../workflow/workflow-agent-attempts.md#owner-confirmation), ADR 0049) and applied by
the Runtime (`agent-execution/saved-answers.ts`), with automation on or off:

- after a Turn settled in the checkout: its finalize and attempt commit first, then the commits of the
  decisions on notes, then the saved answers, all before the Turn's end is announced;
- before an agent's attempt starts there, and once more when the admission of any Turn refuses
  `WORKFLOW_ANSWER_SAVED`; a Turn that is still refused ends with `TURN_CONFLICT` (`saved-answer`), and one
  refused for a record that cannot be read with `workflow-record-unreadable` and a notice that names it;
- at startup, after the recovery of the Sessions and of the waiting commits;
- after the Runtime made an attempt commit that waited for a Git operation;
- after a successful request over HTTP that may have ended what an answer waits for, and about once a
  minute while one waits or its commit was not made: the end of a Git operation in a terminal announces nothing.

An admission waits for the answers of its own checkout, within its own time limit and until the Turn is
stopped; applying them goes on without it. An answer that is not applied is logged with its code, and so are attempt records that cannot be read. It never stops the Runtime or another answer.

A run for every checkout takes them side by side, so at startup the longest wait of one checkout, about ten seconds, is
the longest of all. An applied answer whose commit Git refused or left files out of is logged once and looked at again. The
Git state of the checkout names it (`uncommittedDecisions`): at once for files left out, from the second refusal otherwise,
with automatic commits too.

## Owner actions during and after an attempt

All are owner routes (`spec.manage`) or the offline CLI's `local:<os-user>`; an agent Turn cannot
call them (the CLI refuses them inside a Turn, and the broker has no such operation).

| Action                      | Route / CLI                                                                  | Effect                                                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run with agent, Continue    | `POST .../workflow/agent-execution` (no CLI)                                 | A new attempt of `expected.step`, or a new Turn of the active agent attempt (`expected.attempt`) in its own Session.                                                                                          |
| Check                       | `GET .../workflow/agent-execution/check`                                     | The agent option with every reason a start would refuse with, baseline included.                                                                                                                              |
| Stop                        | `POST .../workflow/agent-execution/stop`                                     | Cancels the Turn; the claim stays held until the process is proven stopped, then the finalize records `turn-ended`.                                                                                           |
| Return                      | `POST .../workflow/return`, `workflow return`                                | No Turn may run: returns now. A Turn may still run: records the request (`return-requested`) and stops the Turn; the finalize applies it.                                                                     |
| Allow or deny a Task change | `POST .../workflow/agent-execution/task-changes/answer` (no CLI)             | The answer to [a change of its Task](#a-change-of-its-own-task) the agent asked for. `GET .../task-changes` reads it with both texts (`spec.view`).                                                           |
| Take over                   | `POST .../workflow/agent-execution/take-over`, `workflow take-over`          | Once the last Turn's claim is settled: the attempt ends `taken-over`, the owner's attempt starts. Commits nothing. While it may run: `WORKFLOW_SPECIFICATION_BUSY`.                                           |
| Interrupt                   | `POST .../workflow/agent-execution/interrupt`, `workflow interrupt`          | Once the last Turn is settled: the attempt ends `interrupted`, the run rests ready at the step, its work is committed as work in progress; see [interrupt](../workflow/workflow-agent-attempts.md#interrupt). |
| Interrupt check             | `GET .../workflow/agent-execution/interrupt/check?step&attempt`              | Whether the interrupt runs now (the checkout read; the paths it commits and its digest, or the refusal with its paths) and the next attempt's agent option (`successor`).                                     |
| Stash or discard check      | `GET .../workflow/agent-execution/secure/check?step&attempt`                 | Whether the files of a held suspension can be stashed or discarded now, and which.                                                                                                                            |
| Secured work                | `GET .../workflow/agent-execution/secured-work?all=true`                     | The stashed and discarded work of the subject; with `all=true` that of the Specification and all its Tasks. `unreadable: true` when some of it cannot be read.                                                |
| Restore, Drop               | `POST .../workflow/agent-execution/secured-work/restore\|drop`               | Asks for one of them back at the next start of its step, or deletes it ([ADR 0037](../decisions/0037-discarded-work-snapshot.md)).                                                                            |
| Confirm, Reject             | `POST .../workflow/confirmation/confirm\|reject`, `workflow confirm\|reject` | Decide a result that waits (`awaiting-confirmation`); with Git on, both only once the attempt commit ran; see [owner confirmation](../workflow/workflow-agent-attempts.md#owner-confirmation).                |
| Withdraw answer             | `POST .../workflow/confirmation/withdraw`, `workflow withdraw-answer`        | Takes a [saved answer](#saved-answers) back; the result waits for the owner again.                                                                                                                            |
| Retry commit                | `POST .../workflow/attempt-commit/retry`, `workflow retry-commit`            | Runs a failed or pending attempt commit (not while it runs); for a confirmed attempt whose commit ran, the confirmation's owner commit.                                                                       |

The projection's `agentAttempt` (Session, Turn state `working|stopping|unknown|ended|session-missing|unrecorded`,
proposal, `continue`, `returnRequest`, `takeOver`, `interrupt`, `work`) and `GET .../workflow/history` (each agent
attempt's step events and the work it left, partial work never rolled back) are what the UI shows.
`session-missing` is an attempt whose fresh Session was never created; Continue creates it. The Turn is
bound before its Session exists and before it is claimed; while its start still runs in this Runtime the
views say `working`, held in memory only: after a crash or a failed start they say what is recorded, and
the start, the messages and the recovery always go by the record. Stop waits for that start and then
cancels the Turn. An `ended`
Turn carries `turn.end`, why it ended, read from the Session store's record of that Turn (outcome,
error code and reason; never the Engine journal or error text); the Specification's `activeWorks`
repeats it as `stop`. Once the
attempt commit made a commit, `work.commit` names its `sha` and counts its paths (`documents`
SpecFlow wrote, `files` the agent declared), from the post action's run record in the journal.
`interrupt` is `unavailable` while the Turn is `working`, `stopping` or `unknown`, else the
Engine's Git-free judgement (`interruptOptionOf`) with the `work`, the path `count` and the
`digest` to send; `continue` is `unavailable` (`interrupted`) once the attempt is interrupted. A
last Turn that ended `native-resume-refused` (the provider refused to resume its conversation,
ADR 0036) leaves `continue` available: the owner may resume again, and the refusal never marks
the Session. Only the automatic continuation with queued messages stops at it (`continueRefusal`,
reason `native-resume-refused`) instead of retrying the refused resume. A run
that rests ready after an interrupt carries `interrupted` (the attempt, when, its `work` and where
its commit stands).

Every projection of another subject in the same checkout carries `checkoutHold` while an agent
Turn holds that checkout (`agent-working`, or `agent-outcome-unknown` while its process may still
run), naming the subject it works on with its title and its Session: another Task of the
Specification, or another Specification bound to the same checkout. An agent in another checkout
(another Specification's worktree) never holds it
([ADR 0028](../decisions/0028-agent-executions-scoped-to-their-checkout.md)). The Runtime derives it
in `decorate` from the unsettled execution claims of the subject's checkout that carry an attempt
and the attempt's journal, without Git. Whether the outcome is unknown is decided in one place
(`withKnownOutcome`) for the hold, the check of a start and an attempt without a journal: the claim says
so, the Session says so of its Turn (a Runtime that stopped leaves the claim as it was), or the attempt
has neither a journal nor a Session. An attempt with a journal and no Session yet is being started and
stays `agent-working`. When the Session cannot be read now, the claim alone decides.

Known limit: a claim whose attempt journal and Session were both removed by hand cannot be settled in the
product, also not by a restart. Its checkout stays held, with an unknown outcome, until those files are
back: a Session with an unsettled Turn cannot be deleted in the product, so this needs a change of the
local state by hand.

A Session's own Turn has no attempt: when no attempt holds
the checkout, the Specification's projection names that Turn instead (`sessionTurn: true`, the
claim's Session), even on the Specification's own projection, so owner writes that the Turn would
block show BUSY before they are submitted. The claim names only the Session, not the Specification
the Turn works on (a checkout may be shared), so `subject` is the Specification read and clients
name only the Session, never that subject as the Turn's work.

While a Git operation in the checkout is unfinished, no Turn of an attempt starts: a new attempt, Continue,
the owner's message to the attempt and Hand to agent give the reason `git-operation-in-progress`. Interrupt
and the confirmation of a held suspension are refused with `WORKFLOW_GIT_OPERATION_IN_PROGRESS` whatever is
to happen to the work, because they commit SpecFlow's records. With automatic commits Confirm, Reject and
Take over are refused too ([ADR 0047](../decisions/0047-one-rule-for-an-unfinished-git-operation.md)).
A Turn that already runs may finish; its attempt commit then waits for the end of the operation.

### A change of its own Task

`tasks propose-change` ([ADR 0026](../decisions/0026-agent-step-execution.md), D24) keeps the proposed `task.md`
in the attempt's journal (`workflow/agent/task-change/`). The open one is `agentAttempt.taskChange` of the
projection. A Session read lists all of them (`agentAttempt.taskChanges`), and `capabilities.taskChange` says
whether the caller may answer.

The answer (`answerTaskChange`) records the owner's message together with the change and says how it goes on
(`delivery`):

| The agent's Turn                                | `delivery`    |
| ----------------------------------------------- | ------------- |
| runs and takes messages                         | `delivered`   |
| runs, but takes none                            | `queued`      |
| ended by the agent, without a result            | `continued`   |
| was stopped or interrupted, or cannot go on now | `on-continue` |

A Turn being stopped counts as stopped. While the answer is passed on, the agent reads as `working`, so nothing
offers Continue in between. When it turns out to wait for Continue, that is announced again.

The conversation entry of the answer carries `origin` of kind `specflow-task-change-answer`, with the
`proposalId`, the `taskId` and the `answer` (`allowed`, `denied` or `outdated`). It says for good what the
message was, also after a later attempt in the same Session.

A request repeated after its change was answered, replaced or left as a note is refused with what became of it.
A change still open when the attempt ends (finish, take over, Return or Interrupt) becomes a note.

While the change is open the agent waits for the owner, whether its Turn runs or ended: the Task's active work
is `waiting-for-owner` since `proposedAt` (with `turnEnded` once no Turn runs, so there is nothing to stop),
automation says `agent-asks`, and the Session's `readiness` is `requiresAttention`, with a `session-input` item.
All of this is read from the journal. Only the Sessions list, which reads no journals, uses a mark in the Session
store (`taskChangeOpen`). Each announcement sets it from the journal as it stands then, and a start of the
Runtime sets and removes it to match the journals of the open attempts. The stored readiness stays as it is,
because it decides whether a Turn can start. A new change and an answer are announced as a `session` change of
the Session's stream (`attemptChanged`), and a new one that is still open as
`session.turn-asks`. A Session read carries the changes of its latest attempt only.

## Provider permissions (D20)

The Turn's allowlist is the archetype's `providers[].permissions.allow` for the chosen provider,
else `defaultAgentAllowlist` (for Claude, Antigravity and Codex: `Bash(nevo-specflow <command> *)`
for every command of the table; other providers none). `planPermissionAllowlist` applies only rules
`partitionAgentPermissionRules` accepts and reports ignored ones in the Turn; a driver without
`supportsPermissionAllowlist` gets none and the Turn says so.

Every supported driver judges candidate shell commands fail-closed through `judgeAgentCliCommand`
(parsed for the provider's confirmed shell flavour — POSIX sh/Git Bash or a strict PowerShell
subset that refuses typographic quotes, Unicode dashes, `%` anywhere for Windows `.cmd` shim
safety, here-documents and input redirection, and reads only the words Windows PowerShell passes on as
written: a bare word of letters, digits and `_ . / \ : = -` that starts with no single dash, a word quoted
as a whole, or `--name=` with a quoted value; no quoted text is empty, has another quote that would end
it for the program or ends with a backslash —
joined by `&&`, `;`, `|` or new lines, with an optional leading absolute `cd` and literal words
only), checks paths with `commandPathsInsideWorkspace` using the same shell flavour (so Git Bash
`/c/...` drive mapping is never applied to PowerShell; read files stay inside the
worktree, outputs go only into its scratch folder, relative paths require the leading absolute
`cd`, except where the provider names the folder each command starts in, as Codex does; `command-paths.ts`), and verifies `nevo-specflow` on `PATH` via `productCliGuard` (no
relative or empty `PATH` entry, no entry or resolved executable inside the workspace, for
PowerShell the `.ps1` or `.exe` it takes and no batch file;
`cli-path.ts`). When a provider cannot confirm its command shell, auto-approval fails closed.

An allowlisted command is approved **only in the worktree's root** (`isWorkspaceRoot`: real paths, for a
leading `cd` and for the folder the provider starts the command in), because Git and the CLI take their
configuration from the folder they run in. Codex and Antigravity name that folder in each request. Claude's
request does not; the Turn's settings make Claude start every Bash command in the root, whatever an earlier
command did ([evidence](../../reference/providers/claude-provider.md)). In any other folder the command goes the
way of a command that is not allowlisted.

Provider behavior differs for commands that are **not** allowlisted or when CLI trust fails:

- **Claude:** setting sources are off, so no owner or project permission is merged, and SpecFlow
  adds no Bash rule: the Session's native work mode decides each Bash call (ADR 0026 D20, owner
  decision 2026-11-26; in `auto` Claude's classifier). Scoped read-tool rules become native `allow`
  rules. Of the commands Claude itself asks about, allowlisted product CLI calls are approved by the
  host and recorded in the Turn; anything else goes to the owner.
- **Antigravity:** allowlisted product CLI calls on `/hooks/pre-tool-use` (`run_command`) are
  returned with `{ decision: 'auto_approve' }` after workspace revalidation and `productCliGuard`
  verification. Any other command, or any allowlisted command when CLI trust fails (with a one-time
  warning in the Turn), is escalated to the owner as a one-shot permission interaction. In Plan only
  the reads of the allowlist are approved this way, and the broker refuses the step's finish
  (`SessionDriver.plansOnly`; [Antigravity: Plan](../../reference/providers/antigravity-provider.md#plan)).
- **Codex:** in `workspace-write` mode the agent asks to run its product commands outside the sandbox,
  as each Turn tells it to. An allowlisted call that PowerShell runs without a profile in the worktree's
  root is answered with `{ decision: 'accept' }`
  ([what is checked](../../reference/providers/codex-provider.md#product-commands-outside-the-sandbox)).
  Any other command, or any allowlisted command when CLI trust fails (with a one-time warning in the
  Turn), is declined (`{ decision: 'decline' }`) because Codex does not expose an owner host-shell
  approval prompt. A step whose agent could not run them does not start (`provider-not-ready`).

The Turn of a Session that [carries out a decision](automation.md#an-agent-for-a-decision) gets the same list, so
Claude, Antigravity and Codex run its product commands without a question. No other Turn without an
attempt gets one.

## Redaction

The capability is a secret of the Turn:

- the driver passes it in the runtime environment entries (`Invocation.runtimeEnvironment`) with
  the value marked secret, so provider diagnostics redact it;
- every fact the Runtime stores from the Turn (transcript, tool input and output, outcome errors) is
  redacted for the minted value in its plain, JSON-escaped and URL-encoded forms and for anything
  shaped like a capability (`redactCapabilities`, `redactAgentCapabilityShapes`);
- the broker never logs a request and its refusals never echo the capability.

## Recovery

| Crash or failure                                                      | State left                                       | Resolution                                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After the attempt's journal, before the run record                    | Journal no run names, nothing started            | The start is made again; the same request takes that journal over. Another request leaves it: it holds nothing.                                                                                                                         |
| Between the files of the run record and SpecFlow's own record of them | Active attempt, its start's store change pending | `recoverAgentAttempts` at Runtime start finishes that change, attributed to the attempt's Turn. Until then its files count as changed outside SpecFlow (`dirty-baseline`).                                                              |
| After the Engine start, before the Session or Turn exists             | Active attempt with a bound Turn and no process  | The same request again completes it; Continue creates a missing fresh Session (`session-missing`).                                                                                                                                      |
| Turn bound, claim never dispatched                                    | Claim `admitted`                                 | Abandoned as `not-dispatched`; an owner Return or Take over recorded meanwhile is applied (`settleAbandonedAgentTurn`).                                                                                                                 |
| Runtime restart during a Turn                                         | Claim `dispatched`, capability lost              | Native-stop evidence settles it through `finalizeAgentAttempt`; without evidence the Turn is `unknown` and blocks writers.                                                                                                              |
| Broker call still running when the Turn ended                         | Turn `unknown`                                   | Check outcome or recovery; the finalize refuses while a document write of the Turn is still open (`write-in-progress`).                                                                                                                 |
| Between step publication, journal record and settlement               | Step published, claim held                       | The same finalize again: the finish replays by digest with the declared hashes journaled before the publication (a later edit is refused by the attempt commit, never taken), the journal is not written twice, the settlement repeats. |
| After the section, before the post action                             | Post action `pending`                            | `recoverAgentAttempts` at Runtime start, the next finalize, or the owner's Retry commit runs it with the same operation id.                                                                                                             |
| Attempt commit failed                                                 | Step published, paths uncommitted                | Retry commit; Close lists the paths under `attempts` until committed; a waiting result cannot be confirmed or rejected meanwhile (`WORKFLOW_ATTEMPT_COMMIT_REQUIRED`). Recovery never retries a failed action by itself.                |
| Interrupt cut short after its `interrupting` record                   | Paths held, attempt locked out                   | The same request again, or `recoverAgentAttempts` at Runtime start, completes it once the last Turn is re-checked; another request is `WORKFLOW_ATTEMPT_MISMATCH`.                                                                      |
| Crash between Confirm's store change and its journal                  | Run decided, journal not                         | Repaired by the next Confirm or Reject of the attempt (the same request id replays it).                                                                                                                                                 |

Whether an agent may have run is judged from what is recorded, in the order it is written: the attempt's
journal with its Turn, the run, the Session, the claim, the process. A journal whose last Turn has no
claim proves that no process was started for it, so the owner's Resume agent, or the same request, goes on
with the attempt.

An attempt without a journal was started in another clone, or its journal was removed. The claim of its Turn
in this clone tells what to say of it:

| Claim           | Turn state                                              | Specification                             | Checkout |
| --------------- | ------------------------------------------------------- | ----------------------------------------- | -------- |
| Works           | `working` or `stopping`, with the Turn its Session runs | `working`: Stop agent and Open session    | Held     |
| Unknown         | `unknown`; `turnId` is empty when its Session is gone   | `outcome-unknown`: Check outcome          | Held     |
| None or settled | `unrecorded`, with an empty `turnId`                    | `outcome-unknown` with `unrecorded: true` | Free     |

A held checkout refuses every agent start, start by hand and commit there by the claim alone, and
`checkoutHold` names the agent for the other subjects by the run that has its attempt. The proof that the
process stopped, from its end, a check or the recovery at Runtime start, settles the claim without the
journal and publishes nothing. Then the attempt is `unrecorded`: nothing here says whether an agent runs for
it in another clone, so the owner takes the step over after a confirmation. The Engine refuses a Continue.

An attempt journal moves to `settled/` once the attempt ended and nothing of it is left to run.

## Create's first-step intent

Create with an agent ([ADR 0026, D22](../decisions/0026-agent-step-execution.md#d22--create-can-start-the-first-step-with-an-agent-supersedes-dogfood-d5))
reaches agent step execution through the Specifications feature, never through the UI. The agent
execution feature hands it a `FirstStepStarter` (`features/agent-execution/feature.ts`): a start of
the new Specification's first step as the stored principal, with the request id
`derivedId(operationId, 'create-first-step')`, and the refusal mapped like the owner route maps it
(`step-execution/refusal.ts`: a Session refusal becomes the agent option the owner can act on). The
intent owner is `features/specs/create/first-step.ts` with its store `first-step-store.ts`
(`<stateRoot>/runtime/create-first-step/`); `run-create.ts` admits the intent before the Engine
Create and settles it after, and the create endpoint's `onListen` hook runs the startup resume
(never before the server listens). Every start first waits for `FirstStepStarter.ready()`, the
providers' first readiness check; a `provider-not-ready` refusal is retried in the process and
recorded only when it outlasts the retries, always with its reason (`detail`) and time (`at`) and the
Specification it belongs to. `notStartedOf(specId)` reads it back for the actions projection
(`firstStepNotStarted`, composed in `features/workflow/feature.ts`) and the Activity history
(`first_step_not_started`, `features/specs/workspace/activity.ts`).

| Crash or failure                                                                  | State left                           | Resolution                                                                                             |
| --------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| After the intent is stored, before the reservation                                | Intent, no journal                   | Dropped (the failed request, or the startup step).                                                     |
| Create journal not completed                                                      | Intent pending, journal non-terminal | The Create's retry with the same operation id completes it and settles the intent.                     |
| Create completed, start not made or not recorded                                  | Intent pending, journal completed    | The startup step makes the start with the derived request id (an earlier start is found again).        |
| Start failed for a passing reason (store unavailable, unexpected error, shutdown) | Intent pending                       | Retried in the process, then by the startup step; the derived request id finds a start made meanwhile. |
| Start refused                                                                     | Intent settled `not-started`         | Nothing to recover: Run with agent, a new request, from the Create page or the Overview.               |
| Runtime restarted during the start; provider not checked yet                      | Intent pending, journal completed    | The startup step waits for the server to listen and the providers' first check, then starts it once.   |

## The cost and the stages of a start

A start is one workflow operation in the Engine (`startAgentAttempt` runs in `workflow.operation`)
and in the Runtime port (`engine-port.ts`: the archetype lookup, the start and the brief's scope read
together), so the Project Home is proved with Git once, at the first control-lock admission, as for
every workflow mutation ([Project Home](project-home-and-workspaces.md)). Before (dogfood 4b) each of
its four Specification lookups outside a lock section resolved the Project Home again: 18 full
resolutions, about 118 Git processes per Run with agent; now 2 resolutions, about 20 processes. On a
quiet workstation that is 4.4–4.9 s down to 1.1 s; under load each process takes several times longer,
which is how one start took 33–51 s.

While the request runs, `GET <workflow>/agent-execution/{requestId}/events` streams its stages
(operation kind `agent-step-execution`, display only): `checking` (the agent, the provider and the
checkout), `recording` (the owner's commit and the attempt), `opening-session` (a fresh Session;
`skipped` when the Session continues) and `starting-agent` (the Turn). The Run with agent dialog
shows them instead of a bare "Starting…".

## Limits and non-goals

The trust model is [ADR 0026, Trust model](../decisions/0026-agent-step-execution.md#trust-model-and-its-limits):
cooperative, same OS user, no containment. One agent execution per checkout at a time; agents of
Specifications in different worktrees run concurrently, up to the project's
`sessions.maxConcurrentAgents` (default 3,
[ADR 0028](../decisions/0028-agent-executions-scoped-to-their-checkout.md)). The demo
Runtime runs no agent (`demo`), and without an Engine there is no execution: the routes answer 503
`WORKFLOW_UNAVAILABLE`, except that the demo lists its secured work as empty. An MCP transport over
the broker and Activity history step events are not implemented.

A start without a person at the screen is made by
[automation of a Specification](automation.md). It uses this same operation, with the default of the
start dialog accepted as recommended.

### Explicit document authoring declarations (#232)

`documents.authoring` and `specs documents authoring` are brokered writes for a Specification
subject (ad-hoc or attempt), never a Task subject or Task draft. They carry the target state,
saved-content revision and authoring metadata validator. The broker derives the operation ID
and actor exactly as for Save and passes the Turn-owned execution into the same Engine writer.
No write or finish silently declares Ready; the agent must explicitly call this operation.
