# Serve demo Sessions through the shared Sessions features

Batch D, step 2. Source: `architecture.md` section 4, `backend.md` sections 2 and 4, D1, D5, D7 and D12.

## Scope

- **Composition.** The demo composes the Sessions feature with `{ kind: 'memory' }` storage, a Sessions config with `enabled: true` and every native provider off, one catalogue-only driver per demo provider fixture, and the `{ kind: 'no-effects' }` execution context.
- **Shared reads.** Remove `demoList`, `demoReads` and their branches in `features/sessions/http/routes.ts` and `feature.ts`. The managed reads, list, telemetry and the Session command routes are then served by the coordinator in demo too (`backend.md` section 2, Session rows).
- **Composed create and associations.** `createSessionAssociationsFeature` gets `sessions: sessionsFeature.runtime` in both modes, so `POST /api/specs/:specId/sessions` is registered for the demo. The demo keeps `createDemoAssociationTargets`. The association owner is `createStoreSessionAssociations(...)` in both modes, and the workspace `sessions` contribution is the shared one. Remove the demo `sessionReferences` overlay and `sessions/demo/contribution.ts`.
- **Seed (D7, D12).** Add `seedDemoSessions(store, catalogue)` in `features/sessions/demo/seed.ts`. It runs after the workflow seed and writes each seeded Session through store commands. Each command carries the in-process `at` time from `sessions-provider-free-runtime`, so the Sessions keep their catalogue times (`DEMO_SEEDED_AT` and the catalogue's offsets). For each seeded Session, in order:
  1. `create` with the catalogue's UUID as `sessionId`, its title, provider, model and association;
  2. `start` with `ids` (a fixed `turnId` and `invocationId` per Session) and the catalogue request as the Turn's input;
  3. `fact` with `driverSeq: 1` and `{ kind: 'outcome', outcome: 'completed' }`, which settles the Turn.

  No `dispatch-intent` is sent, so no invocation is dispatched. The result is finished history only: the request entry and one settled Turn, with no active Turn and no open interaction. If `start` needs more fields for a catalogue-only provider, the seed passes the provider-free values. A failing seed stops the start.
- **Catalogue.** Drop the Session-targeted `attention` signals and the `active` Session status from the demo catalogue. Keep the Task execution facts (`currentExecutions`).
- **Sessions suite.** Extend the dual-mode suite with Sessions. It covers every Session row of the `backend.md` section 2 table:
  - composed create `POST /api/specs/:specId/sessions`: success, replay, changed-input conflict, refusal precedence, unknown and cross-Specification ids, forbidden capability, body limit (`SESSION_PAYLOAD_TOO_LARGE`), and partial failure (a create refused after validation, for example by Specification verification, stores no Session and no association);
  - standalone create `POST /api/sessions`: a provider-free Session with no association, replay and conflict;
  - the managed reads of a created Session (snapshot, `history`, `events`, `telemetry`, the list and the association) and the provider catalogue;
  - rename, archive, unarchive and `DELETE /api/sessions/:sessionId`, with the same rules and codes as the project;
  - telemetry refresh, answered as for a driver without a telemetry binding;
  - Turn start and interaction respond refused with `PROVIDER_UNAVAILABLE`, with nothing recorded;
  - cancel and reconcile on a Session without an active Turn, answered with the store's own codes.

  For the provider-free answers, the project runs of the suite compose the same catalogue-only driver through the test `driver` override. The comparison is then driver against driver, not demo against a real provider.

## Transitional gap until `sessions-ui-project-start`

Until `sessions-ui-project-start` lands, the UI still starts demo Sessions through `/api/demo/specs/:specId/sessions` (via `startSession.path`). That route keeps its own in-memory `DemoSessions`, and `GET /api/demo/specs/:specId/sessions/:sessionId` still opens what it allocated. Once `demoList`, `demoReads` and the references overlay are gone, those Sessions no longer appear in `GET /api/sessions` or in Specification associations. The seeded Sessions and Sessions created through the composed route do appear. This gap is accepted inside batch D. `sessions-ui-project-start` closes it and depends directly on this Task, and batch D is not finished until both have landed.

## Not in this Task

- The UI switch (`sessions-ui-project-start`).
- Deleting `/api/demo/specs/:specId/sessions`, `GET /api/demo/specs/:specId/sessions/:sessionId`, `managed-reads.ts` and the `startSession.path` override (`remove-demo-transport`).

## Done when

- The dual-mode Sessions suite passes. In demo, a created Session has `readiness: 'unavailable'`, `capabilities.start: false`, `unavailable` telemetry, and no prompt, response or Turn.
- The seeded Sessions read through `GET /api/sessions` and the managed reads as finished history, at their catalogue times. None of them shows a running Turn, an open question or an attention signal.
- A fresh demo Runtime has only the seeded Sessions (restart test).
- The project Sessions and association tests pass without modification.
