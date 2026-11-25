---
id: spec.converge-demo-and-project-http-apis
type: change
title: "Converge demo and project HTTP APIs"
status: draft
change: converge-demo-and-project-http-apis
---

# Converge demo and project HTTP APIs

## Context

[ADR 0025](../../../docs/architecture/decisions/0025-demo-runs-the-engine-in-memory.md) already runs the demo Workflow, Tasks, Task documents and document reads through the project routes over in-memory ports. Specification creation, Specification document writes and creation-time Session allocation still have their own `/api/demo/**` transport (GitHub issue #202), with separate TypeBox aliases (`packages/specflow-contracts/src/demo`), separate Runtime endpoints (`features/specs/demo`, `features/documents/demo`, `features/sessions/demo`) and separate UI clients and screens (`api.demo.ts`, `CreateDemoForm`, `useDemoStartSource`, `useCreateDemoSpecification`, `useDocumentsApi` picking `demoDocumentsApi`). The demo routes are left out of OpenAPI (`server/openapi/operations.ts`), and the project document write routes are switched off in demo mode (`server/app.ts`, `writeRoutes: false`).

The proposal in [docs/ideas/demo-api-convergence.md](../../../docs/ideas/demo-api-convergence.md) is the starting point. This Specification adopts it with the owner decisions recorded in `decisions.md`. `backend.md` holds the route parity map and the exact Runtime and contract behaviour, `behaviour.md` what a demo user sees, and `architecture.md` (Design step) how the ports are composed.

## Goal

Remove the duplicate `/api/demo/**` product transport. Project and in-memory demo modes serve the same public Runtime HTTP routes, TypeBox schemas, response codes and UI clients. What differs by mode (storage, provider, Git, worktree) stays behind Runtime adapters chosen at startup and is reported through the normal capability model. Retire `docs/reference/api/specification-creation-demo.md` once the last demo-specific route is gone.

## Scope

All migration batches of the proposal, in this one Specification:

- **A – Parity map.** A route and TypeBox matrix of every public demo and project route, with stale reference statements corrected.
- **B – Document writes.** The demo serves `/api/specs/:specId/documents` (add batch, Save), `/folders` and `/document-operations` through the same documents feature registration as a project Runtime, over an injected in-memory write source. Commit outcomes use the existing Git-off contract; the demo never reports a commit.
- **C – Create.** The demo serves `GET /api/specs/archetypes`, `GET /api/specs/create-options`, `POST /api/specs` and the Create operation list, inspection and progress (SSE) routes through the project Create feature, over in-memory ports. A `new-worktree` target is reported unavailable in Create options and refused with a typed code on Create (see D2).
- **D – Sessions.** The demo creates provider-free Sessions through the shared `POST /api/specs/:specId/sessions` and reads them through the managed Session routes, backed by an in-memory Session store. Starting a Turn is refused with a typed `unavailable` capability (see D1). The provider and model choices the start screen needs come through the same route as in project mode.
- **E – Removal.** Delete the `/api/demo/**` routes, the demo-only TypeBox contracts and aliases, the demo UI API adapters and the demo-only screens and hooks, and the `runtimeMode` branches for these operations. Retire the demo API reference. If demo data and limitations are still worth describing, add a short mode guide.

## Non-goals

- Changing what project mode does, or any production capability.
- Making the demo run real Git, provider processes, Turns or physical worktrees, or persist across a Runtime restart.
- Revisiting ADR 0025 (Workflow, Tasks, Task documents in memory). This Specification extends the same boundary.
- A scripted or mock provider that produces conversation output.
- Removing the seeded showcase content, Storybook fixtures or the deterministic negative scenarios themselves. Only their transport changes.

## Constraints

- No `demo` conditional in Engine domain invariants. Mode differences are in-memory port implementations composed at Runtime startup.
- One published TypeBox contract per operation. There is no `Demo*` alias where the schema is identical, and no demo-only field in a shared schema.
- Canonical identity and outcomes in both modes: UUID ids where required, operation ids, idempotency fingerprints (replay returns the outcome, changed input conflicts), 201/202 Create semantics, inspection and SSE shapes, ETag/`304` on lists.
- The same authentication, authorization (`spec.create`, `spec.view`, `spec.manage`, `session.create` and Session read capabilities), origin checks, rate limits, body limits and `Cache-Control: no-store` in both modes.
- An unsupported operation in demo fails on the **same route** with a typed refusal and a discoverable capability reason. It never silently succeeds, fabricates an effect, or moves to another URL.
- Fault injection is a test-only injected port. It cannot be reached over HTTP (no `x-demo-scenario` header and no `demoScenario` body field) and does not appear in public schemas or OpenAPI (see D3).
- Demo data stays writable within one Runtime instance and resets on restart. A failed demo action must not change unrelated seed data.
- The demo API reference stays as a transitional current contract until its last route is removed, and is deleted in the same change that removes that route.

## Affected Areas

- `packages/specflow-contracts`: `src/demo` removed or reduced to nothing public; shared `specs/create`, `specs/create-options`, `documents` and Sessions schemas gain any mode-neutral capability facts they need (for example the new-worktree unavailability reason and Turn-start unavailability); `specs/workspace` drops the `/api/demo` Session start reference.
- `packages/specflow-runtime`: `server/app.ts` composition; `features/specs/create` and `features/specs/demo`; `features/documents` (write routes and `demo/*`); `features/sessions` and `sessions/demo/*`; `features/session-associations`; `demo/*` (catalogue, http, state); `server/openapi/operations.ts` (the `/api/demo/` exclusion goes away); `runtime.ts` (`demoScenarios`); the `*.demo.http.test.ts` suites.
- `packages/specflow-ui`: `services/index.tsx` (`demoCreationApi`, `demoDocumentsApi`); `features/documents/useDocumentsApi.ts`, `DocumentsLayout.tsx`; `features/specs/creation/*` (`CreateRuntimeGate`, `CreateSpecificationScreen`, `CreateDemoForm`, `api.demo.ts`, `useCreateDemoSpecification`, `classifyDemoCreateFailure`, `operationKind.ts`); `new-session/*` (`useDemoStartSource`, `DemoNewSession`); `features/sessions/api.demo.ts`; related stories and tests.
- Docs: `docs/reference/api/specification-creation-demo.md` (retired); `docs/ideas/demo-api-convergence.md` (superseded); the Specification operations, Documents and Sessions references (demo behaviour noted only as capability refusals); a possible short demo mode guide; a new ADR or an ADR 0025 follow-up recording the convergence.

## Acceptance Criteria & Verification

1. **One route per capability.** No `/api/demo/**` route is registered in any mode. OpenAPI has one entry per capability, generated identically in both modes (the `/api/demo/` exclusion is gone). Verify: route listing test in both modes; `grep -r "/api/demo"` over `packages/` and `docs/` finds nothing outside history.
2. **One contract.** `packages/specflow-contracts` exports no `Demo*` request or response schema for Create, documents or Sessions. Demo responses validate against the shared schemas. Verify: contract tests run the same fixtures against both modes.
3. **One UI client.** The UI has one client per operation (Create, Create options, archetypes, operation inspection and progress, document writes, Session create). There is no `demoCreationApi`, `demoDocumentsApi`, `CreateDemoForm`, `useDemoStartSource` or `useCreateDemoSpecification`, and no `runtimeMode` branch for these operations. Verify: source search; UI tests and Storybook run the same components against both modes' fixtures.
4. **Shared behaviour suite in both modes.** For document writes, Create and Session create, one HTTP test suite runs against a project Runtime and a demo Runtime. It covers success, 201/202, replay with the same operation id, a changed-input conflict, a stale revision, unknown ids, cross-Specification access, forbidden access per capability, and partial failure. Status codes and error codes match, except where the demo returns a documented capability refusal.
5. **Honest capabilities.** In demo:
   - The demo answers every Git-dependent route as a project Runtime with `git.enabled: false`: Create options report `newWorktree` `disabled` / `git-disabled`, a `new-worktree` target is refused, and document writes report commit state `not-applicable` / `git-disabled`.
   - A provider-free Session is created and readable through the managed Session routes, has no invented prompts, responses or Turns, has `readiness: 'unavailable'` and `capabilities.start: false`, and `POST /api/sessions/:sessionId/turns` is refused with `PROVIDER_UNAVAILABLE`.
   - No Git command, provider process or filesystem write to a workspace happens.

   Verify: Runtime tests with spying Git, provider and filesystem ports; UI shows the unavailable reasons before the user acts.
6. **Isolation and reset.** Demo writes persist within the Runtime instance and are gone after a restart. A refused or failed demo action leaves the other seed data unchanged. Verify: Runtime test.
7. **Scenarios are test-only.** Pending, error and recovery Create scenarios are still covered. They are reached by injecting a faulting port in tests, not by HTTP input. Sending `x-demo-scenario` or `demoScenario` has no effect in any mode. Verify: the migrated `create-progress` and `operations-list` tests; schema check.
8. **Demo UX preserved.** The seeded showcase still shows. Creating a Specification, editing its documents and opening New Session work in demo end to end, with the unavailable capabilities stated. Verify: manual demo walkthrough and the existing e2e and Storybook coverage.
9. **Docs.** `docs/reference/api/specification-creation-demo.md` is deleted. The documentation index and check pass. The shared references say what the demo refuses. The idea doc is marked superseded. The decision is recorded as an ADR. Verify: docs check.
