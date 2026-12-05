# Serve demo Sessions through the shared Sessions features

Batch D, step 2. Source: `architecture.md` section 4, `backend.md` sections 2 and 4, D1, D5, D7 and D12.

## Scope

- **Composition.** The demo composes the Sessions feature with `{ kind: 'memory' }` storage, a Sessions config with `enabled: true` and every native provider off, one catalogue-only driver per demo provider fixture, and the `{ kind: 'no-effects' }` execution context.
- **Shared reads.** Remove `demoList`, `demoReads` and their branches in `features/sessions/http/routes.ts` and `feature.ts`. The managed reads, list, telemetry and the Session command routes are then served by the coordinator in demo too (`backend.md` section 2, Session rows).
- **Composed create and associations.** `createSessionAssociationsFeature` gets `sessions: sessionsFeature.runtime` in both modes, so `POST /api/specs/:specId/sessions` is registered for the demo. The demo keeps `createDemoAssociationTargets`. The association owner is `createStoreSessionAssociations(...)` in both modes, and the workspace `sessions` contribution is the shared one. Remove the demo `sessionReferences` overlay and `sessions/demo/contribution.ts`.
- **Seed (D7, D12).** Add `seedDemoSessions(store, catalogue)` in `features/sessions/demo/seed.ts`. It runs after the workflow seed and writes each seeded Session through store commands. Each command carries the in-process `at` time from `sessions-provider-free-runtime`, so the Sessions keep their catalogue times (`DEMO_SEEDED_AT` and the catalogue's offsets). For each seeded Session, in order:
  1. `create` with the catalogue's UUID as `sessionId`, its title, provider, model and association;
  2. `start` with `ids` (a fixed `turnId` and `invocationId` per Session) and the catalogue request as the Turn's input;
  3. the facts that give the Session its catalogue state, with the store's own fact kinds: none for a running agent (the Turn stays active), an interaction request for an open question or permission request, `{ kind: 'outcome', outcome: 'failed' }` with its error for a failed Turn, or `{ kind: 'outcome', outcome: 'completed' }` for finished history. The implementer pins the exact fact kinds from the store protocol.

  No `dispatch-intent` is sent, so no invocation is dispatched and nothing advances the stored state (D7, owner 2026-11-26). If `start` needs more fields for a catalogue-only provider, the seed passes the provider-free values. A failing seed stops the start.
- **Catalogue.** Keep the Session-targeted `attention` signals and the `active` Session status in the demo catalogue: the stored state now backs them. Keep the Task execution facts (`currentExecutions`). A catalogue state the seed cannot write through store commands is reported as a gap, not faked.
- **Sessions suite.** Extend the dual-mode suite with Sessions. It covers every Session row of the `backend.md` section 2 table:
  - composed create `POST /api/specs/:specId/sessions`: success, replay, changed-input conflict, refusal precedence, unknown and cross-Specification ids, forbidden capability, body limit (`SESSION_PAYLOAD_TOO_LARGE`), and partial failure (a create refused after validation, for example by Specification verification, stores no Session and no association);
  - standalone create `POST /api/sessions`: a provider-free Session with no association, replay and conflict;
  - the managed reads of a created Session (snapshot, `history`, `events`, `telemetry`, the list and the association) and the provider catalogue;
  - rename, archive, unarchive and `DELETE /api/sessions/:sessionId`, with the same rules and codes as the project;
  - telemetry refresh, answered as for a driver without a telemetry binding;
  - Turn start and interaction respond refused with `PROVIDER_UNAVAILABLE`, with nothing recorded;
  - cancel and reconcile on a Session without an active Turn, answered with the store's own codes;
  - on a seeded Session with a running Turn or an open interaction: Turn start, respond and cancel refused with `PROVIDER_UNAVAILABLE`, with nothing recorded, and the stored state unchanged afterwards.

  For the provider-free answers, the project runs of the suite compose the same catalogue-only driver through the test `driver` override. The comparison is then driver against driver, not demo against a real provider.

## Transitional gap until `sessions-ui-project-start`

Until `sessions-ui-project-start` lands, the UI still starts demo Sessions through `/api/demo/specs/:specId/sessions` (via `startSession.path`). That route keeps its own in-memory `DemoSessions`, and `GET /api/demo/specs/:specId/sessions/:sessionId` still opens what it allocated. Once `demoList`, `demoReads` and the references overlay are gone, those Sessions no longer appear in `GET /api/sessions` or in Specification associations. The seeded Sessions and Sessions created through the composed route do appear. This gap is accepted inside batch D. `sessions-ui-project-start` closes it and depends directly on this Task, and batch D is not finished until both have landed.

## Not in this Task

- The UI switch (`sessions-ui-project-start`).
- Deleting `/api/demo/specs/:specId/sessions`, `GET /api/demo/specs/:specId/sessions/:sessionId`, `managed-reads.ts` and the `startSession.path` override (`remove-demo-transport`).

## Done when

- The dual-mode Sessions suite passes. In demo, a created Session has `readiness: 'unavailable'`, `capabilities.start: false`, `unavailable` telemetry, and no prompt, response or Turn.
- The seeded Sessions read through `GET /api/sessions` and the managed reads with their stored catalogue state (running agent, open questions and permission requests, errors, history), at their catalogue times, and the matching attention signals show. No demo action executes work or returns a success it did not achieve.
- A fresh demo Runtime has only the seeded Sessions (restart test).
- The project Sessions and association tests pass without modification.

## Owner acceptance notes (2026-11-26)

- **O11, stored state.** The seeded Sessions are stored state, not settled history. The demo is a full product demo through the same components and contracts as a project. It must not pretend to execute work or return a false success.
- **O14, no production-path effect.** Only this seed sets the in-process `at`. Project composition never does.
