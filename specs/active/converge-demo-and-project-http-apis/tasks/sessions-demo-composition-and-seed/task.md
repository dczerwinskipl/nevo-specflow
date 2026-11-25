# Serve demo Sessions through the shared Sessions features

Batch D, step 2. Source: `architecture.md` section 4, `backend.md` sections 2 and 4, D1, D5, D7 and D12.

## Scope

- **Composition.** The demo composes the Sessions feature with `{ kind: 'memory' }` storage, a Sessions config with `enabled: true` and every native provider off, one catalogue-only driver per demo provider fixture, and the `{ kind: 'no-effects' }` execution context.
- **Shared reads.** Remove `demoList`, `demoReads` and their branches in `features/sessions/http/routes.ts` and `feature.ts`. The managed reads, list, telemetry and the Session command routes are then served by the coordinator in demo too (`backend.md` section 2, Session rows).
- **Composed create and associations.** `createSessionAssociationsFeature` gets `sessions: sessionsFeature.runtime` in both modes, so `POST /api/specs/:specId/sessions` is registered for the demo. The demo keeps `createDemoAssociationTargets`. The association owner is `createStoreSessionAssociations(...)` in both modes, and the workspace `sessions` contribution is the shared one. Remove the demo `sessionReferences` overlay and `sessions/demo/contribution.ts`.
- **Seed (D7, D12).** Add `seedDemoSessions(store, catalogue)` in `features/sessions/demo/seed.ts`. It runs after the workflow seed and writes each seeded Session through store commands, using the seed clock so the Sessions keep their catalogue times. Each Session is finished history only: the catalogue's UUID, title, provider, model and association, and its request in one settled Turn, with no active Turn and no open interaction. A failing seed stops the start.
- **Catalogue.** Drop the Session-targeted `attention` signals and the `active` Session status from the demo catalogue. Keep the Task execution facts (`currentExecutions`).
- Extend the dual-mode suite with Sessions: composed create (success, replay, changed-input conflict, refusal precedence, unknown and cross-Specification ids, forbidden capability), the managed reads of a created Session, Turn start refused with `PROVIDER_UNAVAILABLE` and nothing recorded, and the provider catalogue.

## Not in this Task

- The UI switch (`sessions-ui-project-start`).
- Deleting `/api/demo/specs/:specId/sessions`, `GET /api/demo/specs/:specId/sessions/:sessionId`, `managed-reads.ts` and the `startSession.path` override (`remove-demo-transport`). The demo start route may keep its own in-memory Sessions until then.

## Done when

- The dual-mode Sessions suite passes. In demo, a created Session has `readiness: 'unavailable'`, `capabilities.start: false`, `unavailable` telemetry, and no prompt, response or Turn.
- The seeded Sessions read through `GET /api/sessions` and the managed reads as finished history, at their catalogue times. None of them shows a running Turn, an open question or an attention signal.
- A fresh demo Runtime has only the seeded Sessions (restart test).
- The project Sessions and association tests pass without modification.
