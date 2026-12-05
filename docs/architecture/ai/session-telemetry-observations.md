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
- Do not sum unrelated windows or percentages, derive remaining/subscription balance from Session usage, or expose secret account identity. Share the provider cache internally, fenced by account/credential generation.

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
- **Durability:** publish through committed SQLite outbox. Worker batches updates within 500 ms per Session; terminal Turns, explicit refresh and credential fencing publish promptly. Outbox survives restart. SSE subscription never invokes providers.

### Expiry and account fencing

- Account and context observations expire within 60 seconds, including after terminal Turn/restart. Settled usage/cost has no TTL but retains coverage status.
- `staleAt` marks stale on GET without writes and invalidates subscribers; reads stay correct even without subscribers.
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
- Provider/account cooldown is 30 seconds across credential renewal; exceeding it returns `429` with `Retry-After`. At most one native read per binding runs, for up to 10 seconds. Cached GET never waits.
- Refresh must not send prompts, replay/resume Turns, edit workspaces, change models or repair authentication.
- Project visibility and refreshability independently. Permission changes re-project data and revoke SSE access; absent limits permission must not leak account windows through other groups.

## Persistence, migration and supported sources

- All canonical counters, outbox and freshness are coordinated by the
  existing SQLite Session owner. Shared provider-limit cache belongs to
  provider integration, not a second Session lifecycle/ledger writer.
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
  Claude captures native Turn tokens/cache and native limit windows;
  Codex captures cumulative tokens/current context and explicit read-only
  account limits; Antigravity captures cumulative/reasoning/cache-read
  counters. Any unsupported money/context value remains unavailable.
  The [provider roadmap](../../ideas/specflow-runtime/provider-migration-plan.md)
  is not implemented contract coverage.
- Verification should include partial accounting and restart, provenance,
  account change/late samples, compaction, 403 vs 304 isolation,
  idempotent/coalesced/429 refresh, SSE replay/race and expiry, and slow
  readers. Idle subscribers must not induce native provider calls.
