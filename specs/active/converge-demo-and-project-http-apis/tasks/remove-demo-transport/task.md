# Remove the `/api/demo/**` transport and the demo contracts

Batch E, Runtime and contracts. Source: `backend.md` sections 5–7, `architecture.md` sections 5 and 6, overview constraints and acceptance criteria 1, 2, 5, 6 and 7, D3.

## Scope

- **Routes.** Delete `features/specs/demo/endpoints.ts`, `operations.ts`, `operation-list.ts`, `create-target.ts` and `scenarios.ts`; `features/documents/demo/endpoints.ts`; `features/sessions/demo/endpoints.ts`, `managed-reads.ts` and the demo `DemoSessions` allocation; `demo/http.ts`; and `registerDemoRoutes`. Seed and showcase modules stay. Remove `onPathsChanged → sessions.refreshDocuments`.
- **Scenario seam (D3).** Remove the `x-demo-scenario` header, the `demoScenario` fields, `parseScenarios`, `DemoState.scenarioSeam`, `DemoStateOptions.fail`, `DEMO_INVALID_SCENARIO`, and `demoScenarios` in `RuntimeAppDependencies` and `RuntimeStartOptions`.
- **Workspace contract.** Remove `StartSessionAction.path` from `specs/workspace`. The demo workspace repository no longer sets it.
- **Demo contracts.** Delete `@nevo/specflow-contracts/demo` and its package export. Move the seed types still needed (`DemoCatalogue`, its provider fixtures) to `packages/specflow-runtime/src/features/demo-catalogue.ts`, unpublished.
- **OpenAPI.** Drop the `/api/demo/` exclusion in `server/openapi/operations.ts`.
- **Demo reference.** Delete `docs/reference/api/specification-creation-demo.md` in this change, because it removes the last demo route (overview constraint), and fix the links to it.
- **Gates.** Add these tests:
  - a route census: no `/api/demo/` path in either mode, and the two modes' OpenAPI documents describe every converged route identically;
  - a no-side-effects test: a demo Runtime with spying Git, provider-launch and workspace-filesystem ports records no call across the dual-mode suite;
  - a restart test: demo writes are visible within one Runtime and gone in a fresh one, with the seed intact;
  - a scenario check: sending `x-demo-scenario` or `demoScenario` has no effect in either mode.

## Done when

- The census, no-side-effects, restart and scenario tests pass, and so do the dual-mode suites and every existing test.
- `grep -r "/api/demo"` over `packages/` and `docs/` finds nothing outside history. `packages/specflow-contracts` exports no `Demo*` schema.
- The docs check passes.
