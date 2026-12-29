---
id: architecture.ai.session-telemetry-observations
type: architecture
title: Session telemetry observation, accounting and refresh
status: current
scope: specflow
areas: [ai, runtime, security, server]
tags: [sessions, telemetry, provider, cost, limits, freshness, refresh]
read_when:
  - implementing or reviewing native Session telemetry producers
  - changing telemetry accounting, limits, permissions or refresh
  - debugging stale counters and Session telemetry SSE invalidations
summary: >-
  Telemetry is measured and persisted by Session owners, with provenance, partial coverage,
  safe account fencing, authorized read-time projection and refresh that never executes a Turn.
related:
  - architecture.ai.session-storage-and-lifecycle
  - reference.api.session-telemetry
  - reference.api.sessions
  - reference.protocols.session-provider-driver
  - architecture.runtime.authorization
---

# Session telemetry accounting and refresh

The Runtime serves one bounded Session telemetry snapshot plus explicit refresh, defined in
[generated OpenAPI](../../reference/api/openapi.md), under `Session Telemetry`.

## Observation semantics

A telemetry GET projects stored Session/Turn observations without starting providers, scanning transcripts or replaying Work. It always returns usage, cost, limits and context groups; Session totals and active/latest Turn have separate timestamps.

- **Missing data:** omit unknown numbers; never invent 0, null or NaN.
- **Coverage:** `available`/`partial`/`unavailable` is independent of `fresh`/`stale`/`unknown`. Unavailable has no `value`; available/partial requires one.
- **Failure:** preserve previous observations/timestamps and mark `REFRESH_FAILED`; public reason codes contain no native diagnostics.

### Token coverage and normalized usage

- Update usage and coverage transactionally in the Session SQLite owner. Each group records `observedTurns`, `pendingTurns`, `totalTurns` and a completion flag; missing native counters mean partial coverage.
- **Awaited versus missing.** A running Turn is pending (`pendingTurns`), whether or not it reported interim usage (or cost), which is included in the sums; `observedTurns` counts settled Turns that reported. The reading stays complete while nothing is missing (`observedTurns + pendingTurns = totalTurns`). A Turn settles when it becomes terminal or `unknown` (a lost invocation or restart recovery): one that never reported becomes missing, and an `unknown` Turn's values are a lower bound, so the reading is `partial`. A Turn that settles with any outcome other than `completed` has no guarantee that its last session-cumulative sample was the final one (a Codex Turn interrupted after an interim thread total, a reopened Claude round that never reached its result): usage it took only from session-cumulative samples, and session-cumulative cost, are incomplete. Per-invocation Claude usage is unaffected. Clients show "updating" for pending Turns and "incomplete" for partial readings; partial wins when both apply.
- **Storage keeps native meaning.** Usage bases, baselines, Turn ledgers, the Session aggregate and `TurnSummary.usage` hold each provider's native counters, unchanged since they were first written. No migration reinterprets them.
- **Read-time projection.** The telemetry GET normalizes `usage.session` and `usage.turn` with the Session's `providerId`. `providers/usage.ts` is the single owner of each provider's counter meaning and of the normalization; drivers, persistence and the UI never apply provider arithmetic.
- **Public meaning.** `inputTokens` is the total input: uncached input plus cache reads plus cache writes. `uncachedInputTokens`, `cacheReadTokens` and `cacheWriteTokens` are its components, so `relationships` states only `reasoningToOutput`. `uncachedInputTokens` is input not read from the cache; cache writes are separated from it only where the provider reports them (Codex does not, so its uncached input may contain cache writes). A total is published only when every native component the provider reports was observed; a provider of unknown meaning publishes no input total, and usage without a known total input or output is always `partial`. When a component is missing from some observed Turns the total is a lower bound and the reading is `partial`, never a full figure. Counters that contradict each other (a component above the total input, included reasoning above output, possible after a skipped cumulative reset) are omitted by the normalizer and the reading is `partial`; the contract validation is only a backstop.

| Provider    | Native input           | Cache writes | Reasoning in output | Usage basis                                                 |
| ----------- | ---------------------- | ------------ | ------------------- | ----------------------------------------------------------- |
| Claude      | excludes reads, writes | reported     | unknown             | per invocation (`result.usage`); cost is session-cumulative |
| Codex       | includes cached input  | not reported | included            | thread-cumulative, differenced against the baseline         |
| Antigravity | excludes cache reads   | not reported | included            | conversation-cumulative, differenced against the baseline   |

- **Continue and resume.** A resumed Claude invocation reports only its own usage (`modelUsage` is cumulative and includes subagents, so it is never used); a reopened Turn sums its results, but only the counters every one of its results reported: a counter one result omitted (or a result without usage) is unknown for the Turn, never zero. A Turn total supersedes the Turn's earlier total completely, and a reopen publishes an empty Turn total, so a Turn that ends before the reopened round's result has unknown usage; the cost reported before the reopen stays incomplete unless the Turn reports cost again. For cumulative providers a later sample that omits a counter makes that counter unknown for the Turn, and a counter going backwards makes the Turn incomplete. Cumulative providers are differenced against the stored baseline, so a Continue never counts earlier Turns twice.
- **Missing components and legacy data.** A Turn whose result omits a component (for example a Claude result without `cache_creation_input_tokens`) has no computable total, and a Session including it is partial. Known limitation: a reopened Claude Turn stored before this normalization (since #169) kept only its first result's counters and still reads as complete; it is not recovered.
- **Lifetime is not occupancy.** Usage is lifetime consumption; the context gauge comes only from the provider's last-request measurement and is never derived from usage.

### Cost provenance

- USD amounts are decimal strings (up to 12 fractional digits), with `provider-reported` or supported `estimated` provenance and `api-equivalent`/`billed`/`unknown` meaning.
- Never fabricate precision, treat subscription fees as API spending, combine incompatible currency/scope/meaning or reinterpret unqualified legacy numbers as USD. Estimation requires a versioned pricing contract.

### Account limits

- Each account/model window has an opaque ID, unit (tokens/requests/credits/percent), optional native reset time and measured used/remaining/limit values.
- Do not sum unrelated windows or percentages, derive remaining/subscription balance from Session usage, or expose secret account identity.
- **One account state, shared by its Sessions.** Limits belong to the provider account, not to a Session. The Session SQLite owner keeps one row per provider, opaque account scope and window (`persistence/provider-limits.ts`); the window identity already encodes the quota window and its model scope. The credential generation never keys a row: it only fences in-flight refresh results. The account scope never leaves the store (no snapshot, ETag or SSE field carries it). There is no per-Session copy, and no migration of the earlier per-Session gauges.
- **Ordering.** Each window keeps its own observation time; a reading older than the stored window is ignored, so a late or out-of-order event never replaces fresher data. A native push (`windowUpdate`: Claude `rate_limit_event`, Codex `account/rateLimits/updated`) updates only its windows, and so does a Claude `get_usage` or an Antigravity `agy usage` read: a window its answer omits (no value now) is unknown, not gone, so the read never drops it and never moves the watermark. A full snapshot (a Codex `account/rateLimits/read`) updates its windows and drops the windows older than itself that it no longer reports. The latest full snapshot is a per-account watermark: any observation older than it is ignored, so a late event never resurrects a window the snapshot dropped (no history of deleted windows is kept).
- **What the observation time guarantees.** Neither provider reports when it observed a limit: Claude's `rate_limit_event` (`rate_limit_info`: status, utilization, reset time, window type; checked against the Agent SDK 0.3.337 types) and Codex's `RateLimitSnapshot` (checked against the codex-cli 0.167 app-server schema) carry no timestamp. So a native event is stamped with the Worker's clock when the Worker writes it. Within one native process this is the order the provider emitted the events (one stream, facts written in `driverSeq` order). Across processes (two Sessions, or a native event and a refresh read) it is the order the events reached the Worker, not necessarily the order the provider observed them; the difference is the delivery latency of each pipeline. A refresh read is stamped when the read is requested, not when it completes or is written, so a slow read never overwrites a native event that arrived while it was in flight; it may in turn lose to such an event even when its own values were newer. An account keeps at most 16 windows: a new one displaces the least recently observed, and a native fact never fails for it.
- **Window identity of model groups.** A window shared by a group of models (Antigravity's
  `Gemini Models`) has `scope: 'model'` and the provider's group name in `modelGroup`, a label to
  show; `modelId` stays for a window of one model (a group name is no model identifier, and the UI
  never parses provider text). Every provider publishes percent windows as `used`, so readers need
  no provider-specific direction.
- **Read without a Session.** `GET /api/session-providers/limits` (the agent picker of a new Session
  or of a Specification created with an agent) projects the same shared reading of each enabled
  provider's current account (the account of the provider's last check, no inspection), with the same
  freshness, `REFRESH_FAILED` and `NOT_SUPPORTED` rules, never refreshable from there. It reads the
  store only and never asks a provider itself. A read by a caller who sees the values is an **open
  picker**: it makes the current account of every enabled provider eligible for the automatic
  refresh at the active cadence, also without any Session (see Automatic account limits refresh).
  Authorization is the catalogue read's for the same start, and the values require
  `session.view-provider-limits` at that start's scope (`{projectId}`, or `{projectId, specId}`),
  else every reading is `NOT_AUTHORIZED` without values, times or window IDs.
- **Check of a limit.** The owner's check ([API](../../reference/api/session-telemetry.md#check-of-a-limit)) joins or starts the account's one read below, under the same cooldown. What the provider says about usage beyond the plan (`extraUsage`) is part of that answer only: it is not stored and changes no reading. The owner's permission is one row per provider and account (`provider_limit_permissions`) with when it was given, which names it, and the reset it ends at; the account's next stop by a limit or the owner's withdrawal deletes it. It ends no recorded stop: it marks those from before it (`limitAllowedAt` of the stopped Turn), and a marked stop holds nothing while a permission is in force. Without one it holds again until its reset, unless a reading with room ended it meanwhile. A completed Turn that started since the mark does not end it, because it may have run on bought usage.
- **Which Sessions see it.** A Session reads the windows of its provider and the provider's current account. A Session that never ran a native Turn (no account binding yet) shows the current account's limits; a Session bound to another account than the current one shows none (unavailable), never another account's data. An account switch therefore never shows the old account's windows under the new one.
- **Known behaviour: never-run Sessions follow the live account.** Their projection uses the provider's current account at read time, so an account switch outside the Runtime changes what they show at their next read without a `telemetry` event of its own.
- **Fan-out.** When readers would see a change (a window value changes, or a stale or absent reading turns fresh), the same transaction schedules a deferred telemetry publication (the 500 ms outbox below) for every non-archived Session of the provider bound to that account or not bound yet, across the whole Runtime store (active, idle or settled Sessions). A failed automatic read that newly explains a stale or absent reading is such a change too. A newer observation of the same values renews freshness and the expiry; it is published only when the reading's observation time moved at least **30 seconds** (`LIMITS_RENEWAL_PUBLISH_MS`) since readers were last told, so an open view's observation time lags by at most 30 seconds and never reaches its stale time while the reading is fresh, without a publication per native event. The last told time is kept in the Worker's memory: after a restart the first renewal of an account is published once. An archived Session reads the current state when it is opened. Each publication is a new telemetry `revision` and a durable `telemetry` event; it is not Session activity and never moves the Session's `updatedAt` or list position. Authorization still applies per Session at read time.
- **Timing is visible without the limits grant.** A viewer without `session.view-provider-limits` never receives limit values, but sees the telemetry revision and `telemetry` events move when the account's limits change or expire.

### Context gauges

- Current context describes the last native generation, not lifetime tokens. Observe occupied or capacity (at least one); percentage requires both for the same model, context and instant.
- Breakdown kinds must be distinct/disjoint, with sum no greater than occupancy; remainder requires compatible native measurements.
- Compaction/model/account changes retire the gauge but preserve Session totals. Never infer content from transcript bytes or invent missing categories.

## Refresh, events and freshness

- GET emits `revision` and an Auth-derived opaque `accessRevision`, plus Session
  `eventSeq`. The strong ETag is over the **authorized projected snapshot**, including
  access generation and freshness/refresh state, with
  `Cache-Control: private, no-cache`. Authorization runs before handling
  `If-None-Match` or returning 304. A change in Session policy invalidates validators;
  the client discards sensitive cached groups when `accessRevision` changes. This is a
  deliberate exception to other Session endpoints' `no-store` policy.

### SSE invalidation and outbox

- **Events:** Session SSE carries `telemetry` invalidations, never raw account data. Bootstrap Snapshot, replay after `eventSeq` and reuse the existing stream per Session.
- **UI:** coalesce to at most two GETs/second per mounted Session; discard stale revisions/access generations. Gaps and `resync-required` require a fresh bootstrap.
- **Durability:** publish through committed SQLite outbox. Worker batches updates within 500 ms per Session; terminal Turns, explicit refresh and credential fencing publish promptly. Outbox survives restart. SSE subscription never invokes providers (an open view only shortens the automatic refresh interval, below).

### Expiry and account fencing

- Context observations expire within 60 seconds and account limits within **5 minutes** (`LIMITS_FRESH_MS`, the active refresh interval), including after terminal Turn/restart; a reading always shows its real observation time. Settled usage/cost has no TTL but retains coverage status. An account reading is observed at, and turns stale with, its oldest window.
- `staleAt` marks stale on GET without writes and invalidates subscribers; reads stay correct even without subscribers. The context gauge is invalidated by its Session's watcher; account limits by a durable expiry of the account reading, which publishes to every Session of the account like any other change, also after a restart.
- An account changed outside Runtime is detected at the next identity check, not by GET. Old data ages to stale, never claims the new identity.
- Fence native producer samples by invocation, native context, account and credential generation.

## Explicit refresh and capabilities

- Refresh requires `session.manage` at the store-derived Session scope, and
  account limits additionally require `session.view-provider-limits`.
  Read `session.view` permits stored usage/cost/context; when the limits grant
  is missing, return `limits` as unavailable `NOT_AUTHORIZED` with
  **no** amounts, timestamps or window IDs. A principal may read known limits
  while `refreshable:false`; reading does not require Manage.

### Refresh admission and deduplication

- **Request:** a distinct, nonempty subset of four groups, maximum body 4 KiB. Unsupported groups return `422 CAPABILITY_UNSUPPORTED`; unauthorized return 403. Never silently drop a selection.
- **Admission:** `refreshable` is advisory; recheck at execution. `202` confirms scheduling, not a new observation. No polling resource exists.
- **Idempotency:** equal actor/Session/body/`requestId` replays for 24 hours; changed body returns `409 IDEMPOTENCY_CONFLICT`. Coalesce native reads across callers without exposing their IDs.

### Scheduler and cooldown

- Only **account-scoped limits refresh** currently runs. Do not advertise context refresh without native-context affinity.
- Provider/account cooldown is 30 seconds across credential renewal. A request within it starts no native read. When a successful read of the account ran within the cooldown, it is accepted (`202`): it joins the read of its binding, or settles at once after a credential renewal, and the Session shows the account's shared limits. A failed read shares nothing: within its cooldown a request gets `429` with `Retry-After`, as does a request exceeding refresh capacity. At most one native read per binding runs, for up to 10 seconds. Cached GET never waits.
- A refresh result updates the shared account limits (and so every Session of the account); a failed refresh concerns only the requesting Session: when the shared reading is stale (or absent) it explains it with `REFRESH_FAILED`, never turning a fresh shared reading stale, until a later account observation supersedes it.
- Explicit and automatic reads share one read per binding: either joins the other's running read, and both respect the account cooldown.

- Refresh must not send prompts, replay/resume Turns, edit workspaces, change models or repair authentication.
- Project visibility and refreshability independently. Permission changes re-project data and revoke SSE access; absent limits permission must not leak account windows through other groups.

### Automatic account limits refresh

The Runtime refreshes account limits itself, once per provider account, never per Session (`lifecycle/limits-refresh.ts`, run by the telemetry service of the Session coordinator). Each Runtime does this for its own Session store: separate Runtimes (one per workspace store) using the same provider account each read it on their own schedule.

- **Eligibility.** Only the provider's current account (the driver's `contextScope`), of a driver that is `ready` and offers an automatic limits read, and only while a non-archived Session of the provider could show it (one bound to that account or not bound yet, the fan-out set above) or an agent picker is open. An open picker is a lease of **2 minutes** (`LIMITS_PICKER_LEASE_MS`) per enabled provider, renewed by every limits read of a caller who sees the values (kept in memory, at most one per provider); a picker open in the UI reads the limits at least every minute, and a closed one stops counting on its own when its lease ends. A newly open picker plans again within a second, so an account without a reading is read promptly, under the same cooldown, backoff and capacity; the picker read itself never starts a provider process. An account no Session or open picker could show, a switched-away account and a provider without a read are never read.
- **Cadence.** An account with an **active viewer** (such a Session is open in a telemetry view, that is has a live telemetry subscriber, or runs a Turn, or an agent picker is open) is read **5 minutes** after its reading's oldest window was observed and after its last completed read (`LIMITS_REFRESH_ACTIVE_INTERVAL_MS`); one whose eligible Sessions are all idle every **15 minutes** (`LIMITS_REFRESH_IDLE_INTERVAL_MS`). Counting from the last completed read (one that observed the account or found no reading now; kept in memory) holds the cadence when a read never updates some window, for example a Claude answer that keeps omitting `seven_day`: that window keeps its real, stale observation time and is not read again at every cooldown. Native events that keep every window fresh suppress the periodic read. An open view only selects the shorter interval: it never starts a read by itself, and the read it makes due runs at the next plan (within a minute).
- **Claude windows during a Turn.** A Claude `rate_limit_event` renews only the window it reports (usually `five_hour`); the reading is as old as its oldest window, so while `seven_day` is not reported, `get_usage` still runs every 5 minutes during active use. This is intended: it keeps `seven_day` fresh.
- **Reset.** After a window's native reset time a read is due at **+10 s, +40 s, +100 s and +220 s** (`LIMITS_RESET_READ_OFFSETS_MS`), each only while neither the window's observation nor the last attempt is after that offset, whatever the cadence: a reset read that found no reading (or failed, after its backoff) moves on to the next retry rather than waiting a cadence interval. Windows or Sessions due together make one read. A provider that has not updated the window yet still reports the old reset time, which keeps the next offset due; after the last offset only the periodic read remains. A reset never sets usage to zero: only what the provider reports is stored.
- **Restart-safe.** Due times derive from the stored account reading. The failure backoff and deferrals are kept in memory, so a restart may read an account once sooner.
- **Bounds.** At least **30 seconds** between the starts of two reads of one account (the explicit refresh cooldown), at most one read per account and eight in all, each bounded by **10 seconds**. After a failed read the next waits **1, 2, 4, ... minutes, at most 30** (`LIMITS_REFRESH_BACKOFF_MS`). A read that observed nothing without failing (the provider has no reading now, or the planned account is no longer the checked one) also starts a cadence interval.
- **Lifecycle.** Planning starts **30 seconds** after the Runtime (provider discovery runs its probes then), runs again at least every minute and after each read, survives a failed plan, and stops with the Runtime: its timer is cleared, plans in progress are awaited and in-flight reads are aborted (their processes stopped) and awaited.
- **Binding and credentials.** A read is fenced by the binding (account and credential generation) of the provider's last successful check, kept in memory, and runs with that check's installation without inspecting it again. Exactly **one** full inspection of the account follows each read, before publication: the same installation inspection discovery runs (Claude: the CLI's configuration and credentials files, hashed into an account scope and a login fingerprint, never sent anywhere; Codex: its login, copied as today into the Runtime's private Codex home; Antigravity: its executable and its Windows keyring login, hashed the same way). A changed binding writes nothing and fails nothing; the next plan reads with the renewed check. When only Claude's login changed (Claude Code rotated its access token), that inspection renews the check (a new probe, as a Turn start would) instead of failing every read until then. When only Antigravity's access token changed (same account and installation), the inspection renews the checked binding without a probe, as the cached check of a Turn start accepts it.
- **Result.** A read is one shared operation for every refresh that joins it, explicit or automatic: it succeeds only when its observation was verified (the one inspection) and written to the account's shared limits. A changed binding or a failed write fails it for every joiner and counts as a failed read for the account cooldown. The observation is stamped when the read was requested, under the ordering and watermark rules above (Codex: a full snapshot; Claude and Antigravity: an update of the windows they report). A failed read keeps the last observation and marks the account's stale (or absent) reading `REFRESH_FAILED` until a later observation supersedes it. A provider answering with no reading now (Claude's `rate_limits: null`, an Antigravity answer without a window) records nothing: no failure, no `REFRESH_FAILED`, no publication.
- **No side effects.** A read starts no Turn and sends no prompt (no model tokens), calls no provider endpoint itself (the provider's own CLI or app-server does), and writes nothing in the project, workspace or Session history: it runs the provider's own read-only mechanism (see Provider coverage). The provider may maintain its own login while it runs (Claude Code treats an access token within five minutes of its expiry as expired and renews it; not verified for `get_usage`).

## Persistence, migration and supported sources

- All canonical counters, shared account limits, outbox and freshness are
  coordinated by the existing SQLite Session owner, the only writer; no
  provider integration keeps a second copy.
  Reject overflows, invalid timestamps, impossible token breakdowns and
  unrepresentable native cost; a snapshot is limited to **32 KiB UTF-8**.

### Migration and legacy records

- A safe `migration.status` can report running/completed/failed; it cannot
  expose SQLite paths, messages or repair instructions. An interrupted
  migration restarts from the durable checkpoint and batches at most
  **100** old normalized Turn summaries; no transcript scan. Old usage
  without coverage is partial; pre-telemetry records may show
  `BASELINE_MISSING`. New/empty Sessions start with a complete baseline.
  Interrupted refresh becomes failed/idle, never automatically replays a
  provider operation.

### Provider coverage

- Supported observations remain provider-specific and **must be verified
  against current adapters and fixtures** before promising a field:
  Claude captures native Turn tokens/cache and native limit windows, and
  reads account limits with the experimental `get_usage` request (below);
  Codex captures cumulative tokens/current context, native rolling
  account-limit updates and explicit read-only account limits; Antigravity
  captures cumulative/reasoning/cache-read counters and reads its plan's
  model-group windows (5-hour and weekly) with `agy usage --json` (CLI
  1.5.22 and later, below). Any unsupported money/context value remains
  unavailable.
- **Read-only limit sources.** Codex runs a separate app-server for
  `account/rateLimits/read` (no thread). Claude runs a separate stream-json
  process initialized without a prompt and asks the experimental `get_usage`
  control request (the Agent SDK's
  `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`) with
  `skip_behaviors` (no scan of local transcripts). Its `five_hour` and
  `seven_day` rows map to the windows of `rate_limit_event`, so both sources
  update one account window; model-scoped and other rows are ignored. The
  request is experimental and probed by asking: an error answer (an older
  CLI, or "not supported in this context") or an answer of another shape
  makes the read unavailable (`limits.refreshable:false`) for that
  installation until it changes, and the last observation is kept, turning
  stale; it is never a provider or Session failure. Any other error answer
  (network, server, rate limit) and an unknown process outcome are failed
  reads with backoff; `rate_limits: null` is no reading now, not a failure.
  Native `rate_limit_event`s stay an independent source.
  Antigravity, which has no native limit event, runs its CLI's own
  `agy usage --json` in a disposable private profile from an empty folder
  ([Antigravity provider](../../reference/providers/antigravity-provider.md#account-limits)):
  only a checked executable of version 1.5.22 or later is asked (one last
  checked as older has no `limits` group; an unchecked Antigravity keeps it,
  `NOT_OBSERVED`). Each bucket of the structured answer is
  a model-group window (`scope: 'model'`, `modelGroup`) of used percentage
  (100 minus the remaining fraction, exact decimal); an epoch reset time means no reset known. The answer is a
  window update like `get_usage` (an omitted bucket is unknown, not gone). A
  non-zero exit, a status other than `SUCCESS` or an answer over 256 KiB is
  a failed read; an answer that is not JSON, has another shape or reports a
  conversation or a Turn makes the read unavailable for that executable until
  it changes or the Runtime restarts. Stored windows stay visible, stale, in
  a Session and in the agent picker alike: both reads share one projection.
- **Measured cost on Windows** (one read, the process included): Claude Code
  2.1.312 answered initialize after about 0.4 s and `get_usage` 0.1-0.3 s
  later, and exited after 1.1-1.4 s; no transcript or history was written and
  the answer reported no session cost or model usage. Codex 0.167 answered
  initialize after 0.6-0.9 s and its account requests after 2.8-3.2 s in all,
  most of it network. Antigravity CLI 1.5.25 answered `agy usage --json` and
  exited after 2.1-2.4 s in a fresh private profile, with no conversation,
  no Turn and zero token counters.
  The [provider roadmap](../../ideas/specflow-runtime/provider-migration-plan.md)
  is not implemented contract coverage.
- Verification should include partial accounting and restart, provenance,
  account change/late samples, compaction, 403 vs 304 isolation,
  idempotent/coalesced/cooldown refresh, shared limits across Sessions and
  accounts, SSE replay/race and expiry, and slow
  readers. Subscribers never start a provider call: only the automatic
  refresh reads a provider, planned from the account's stored state, and an
  open view only selects its shorter interval.
