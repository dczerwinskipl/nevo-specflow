---
id: architecture.ai.session-storage-and-lifecycle
type: architecture
title: Managed Session persistence and lifecycle design
status: current
scope: specflow
areas: [ai, runtime, security, testing]
tags: [sessions, sqlite, durability, recovery, pagination]
read_when:
  - implementing managed Session storage or admission
  - implementing Session tail reads and restart recovery
  - recovering a Session blocked by an unknown Turn
  - changing the Session SQLite schema
  - changing how published artifacts are stored or removed
summary: >
  Independent Sessions, worker-owned SQLite, one local Runtime owner, transactional
  admission, store admission bounds, bounded reads, schema migration, and positive-evidence
  crash recovery.
related:
  - architecture.ai.canonical-session-turn-work
  - architecture.ai.provider-boundary
  - architecture.runtime.ownership-and-lifecycle
  - reference.api.sessions
  - architecture.ai.session-association-and-list
  - adr.0043-session-artifacts
  - engineering.shared.session-recovery
  - reference.protocols.session-provider-driver
---

# Managed Session persistence and lifecycle

The independent Session boundary is an owner decision recorded in the canonical AI model.

## Independent capability

Session owns identity, configuration, Turn/Work/ToolAction, interactions, history, semantic
projections and provider invocation. Core records and operations do not require spec/task/workflow
identifiers. Associations live outside the core aggregates: an association module owns sidecar
tables in the same database (see [Association persistence](session-association-and-list.md#authorization-and-associations)),
and the core writes the association payload verbatim in the create transaction without reading it
for lifecycle decisions. A product-local storage namespace and verified execution environment do not
constitute Specification ownership.

Runtime composition injects a trusted storage context:
`{ projectId, absoluteStateDirectory }`. The product resolves it from verified Project Home;
the core never discovers a repository or imports Specs/Tasks/Engine implementations. Initially
one store serves one local project. A Session's projectId is immutable access scope, not its ID.
Execution context is a separate injected port; the foundation mock has no filesystem effects.

## Storage choice and process model

Use Node 24's built-in `node:sqlite` in a dedicated Worker thread, with async request/response
ports to Runtime. DatabaseSync and synchronous SQLite operations stay entirely in that worker.
Do not add a native npm database dependency, block the HTTP event loop or read an entire transcript.
Package the Worker entry with the installed artifact; test startup from an installed tarball.

Store: `<verified Project Home>/.nevo/local/state/sessions/sessions.sqlite`.
The feature owns this database, WAL and SHM files. Use foreign keys, WAL, synchronous FULL,
bounded busy timeout (5 seconds), schema version and transactional schema changes.
Refuse a future unsupported schema; never silently recreate a nonempty invalid database
(see [Schema migration](#schema-migration)).
No native history import, old-JSON loader, compatibility aliases or automatic transcript conversion.
Filesystem is local to one host; shared network filesystems and multiple active Session Runtimes
for the same database are unsupported.

Enforce that restriction with a singleton owner row acquired in BEGIN IMMEDIATE, containing
runtime UUID, monotonically increasing epoch and PID. A second owner fails with
SESSION_STORE_BUSY. Never steal based on elapsed time, heartbeat absence or missing HTTP listener.
Take over only after an injected process probe positively establishes that the recorded PID
does not exist on this host. Permission errors/uncertainty mean busy. An alive reused PID may
conservatively block startup; do not kill it or pretend it is the old Runtime. Operator recovery
stops the conflicting process or uses an offline, explicitly confirmed maintenance operation
outside this feature. No force-takeover endpoint is included.

Every write transaction verifies runtime UUID/epoch; callbacks carry the invocation ID as well.

A process that does not own the store (the CLI, or a Runtime without managed Sessions) MAY read the
owner row and the nonterminal Turns of a checkout through a read-only connection in a short-lived
Worker, and nothing else: a Close outside the owner refuses to remove a checkout while the owner is
live, cannot be proven stopped, or left an unsettled native Turn there
([Specification lifecycle](../runtime/specification-worktree-integration.md#safe-integration-rebind-and-disposal)).

Store admission is bounded, not an unbounded retry queue: ordinary requests stop at 48 concurrent
Worker commands; the remaining slots up to 64 are reserved for lifecycle-critical work (provider
facts, dispatch, delivery receipts, close). At most 64 lifecycle requests wait, FIFO, each with a
5-second admission deadline; exhaustion or Worker loss is an explicit `SESSION_STORE_BUSY` /
unavailable rejection, never dropped success. A sequenced provider fact rejected with transient
`SESSION_STORE_BUSY` is retried at most twice, identically (same invocation, sequence and fact),
after 25 ms and 100 ms, and only within a two-second window for starting retries; Worker
deduplication absorbs a commit whose acknowledgement was lost, and a replayed `lost` fact preserves
unknown. Provider input is never resent. A failed lifecycle write cannot fabricate a terminal
result; permanent failure records uncertainty and a persistently unavailable store needs restart
recovery.
Startup acquires ownership and reconciles the indexed set of active records before registration.
Graceful shutdown stops admission, cancels owned invocations, persists settlement, closes streams,
releases ownership by compare-and-set and closes the worker. If settlement fails, retain evidence;
do not announce a clean release. Restart recovery requires no scan of settled transcript content.

## Durable model and indexed access

Use separate records for:

- Sessions and small current projections;
- Turns and invocations (with partial unique index for one nonterminal Turn per Session);
- ordered Work and nested ToolAction, with immutable IDs/kinds and per-item revision;
- conversation entries (small previews, stable Session-wide order, content references);
- immutable UTF-8 content chunks (at most 16 KiB), indexed by content/revision/offset;
- interactions and private adapter correlation;
- command idempotency and the canonical event outbox.

These are responsibilities, not mandatory table names. Index tail/history by
(sessionId, conversationOrdinal), Work by (turnId, workOrdinal), content by
(contentId, revision, byteOffset), events by (sessionId, eventSeq), recovery by nonterminal state.
IDs are app-owned UUIDs; provider locator is separate (provider, providerSessionId). Neither path,
route nor provider string shape defines identity. One provider session locator cannot be actively
bound to two application Sessions. Native import/attach is excluded.

Schema version 3 adds list projection columns to `sessions`, maintained by `saveSession` in the
same statement as the JSON snapshot, so a list never decodes a snapshot per row:
`created_seq` (monotonic creation order from a meta counter, never rewritten), `archived_at`,
`readiness` and `updated_at`, with `sessions_created(project, created_seq)` (unique) and
`sessions_archived(project, archived_at, created_seq)`. The title stays in the snapshot: a list page
decodes only the rows it returns. The 2 -> 3 migration runs in one transaction and backfills the
four columns by decoding each existing snapshot once (`created_seq` in `createdAt` order, ties by
rowid). Version 3 also creates the association tables ([association persistence](session-association-and-list.md#authorization-and-associations)), empty: Sessions created before it
are standalone. Schema version 4 adds the indexed `provider` column. Schema version 5 adds
`activity_at` (the last meaningful activity, ISO time) to `sessions` and copies it into
`session_associations`, with `sessions_activity(project, activity_at, created_seq)` and
`session_associations_activity(spec, activity_at, created_seq)` for the `activity` list order
([activity order](session-association-and-list.md#activity-order)); the 4 -> 5 migration starts
each Session at its `updated_at`. Schema version 6 adds `styles` to `artifact_versions`
([Artifacts](#artifacts)), and version 7 adds `credit` and `pictures` there. Versions 0-7 are accepted; a later version is refused.

**Brief delivery registry** (`brief_deliveries`, `persistence/brief-deliveries.ts`; created with
the other tables, no version bump): for agent step execution's incremental brief, per Session and
correlated native conversation (`sessions.native`), the last version of each brief section SpecFlow
delivered and that is still in effect (`section`, `sha256`, the `turn` and `delivered_at`). Only the
current state is kept (A, then B, then A again counts A as changed), and a withdrawn section is
deleted. The next Turn reads it (`brief-deliveries`) only when it will resume that native
conversation (a confirmed provider context, the admission's own rule); otherwise it reads nothing
and gets the full brief. The read names the Turn of the latest delivery (`lastTurnId`), the one
whose brief the conversation answered last, unless a section is `uncertain`. It returns a `basis`
digest; a start carrying `briefDelivery` composed
against another basis is refused `TURN_CONFLICT`. The Turn keeps its delivery pending
(`StoredTurn.briefDelivery`) and records it only at the first fact that is the model's answer to the
request (its own text, a tool Work, a question or permission), never at admission, dispatch or
correlation (Codex and Antigravity correlate before the input is sent): a refused or failed
dispatch, a Turn a Runtime restart settles `interrupted`, or a process stopped before the model
answered records nothing. A Turn that reached dispatch (`provider_contexts.dispatched`) on the
resumed native conversation and settles with its delivery still pending may or may not have delivered it, so
its settle stores `uncertain` (`UNCERTAIN_DELIVERY`, a value no digest equals) for every section the
pending entry has differently from the registry (changed, added or withdrawn) and keeps the ones it
sent unchanged: the next Turn sends an uncertain section again, or withdraws it again when it no
longer applies, and a confirmed delivery replaces the value. A `context-compacted` fact (the provider summarised the conversation)
deletes the Session's registry and the Turn's pending delivery: the epoch of the key is "since the
last reported compaction". Providers and their signals are in
[agent step execution](../runtime/agent-step-execution.md#incremental-brief).

Session create allocates an ID and configuration before provider execution. Native correlation
may arrive later and must pass the same epoch/invocation fence. A stale callback never binds or
mutates a replacement/terminal Turn. Provider configuration is pinned at Session create; optional
Turn overrides are recorded on admission, separately from later provider catalogue changes.

Commands use durable idempotency keyed by trusted actor, command kind, aggregate scope and UUID
requestId. Fingerprint normalized explicit input. Look up an existing accepted request after
authorization but before current provider/readiness validation. Matching input returns the original
accepted result even after terminalization/restart; different input gives IDEMPOTENCY_CONFLICT.
Exception: rename, archive and unarchive replays answer the current effective SessionInfo rather
than a stored copy, still without a second effect.
Keep accepted keys for the Session lifetime. Session delete removes its Session-scoped keys; the
project-scoped create key is kept, so a late create retry replays the deleted sessionId, whose use
is then 404.
Validation/auth failures before admission have no accepted operation. Concurrent requests serialize.

## Transactions and lifecycle

Admission atomically writes Turn, invocation, request entry, user conversation entry, current
projection and outbox event. Persist dispatch intent before invoking a driver. New dispatch is
forbidden while the Session has a nonterminal/unknown invocation. A matching request is replayed,
not redispatched. Drivers consume explicit invocation identity and ordered neutral facts.

Canonical Turn phases: active, waiting, waitingForUser, cancelling, unknown, terminal.
Terminal outcomes: completed, failed, cancelled, interrupted. Terminal records and their Work
never change. unknown is nonterminal and unavailable for new starts, not an inferred failure.
Readiness priority: store/recovery/unknown unavailable; pending valid interaction requiresAttention;
other nonterminal Turn busy; otherwise ready if the configured provider is usable, unavailable
if not. Tool failure alone does not fail its Turn.

One pure reducer validates transitions, Work kind/order, interaction validity and outcome.
The coordinator arbitrates protocol completion, cancel, timeout, exit and failure through it.
The first accepted terminal transition wins; an already recorded cancellation intent makes a
later provider completion settle cancelled once the operation has stopped. A timeout recorded
first remains timeout failure. A disconnected HTTP client never cancels a Turn.

Each canonical update commits affected records, current projection and outbox together, before
broadcast. Readers see a transactionally consistent small snapshot. Events contain bounded deltas
or invalidations, never the growing full Turn. Sequence is Session-wide and survives restart.
Several native interaction requests are queued in Work creation order. Only the oldest valid
pending interaction is answerable; resolving it exposes the next. Cap pending interactions at
32 per Session. Overflow is an explicit protocol failure and cancellation request, retaining
unknown/cancelling until settlement rather than silently dropping a permission request.
Usage samples declare delta/Turn-total/Session-cumulative provenance; deduplicate source samples,
never add repeated totals. Reasoning and commentary remain distinct.

Cancel is a durable request, not proof of stopped side effects. Keep cancelling/unknown until
the driver proves settlement; record no invented success on process exit. On clean shutdown
the read-only mock settles interrupted. On restart, a dead owner's mock Turns become interrupted,
pending live interactions become expired and open Work is explicitly closed. A future real-driver
invocation with uncertain external effects remains unknown and cannot be automatically replayed.
Only positive reconciliation evidence (an Engine receipt or native-stop evidence, below) can remove
that block. There is no force-recover API.

### Turn flow

The happy path of one Turn whose selected mode writes to the workspace. Every native invocation
starts from a verified `read-only` execution context; a writing mode takes the Engine
[workspace execution claim](../runtime/workspace-execution-claims.md) before the provider starts and
receives the selected writing mode only after admission. Both `workspace-write` and `unrestricted`
take the Engine claim; a non-writing mode (for example Plan) takes no claim. The Engine
receipt is settled before the Turn outcome is published.

```mermaid
sequenceDiagram
  autonumber
  participant UI as SpecFlow UI
  participant RT as Runtime sessions
  participant DB as Session store
  participant EN as Engine
  participant PR as Provider CLI

  UI->>RT: POST /api/sessions/:id/turns
  RT->>DB: persist Turn and invocation intent
  RT->>EN: admit workspace execution claim (project-write)
  RT->>PR: start the driver invocation (workspace-write)
  PR-->>RT: provider process started (Windows: job admitted, provider not yet running)
  RT->>DB: record native-stop evidence (process identity)
  RT->>EN: mark claim dispatched
  RT->>DB: cross the dispatch barrier, then send the input
  UI->>RT: GET /api/sessions/:id/events (SSE)
  loop Provider facts
    PR-->>RT: native events
    RT->>DB: normalized Work and messages
    RT-->>UI: session events
  end
  PR-->>RT: terminal result, process tree settled
  RT->>EN: settle claim with receipt
  RT->>DB: settle Turn
```

### Positive evidence and operator recovery

Startup settles an admitted real Turn as interrupted only when its persisted native dispatch
barrier was not crossed; it never replays the input. Repeated start request IDs return the same
admission.

| Evidence                                                                 | Safe action                                                                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Persisted native context and dispatch-intent = 0 after owner death       | Interrupt the undispatched Turn; a new explicit intent may use the original confirmed context and bindings. Never retry the message. |
| Confirmed native context and dispatch-intent = 1                         | Context identity alone does not prove the operation stopped or completed. Retain unknown.                                            |
| Dispatch-intent = 1 without confirmed native context                     | The request may have executed. Retain unknown; never resend or allocate a replacement native context.                                |
| Recorded native process identity, and no process of it remains           | Positive native-stop evidence: settle the Engine claim (if any), then the Turn, as interrupted (`PROCESS_STOPPED`). Never resend.    |
| Recorded native process identity that is still alive, or cannot be told  | Retain unknown; a later reconcile asks again.                                                                                        |
| Failed native answer delivery or uncertain write                         | Retain admission/idempotency; mark the operation unknown. Never resend an answer automatically.                                      |
| Missing provider/account/workspace, or unproven process-tree termination | Keep the Session unavailable for new Turns; restore and verify the original binding before any reconciliation.                       |

**Native-stop evidence.** When the provider process of an invocation starts, its identity
([provider process ownership](provider-process-ownership.md#native-stop-evidence)) is written to the
Turn record (`process-identity`) before the dispatch barrier can be crossed, once per invocation; a
record after the barrier is refused, and a launch whose identity cannot be recorded is stopped and
fails. Startup recovery and the reconcile command use it after the Engine receipt: no process of that
exact identity remaining is positive evidence that the agent stopped. A write Turn's claim is then
settled first through the claim lifecycle (a `native-result` receipt with process `stopped`, outcome
`interrupted`), and the Turn becomes interrupted with `PROCESS_STOPPED`, with commentary saying its
output after the last persisted fact is unavailable and the workspace needs review. The common case,
a Runtime that crashed and took its provider with it, therefore needs no click: startup settles it.
A write Turn that ends unknown while its Runtime keeps running is asked the same way as soon as its
invocation detaches, so an outcome the evidence already proves (for example a claim admission that
failed with an Engine error before any provider process existed: retired as not dispatched) needs no
click or restart either. Without that proof the Turn stays unknown; nothing retries it on a timer.

**A busy project.** An operation waits about 5 seconds for the project control lock, because a person
or an agent waits for its answer. Nobody waits for the settlement at the end of a Turn, and a refusal
would lose the provider's result, so every lock section of it (the claim, the attempt's finalize and
its commit, the owner's commit of a return it applied) waits about a minute
(`withPatientProjectControlLock`). The Turn is still shown as running, and its claim holds the
checkout. Once the Runtime closes, the wait is the usual one again, counted from its start.

When the lock is held for longer than that (`CONTROL_LOCK_BUSY`, or `CONTROL_LOCK_RECOVERY_REQUIRED`
when its holder can be proven neither running nor gone, as a command-line process on Windows), the
Turn becomes unknown, but the refusal says nothing about the proof. The Runtime asks again by
itself, here and at startup, with pauses that double from half a second to 30 seconds, until the
Turn is settled (also by Check outcome), another error answers or the Runtime closes. Each of the
two refusals is logged once per wait. Asking again does not change when the lock is released: on
proof that its holder is gone, or by the operator. A claim that was settled before the lock was busy
has its attempt's finalize run again, which goes on with the pending commit; an error of that run
other than a held lock is logged and leaves the settlement as it is.
Known limits after such a late settlement:

- when the claim was not settled yet, the Turn is recorded as interrupted, as Check outcome records it,
  and not with what the provider reported (a usage limit and its reset, for example); the step still
  takes the result the agent proposed. When it was, the Turn has its outcome without the details;
- an owner message queued for the end of the Turn is not sent by itself; it goes with the next Continue;
- a commit that itself found the lock busy for that long is recorded as failed: Retry commit makes it.
  The owner's commit of a return is not repeated; its files stay uncommitted in the checkout.

A Turn whose process SpecFlow stopped itself, because it refused the provider's output, is settled
the same way once its process tree is proven ended (settlement `host-stopped`, outcome
`interrupted`, for Claude, Codex and Antigravity); a tree that cannot be proven stopped keeps it
unknown. Who ended the process, as far as the driver knew, is stored with the Turn
([`error.stop`](../../reference/protocols/session-provider-driver.md#who-ended-the-process)) and
stays through recovery; it never replaces the evidence above. A Runtime that is closing skips this check and leaves it to
startup recovery. Why a Turn ended
unknown, and why a check at its end or at startup could not settle it, is logged as a warning
with the underlying Engine error (the Runtime's log, on stderr at level `warn`).
A live identity or an OS answer that cannot be established keeps the Turn unknown and the claim
held; a PID now used by a process created at another time does not count as alive. A read-only
Turn with a recorded identity settles the same way, without a claim.

The claim is marked dispatched only after the evidence commit, so every crash window has an
answer: before the commit (installation discovery, or a spawned process whose identity was never
recorded and so never received input) the claim is still `admitted` and recovery retires it as not
dispatched; between the commit and the dispatch mark it is retired the same way once the recorded
process is proven stopped; after the mark, native-stop evidence settles it. A claim already
settled on native-stop evidence whose Turn settlement a crash cut off is finished alike, as
`PROCESS_STOPPED`. Repeated startup recovery and reconcile settle the Turn and release the claim
once.

Turns recorded before Runtime kept this evidence (pre-production stores) carry no identity and stay
unknown; there is no migration or backfill. They, and a live POSIX group whose start time cannot be
compared (macOS), follow the [operator recovery procedure](../../engineering/shared/session-recovery.md#administrative-recovery).

Unknown Turns carry safe reasons distinguishing missing context, unavailable provider evidence and
missing settlement. There is no force-success or force-failure endpoint. Operators MUST NOT edit
SQLite, remove a barrier or clear a native context to unblock a Session; preserve the database and
the original provider state. An operator first establishes that the old Runtime and its owned
provider tree have stopped. The authenticated reconcile command consumes an exact Engine settlement
receipt or native-stop evidence; a dispatched Turn with neither stays blocked. A separate new
Session is a new conversation, not recovery of the old one, and must wait until any possibly
surviving process affecting the workspace is contained.

## Archive and delete

Archive marks the Session read-only (`archivedAt`); it is admitted only when no Turn is nonterminal
or unknown, checked in the same transaction as the write, and new Turn starts and interaction
responses are refused while archived. Unarchive clears the mark. Neither cancels anything.

Delete is a hard delete inside one Worker transaction. It refuses with SESSION_DELETE_BLOCKED while
a detached nonterminal Turn carries an unsettled Engine effect binding, and with TURN_CONFLICT
while any other Turn is nonterminal or unknown or the coordinator still holds a live invocation for
the Session. Otherwise it removes every Session-owned row: the Session record, provider context,
brief delivery registry,
Turns, conversation entries, Work, actions, content with its chunks and revisions, text keys,
interactions, idempotency records scoped to the Session (the project-scoped create record is kept
on purpose), fact/usage/telemetry deduplication rows of its invocations, Session usage, telemetry
state, the association and its Task rows, its artifact references, and the event outbox. The same
transaction then removes every artifact no Session refers to any more, with its versions; one that
another Session refers to stays ([Artifacts](#artifacts)). A single delete map classifies every table
as Session-owned or global; a test fails when the schema gains a table the map does not classify.
Engine records keep the Session
ID as audit data; provider-native transcripts are left in place. Subscribers are woken by the commit
and close because the Session no longer resolves. There is no tombstone.

## Artifacts

What agents publish in a Session ([ADR 0043](../decisions/0043-session-artifacts.md)) is in three tables
of the same database (`persistence/artifacts.ts`; schema version 6 added the digest of the styles, version 7 the credit and the pictures):

| Table                 | Holds                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `artifacts`           | id, type, title and the Specification of the publishing Session, if it had one                                                                                                                                                                                                                                                       |
| `artifact_versions`   | the numbered versions, never changed: digest, size and media type of the content, the digest of the style file of HTML, the source, author and licence of a photograph (`credit`), the version of each picture an HTML page uses (`pictures`), and the Session, Turn, provider and model that published it, kept as facts afterwards |
| `artifact_references` | which Session published or shows which artifact                                                                                                                                                                                                                                                                                      |

Only the references are Session-owned. They alone keep an artifact, so it outlives the Session that
published it while another Session shows it. The reference of an answer is written in the transaction
of the text that contains the address, for a version that exists and that the agent may read.

The content is not in the database. A version names a file by its SHA-256 digest in `artifacts/`,
beside the database, and a second one for the style file of HTML; equal content is one file. A next
version names the style file of the version before unless it brings another. The file is written first and the row after it, so a
crash can leave an unused file but never a version without content. One sweep removes the files no
version names: when the Runtime starts, after a Session was deleted, and after a publication was
refused. It runs in one queue with publishing, so it never takes the file of a publication under way.
A sweep that fails is only logged or left to the next one; the deletion of the Session stays done.

## History, content and replay

The exact bounded API is in reference.api.sessions. Tail queries never read content chunks or scan
all Turns, derive a total count or fold an entire event log. Small materialized projections are
updated with canonical writes and recovered from active records. A newly opened long Session
and a cache miss use the same bounded path.

History cursors pin membership/order, not an indefinite database transaction. Older settled entries
are immutable; active entries may be returned at a newer item revision. Page replies identify their
observed event sequence; clients merge by stable ID/revision. A new live entry does not shift a
cursor's older membership. No offset paging. Large single Turns are independently pageable.

Outbox retention is 24 hours or the latest 10,000 events per Session, whichever retains fewer.
A replay whose next required event is older than 24 hours is treated as expired. Rows are deleted when the Session writes its next
event (older than 24 hours, or more than 10,000 behind it), so an idle Session keeps its last
10,000 events until it writes again or is deleted; there is no separate cleanup job.
Expiry is independent of persisted conversation history. Replay reads indexed bounded batches;
if the next required sequence was pruned, or the subscriber is more than 200 events behind, send
resync-required and obtain a new bounded snapshot.
Never synthesize complete history from an incomplete event log.

## Schema migration

The schema version is SQLite `user_version`. Initialization runs every forward migration in a
single `BEGIN IMMEDIATE` transaction, holding the write lock against concurrent openers and
re-reading the version under it: ordered DDL, data transforms/backfill and the new version commit
together, and any failure rolls back schema, data and version together, so an interrupted upgrade
is retried rather than presented as complete. A migration MUST preserve Session/Turn/Work IDs,
request hashes and accepted results, content offsets and revisions, and outbox sequences. An unknown
future version, or a nonempty database without a recognized schema, fails closed with
`SESSION_STORE_UNAVAILABLE`. There is no general migration framework, legacy-format loader or
compatibility alias. Migration tests SHOULD open a real fixture of the previous version.

## Scope boundary

Document writes, Engine-managed claims and workflow completion are owned by their own features;
they are not hidden work inside this store or coordinator.
