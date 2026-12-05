# Remove the `/api/demo/**` transport and the demo contracts

Batch E, Runtime and contracts. Source: `backend.md` sections 5–7, `architecture.md` sections 5 and 6, overview constraints and acceptance criteria 1, 2, 5, 6, 7 and 9, D3.

## Scope

- **Routes.** Delete `features/specs/demo/endpoints.ts`, `operations.ts`, `operation-list.ts`, `create-target.ts` and `scenarios.ts`; `features/documents/demo/endpoints.ts`; `features/sessions/demo/endpoints.ts`, `managed-reads.ts` and the demo `DemoSessions` allocation; `demo/http.ts`; and `registerDemoRoutes`. Seed and showcase modules stay. Remove `onPathsChanged → sessions.refreshDocuments`.
- **Scenario seam (D3).** Remove the `x-demo-scenario` header, the `demoScenario` fields, `parseScenarios`, `DemoState.scenarioSeam`, `DemoStateOptions.fail`, `DEMO_INVALID_SCENARIO`, and `demoScenarios` in `RuntimeAppDependencies` and `RuntimeStartOptions`.
- **Workspace contract.** Remove `StartSessionAction.path` from `specs/workspace`. The demo workspace repository no longer sets it.
- **Demo contracts.** Delete `@nevo/specflow-contracts/demo` and its package export. Move the seed types still needed (`DemoCatalogue`, its provider fixtures) to `packages/specflow-runtime/src/features/demo-catalogue.ts`, unpublished. Retype the Runtime modules and tests that import the entry point today (`demo/catalogue.ts`, `demo/state.ts`, `features/documents/demo/operations.ts`, `features/sessions/demo/*`, `features/specs/demo/seed.ts`, and the demo tests under `test/specs` and `test/sessions`), or delete them with the routes they test.
- **OpenAPI.** Drop the `/api/demo/` exclusion in `server/openapi/operations.ts`.
- **Docs this removal makes false.** These pages describe code this Task deletes, so they change here and not in `docs-and-adr`:
  - delete `docs/reference/api/specification-creation-demo.md` (overview constraint: it goes with the last demo route), and remove the links and `related` references to it in `docs/reference/README.md`, `docs/reference/api/openapi.md`, `docs/reference/api/specification-documents.md` and `docs/product/specflow/specification-creation.md`;
  - `docs/reference/api/openapi.md` (around line 40): drop the statement that `/api/demo/**` routes are excluded, and say that both modes publish the same document;
  - `docs/engineering/shared/code-organization.md` (around line 190): remove the description of `demo/http.ts` registering `/api/demo/**`;
  - `docs/product/specflow/specification-creation.md` (around line 417): the Operations panel reads `GET /api/specs/operations` in both modes;
  - `docs/architecture/ai/session-admission-and-providers.md` (around line 132): drop the Sessions allocated by `POST /api/demo/specs/:specId/sessions`, because demo Sessions are created through `POST /api/specs/:specId/sessions`;
  - regenerate the documentation index.
- **Gates.** Add these tests:
  - a route census: no `/api/demo/` path in either mode, and the two modes' OpenAPI documents describe every converged route identically;
  - a no-side-effects test: a demo Runtime with spying Git, provider-launch and workspace-filesystem ports records no call across the dual-mode suite;
  - a restart test: demo writes are visible within one Runtime and gone in a fresh one, with the seed intact;
  - a scenario check: sending `x-demo-scenario` or `demoScenario` has no effect in either mode.

## Done when

- The census, no-side-effects, restart and scenario tests pass, and so do the dual-mode suites and every existing test.
- `grep -r "/api/demo"` over `packages/` and `docs/` finds nothing outside history (`docs/adr/`, `docs/ideas/`).
- `packages/specflow-contracts` exports no `Demo*` schema, and nothing in `packages/` (Runtime and UI alike) imports `@nevo/specflow-contracts/demo`.
- The docs check passes.
