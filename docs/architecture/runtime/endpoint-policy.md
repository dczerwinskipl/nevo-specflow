---
id: architecture.runtime.endpoint-policy
type: architecture
title: Runtime endpoint policy
status: current
scope: specflow
areas: [runtime, server, security]
tags: [http, rate-limit, endpoint-policy, fastify, typebox, validation]
read_when:
  - adding Runtime HTTP endpoints or expensive operations
  - declaring query, path or header values of a Runtime route
  - configuring shared request limits and Auth exceptions
summary: >
  Server-owned default source request budget, feature-owned stricter Auth limits,
  its project and local configuration, and truthful HTTP 429 responses; how a route declares
  values that arrive as text in the address or the headers.
related:
  - architecture.runtime.configuration
  - architecture.runtime.authorization
  - reference.api.task-reads
---

# Runtime endpoint policy

The Runtime composition root registers `@fastify/rate-limit` once, before feature routes.
All registered endpoints inherit a shared default source budget: **300 requests per 60 seconds**.
Adding a new Task, Document, Specs or other route does not require an explicit limiter call.
The default also covers Runtime metadata, Auth session/discovery reads and web application routes.

Auth owns stricter route policies for password login and OIDC start: **10 attempts per 60 seconds**
at each configured endpoint. Those route overrides use independent counters, so exhausting the
default resource budget does not consume or replace the login budget. Existing account-level
password throttling remains a separate protection.

## Ownership and configuration

Server composition owns the shared mechanism and default budget. Features own exceptions for
the cost/security of their operations through Fastify's supported `config.rateLimit` metadata.
An exception MUST have an explicit owner and reason; a new route MUST NOT silently disable
the default policy. Authorization remains mandatory and separate from request admission.
This policy does not define workflow or command permissions.

The default budget may be tuned in the project's `.nevo/config.yaml` (fragment); a value in
`.nevo/local/config.yaml` overrides it for that computer:

```yaml
runtime:
  server:
    rateLimit:
      max: 300
      timeWindowMs: 60000
```

Omitted values retain defaults. `max` is an integer 1–1,000,000; `timeWindowMs` is an integer
1–86,400,000. Boolean disable switches, unknown keys and non-finite values are rejected.
Tuning the default does not change Auth's stricter route overrides.

## Values in the address and the headers

A query, a path and a header carry only text, and the Runtime converts nothing
(`coerceTypes: false`): a body has to hold what its contract says. A route MUST therefore declare
these values as text, and its handler converts them:

| Value  | Schema                                                      | Handler                         |
| ------ | ----------------------------------------------------------- | ------------------------------- |
| Number | `Type.String({ pattern: '^[1-9][0-9]{0,14}$' })`            | `Number(request.query.attempt)` |
| Switch | `Type.Union([Type.Literal('true'), Type.Literal('false')])` | `request.query.all === 'true'`  |

The pattern holds the number's bounds, so that what the handler converts is exact. A number, an
integer or a boolean declared there refuses every request that names the value with 400. Do not loosen the
validation for one route: the same setting validates the bodies.

`request-schemas.http.test.ts` reads the schemas of every route the composed application registers
and fails on such a declaration, inside `anyOf`, `allOf`, an optional value and a `$ref` too. A test
that builds its own Fastify app MUST use the Runtime's options (`routeTestApp`, or
`RUNTIME_FASTIFY_OPTIONS`): the defaults of Fastify convert the values and hide the defect.

## Admission and response

Counters use the peer IP, with IPv6 addresses grouped by /64. Runtime does not trust arbitrary
forwarded headers as client identity. The limiter runs before route handlers and their readers.
Excess requests return **429** with `error: rate_limited`, `Retry-After`, rate-limit headers and
`Cache-Control: no-store`. A fresh configured window restores the budget.

Counters are bounded in-memory state (5,000 source keys per store) for one Runtime process.
They reset on restart and are not a distributed abuse-prevention service. Authentication,
authorization, bounded source reads and application capacity controls remain independent.

HTTP regressions cover cross-route shared budgets, automatic protection of a new route, reader
non-execution after rejection, source isolation, forwarded-header spoofing, Auth/default budget
separation and window renewal.
