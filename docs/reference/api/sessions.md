---
id: reference.api.sessions
type: reference
title: Managed Sessions HTTP and read-model contract
status: current
scope: specflow
areas: [ai, runtime, server, security, ui]
tags: [sessions, pagination, tail, streaming, idempotency]
read_when:
  - implementing Session schemas, HTTP or UI clients
  - implementing tail/history cursors and replay
  - listing Sessions, reading a Session's association or starting a Session from a Specification
summary: >
  Implementation contract for independent Session commands, bounded snapshots,
  conversation and Work paging, content ranges, scoped authorization and SSE resync, plus the
  Session list, the association read and the composed create from a Specification.
related:
  - ideas.specflow-runtime.session-association
  - architecture.runtime.authorization
  - architecture.ai.session-storage-and-lifecycle
  - architecture.ai.canonical-session-turn-work
  - reference.protocols.session-provider-driver
  - reference.providers.compatibility
---

# Managed Sessions API

Use the [OpenAPI Session operations](openapi.md) for exact parameters, request bodies,
responses and refusal codes. Session resources have their own lifecycle; a Session
can optionally be associated with a Specification.

## Session list

`GET /api/sessions` returns an authorized, bounded list, with signed cursors and optional
scope filters. `order=created` (the default) lists newest created first; `order=activity` lists by
each item's `lastActivityAt`, most recent first, ties newest created first. `lastActivityAt` moves
on a Turn, a conversation entry, an interaction and a tool work item, never on rename, archive,
unarchive or telemetry, and never decreases. Both orders page by keyset with a cursor bound to the
filter and the order (a cursor of another order or filter: `400 SESSION_CURSOR_INVALID`). Paging by
activity follows a moving key: a Session that becomes active while a client pages moves above the
first page, is not repeated on later pages, and shows when the list is read again from its first
page. Use `POST /api/sessions` to create a standalone Session and
`POST /api/specs/{specId}/sessions` to create one associated with a Specification.

See [Session association and list rules](../../architecture/ai/session-association-and-list.md)
for visibility, association and list pagination.

## Association read

`GET /api/sessions/{sessionId}/association` returns the Session's Specification and
Task association, subject to independent authorization for the referenced resources.
Associations are not reassigned through this endpoint.

## Commands and lifecycle

`GET /api/sessions/{sessionId}` reads the bounded snapshot. The same resource has
`rename`, `archive`, `unarchive` and `DELETE` operations.
`POST /api/sessions/{sessionId}/turns` starts a Turn;
`.../turns/{turnId}/cancel` and `.../turns/{turnId}/reconcile` handle cancellation
and uncertain outcomes. Questions and permissions use
`POST /api/sessions/{sessionId}/interactions/{interactionId}/respond`.

A question interaction may include up to three `additionalQuestions` after the first question.
Submit the first `answer` and any `additionalAnswers` in the same order with one requestId.
The Runtime rejects incomplete sets. The Work read model records the first answered question in
`question` and the remaining bounded question and answer summaries in `additionalQuestions`.

See [Session commands and lifecycle](../../architecture/ai/session-commands.md)
for idempotency, recovery, ownership and allowed state changes.

## Bounded history and Work

`GET /api/sessions/{sessionId}/history` pages older conversation entries.
`GET /api/sessions/{sessionId}/content/{contentId}` returns bounded content ranges,
and `GET /api/sessions/{sessionId}/turns/{turnId}/work` pages Turn work items.
Cursors are scoped and expiring; they are not authorization grants.

## Work digest

`GET /api/sessions/{sessionId}/work/{workId}/actions` pages recorded ToolActions.
Work aggregates and counts are not inferred from a single page. `counts.notices` is the part of
`counts.byKind.commentary` SpecFlow wrote itself (an automatic approval, a relayed error), so a
client tells it from the agent's progress notes; it is absent for Turns counted before it existed.
An interaction Work carries `interaction` (`permission` or `question`), so a client never
infers the kind from a title. A step brief's request `origin` names its agent archetype (`archetype`) and the hand-off's step and
result by the workflow definition (`handoff.from.title`, `handoff.label`). For cursor, content and
ToolAction semantics, see
[Session history, Work and content](../../architecture/ai/session-history-and-events.md).

## Artifacts

An artifact is HTML, a diagram, an image or a document an agent published in a Turn. It has numbered
versions that never change. A Session shows what its agent published and what an answer of it refers to
(`![Title](artifact:<artifactId>@<version>)` on a line of its own).

| Route                                                                             | Answer                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /api/sessions/{sessionId}/artifacts`                                         | The artifacts of the Session by their latest version, newest first, at most 200 |
| `GET /api/sessions/{sessionId}/artifacts/{artifactId}/versions/{version}`         | One version, the times of all versions, and `text` for Mermaid and Markdown     |
| `GET /api/sessions/{sessionId}/artifacts/{artifactId}/versions/{version}/content` | The bytes of the version; an image has no `text` and is read here               |
| `GET /api/sessions/{sessionId}/artifacts/{artifactId}/versions/{version}/export`  | An HTML version as a file to download; any other type answers `404`             |

- Every route needs `session.view` of the Session in the path. That is enough for every artifact the
  Session shows, and for no other: one it does not show gets the same `404 SESSION_RESOURCE_NOT_FOUND`
  as one that does not exist.
- `sourceSession` (the Session that published the artifact first) and `otherSessions.title` are of
  Sessions the caller may view too. `otherSessions.count` counts all other Sessions that show it.
- Content of any other type than HTML has a media type of a fixed list, `X-Content-Type-Options: nosniff`, a
  `Content-Security-Policy` with `sandbox` and no script, and `Cross-Origin-Resource-Policy:
same-origin`. Its `ETag` is the digest of the bytes, with `Cache-Control: private, no-cache`, so
  each read is authorized again and may answer `304`.
- HTML has no `text` either. Its content is one document for a sandboxed frame of the application: a
  short script of the Runtime, the style file and the content, with the pictures it uses as data and
  `Content-Security-Policy: sandbox allow-scripts allow-forms; default-src 'none'; …`,
  `Connection-Allowlist: ()`, `Referrer-Policy: no-referrer` and `Vary: Accept-Encoding, Sec-Fetch-Dest`.
  A request whose `Sec-Fetch-Dest` is present and not `iframe` gets `403` with the plain text "Open this
  preview in SpecFlow.". Over plain HTTP a browser sends no such header; the script then stops a page that
  has no parent. Its messages to the application are in `@nevo/specflow-contracts/sessions`
  (`parseArtifactFrameMessage`), and none starts an operation.
- An export is an attachment that works without SpecFlow. A file has no headers, so it isolates the
  content less ([ADR 0043](../../architecture/decisions/0043-session-artifacts.md)).
- An artifact becomes a file of the project only when an agent hands it over with its finish
  ([agent step execution](../../architecture/runtime/agent-step-execution.md)); no route here does it. The
  document then names the version in its `origin` ([documents](specification-documents.md#browse-and-read)).
- `credit` of a version is there for a photograph from a photo service: `source`, `page`, `author`, `licence`
  and `licencePage`.
- The event `artifacts` (`{artifactId}`) says to read the list again: the Session published a version
  or an answer began to show an artifact. A new version published in another Session sends no event
  here.
- The demo lists no artifacts.

## Event stream

`GET /api/sessions/{sessionId}/events` streams committed Session updates and
invalidation signals as SSE. Clients must resynchronize from a snapshot after a replay gap.
See [event stream rules](../../architecture/ai/session-history-and-events.md#event-stream).

## Provider catalogue

`GET /api/session-providers` describes currently available providers, models and modes.
Selection remains subject to admission checks when starting execution.
`GET /api/session-providers/limits` reads each enabled provider's shared account limits for the
same start, without a Session, and two commands check a used-up limit and allow starts in spite of it
([Session telemetry](session-telemetry.md#check-of-a-limit)).
For capability scopes and provider discovery, see
[Session authorization and providers](../../architecture/ai/session-admission-and-providers.md).

## Demo Runtime (read-only managed Sessions)

Demo Sessions are in-memory and do not execute native provider Turns. The shared read routes
expose their managed projections; unavailable mutations must not simulate successful execution.

Session telemetry uses [two additional operations](session-telemetry.md).
