---
id: reference.api.session-telemetry
type: reference
title: Session telemetry HTTP and live update contract
status: current
scope: specflow
areas: [ai, runtime, server, security, ui]
tags: [sessions, telemetry, usage, cost, limits, context, sse]
read_when:
  - designing provider telemetry producers and Session telemetry readers
  - implementing live UI consumption of token usage, costs, limits and context size
summary: >
  Bounded Session telemetry snapshot, explicit refresh and existing-stream
  invalidation contract, with provider provenance, freshness and partial availability.
related:
  - reference.api.sessions
  - reference.protocols.session-provider-driver
  - ideas.specflow-runtime.provider-migration-plan
---

# Session telemetry API

Telemetry is available through two operations:

| Operation                                          | Purpose                                                    |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `GET /api/sessions/{sessionId}/telemetry`          | Read stored usage, cost, limit and context observations    |
| `POST /api/sessions/{sessionId}/telemetry/refresh` | Request a supported native refresh without starting a Turn |

Each reading reports availability, freshness, provenance and coverage independently.
Missing measurements are not zero. Refresh can report that a group is unavailable or
unsupported; it does not grant access to provider account limits.

Account limits belong to the provider account: every Session of the provider's current
account reads the same latest windows (a Session bound to another account reads none), and a
change publishes a `telemetry` event to each non-archived one. A refresh within the account
cooldown starts no new native read: after a successful read it is accepted and shows the shared
limits; after a failed one it returns `429` with `Retry-After`. The Runtime also refreshes the
limits of an account its Sessions could show by itself, once per account: without fresh native
events about every 5 minutes while one of those Sessions is open or runs a Turn, every 15 minutes
otherwise, and shortly after a known window reset; a reading renewed with unchanged values is
published at most every 30 seconds.

The same shared reading of each enabled provider's current account is readable without a Session,
for choosing an agent: `GET /api/session-providers/limits` (OpenAPI tag `Session Providers`). It is
authorized like the provider catalogue read for the same start, redacts the values to
`NOT_AUTHORIZED` without `session.view-provider-limits` at that start's scope, reads stored state
only. A read by a caller who sees the values counts as an open picker for 2 minutes: the Runtime
then refreshes those providers' current accounts at the active cadence (5 minutes), also without a
Session, and reads an account without a reading promptly. A picker reads at least every minute
while open.

### Check of a limit

`POST /api/session-providers/{providerId}/limits/check` reads the provider's limits now, for an owner
who bought more usage or whose limit was reset; within the cooldown it uses the last reading. It starts
no Turn. The answer is `clear` (nothing holds the agent and no limit is used up), `limit` (still used
up, with `extraUsage` `on`, `off` or `unknown` as the provider reports it, and `until`), `allowed`, or
`unchecked` (the provider gave no reading; nothing changed). `POST .../limits/allow` checks again and,
unless the limit is clear, extra usage is `off`, the reset is not known or a limit stopped a Turn of the
account meanwhile, allows starts until the reset
([ADR 0030](../../architecture/decisions/0030-session-policy-and-session-groups.md), decision 9). The
limits read then carries `allowed: {at, until}` for that provider. The permission covers the whole provider
account, not one Session.

`POST .../limits/withdraw` with `{allowedAt}`, the `at` that was read, takes the permission back before the
reset and answers 204. The limit then holds as if it had never been allowed. It stops no running Turn and
asks no provider. A permission that is already gone changes nothing, and a newer one stays.

All three are authorized like the catalogue read of the same start and require
`session.view-provider-limits`. The Demo Runtime serves none of them.

The request and response schemas, bounds, ETags, errors and authorization requirements
are in [OpenAPI](openapi.md), tag `Session Telemetry`.

## Live updates and refresh

Telemetry updates are delivered through the existing
[`GET /api/sessions/{sessionId}/events`](sessions.md#event-stream) stream.
For refresh admission, aggregation, staleness, persistence and provider coverage,
see [Session telemetry accounting](../../architecture/ai/session-telemetry-observations.md).
For provider-specific capabilities see
[Session provider driver](../protocols/session-provider-driver.md).
