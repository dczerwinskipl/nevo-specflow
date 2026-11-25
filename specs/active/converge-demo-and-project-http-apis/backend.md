# Backend: one Runtime HTTP surface for project and demo

What the Runtime and the contracts must do when this Specification is done. The overview's acceptance criteria point here for the exact routes, codes and removals. *How* the in-memory ports are composed is for `architecture.md`.

## 1. Principle: the demo is a Git-disabled, provider-free project

A demo Runtime answers every converged route exactly as a project Runtime does with `git.enabled: false` and no runnable provider. It uses the same handler, the same TypeBox request and response schemas, the same status codes and error codes, the same authorization checks and the same body limits. Only the ports behind the handlers differ (in-memory catalogue, Specification store, document store, workspace registry, Session store), and they are chosen once at Runtime startup.

This reuses vocabulary the contracts already have. No new mode-specific value is introduced:

| Demo limitation | Existing contract value it maps to |
| --- | --- |
| No new worktree (D2) | `CreateOptions.newWorktree = { status: 'disabled', reason: 'git-disabled' }`. A `new-worktree` target on `POST /api/specs` is refused exactly as in a Git-disabled project. |
| No Git commit | Document write results carry commit state `not-applicable`, reason `git-disabled`. `CreateOptions.commits` is absent. Create progress has no `commit-writing` stage. |
| No Git facts for a workspace | Workspace rows carry what a Git-disabled project reports. There are no simulated branches or dirty states. |
| No provider process (D1) | Provider descriptors from `GET /api/session-providers` are not `ready`. A Session snapshot has `readiness: 'unavailable'` and `capabilities.start: false`. `POST /api/sessions/:sessionId/turns` is refused with `PROVIDER_UNAVAILABLE`. |
| No durability | Data lives in memory for the Runtime instance. Nothing reports that it was persisted to disk or Git. |

If the design finds a limitation that none of these values expresses honestly, it adds one mode-neutral value to the shared contract that a project Runtime could also return, and documents it in the shared reference. A demo-only field is never acceptable.

## 2. Route parity map (batch A)

"Demo today" is what `packages/specflow-runtime/src/features/*/demo/endpoints.ts`, `features/sessions/demo/managed-reads.ts` and `server/app.ts` register as of commit `803d98ee`. After this change, every row is served in both modes by the project feature's registration.

| Capability | Shared route | Demo today | After |
| --- | --- | --- | --- |
| Archetype catalogue | `GET /api/specs/archetypes` | `GET /api/demo/specification-creation` (superset: `demo`, `project`, `currentLocation`, `providers`) | Shared route. The superset's extra parts come from their own shared reads: providers from `GET /api/session-providers`, project and workspace facts from `GET /api/workspaces` and `GET /api/specs/:specId/workspace`. |
| Create options | `GET /api/specs/create-options` | `GET /api/demo/specs/create-options` | Shared route, Git-disabled answer. |
| Create | `POST /api/specs` | `POST /api/demo/specifications` | Shared route: 201, and 202 with `Prefer: respond-async`. |
| Operation list | `GET /api/specs/operations` | `GET /api/demo/specifications/operations` | Shared route (status and limit filters, ETag/`304`). |
| Create inspection | `GET /api/specs/create/operations/:operationId` | `GET /api/demo/specifications/operations/:operationId` | Shared route. |
| Create progress (SSE) | `GET /api/specs/create/operations/:operationId/events` | `.../demo/specifications/operations/:operationId/events` | Shared route; the stages a Git-disabled project reports (no `commit-writing`). |
| Save a document | `PUT /api/specs/:specId/documents/:documentId` | `PUT /api/demo/specs/:specId/documents/:documentId` | Shared route. |
| Save several | `POST /api/specs/:specId/documents/save` | not served | Shared route; the demo gains it. |
| Add documents/folders batch | `POST /api/specs/:specId/documents` | `POST /api/demo/specs/:specId/documents` | Shared route. |
| Create folder | `POST /api/specs/:specId/folders` | `POST /api/demo/specs/:specId/folders` | Shared route. |
| Rename / move / classify / delete | `POST /api/specs/:specId/document-operations` | `POST /api/demo/specs/:specId/document-operations` | Shared route. |
| Document operation status | `GET /api/specs/:specId/document-operations/:operationId` | not served | Shared route; the demo gains it. |
| Uncommitted ledger | `GET /api/specs/:specId/uncommitted` | not served | Shared route, Git-disabled answer. |
| Manual commit | `POST /api/specs/:specId/commit` | not served | Shared route, Git-disabled refusal (`MANUAL_COMMIT_UNAVAILABLE` or whatever a Git-disabled project answers). |
| Commit flush | `POST /api/specs/:specId/document-commits/flush` | not served | Shared route, Git-disabled answer. |
| Document tree, content, raw | `GET /api/specs/:specId/document-tree`, `.../documents/:documentId` | shared routes, demo read source | Unchanged (already converged). |
| Start a Session | `POST /api/specs/:specId/sessions` | `POST /api/demo/specs/:specId/sessions` (idle placeholder) | Shared route, provider-free Session (section 4). |
| Allocated Session detail | `GET /api/sessions/:sessionId` | `GET /api/demo/specs/:specId/sessions/:sessionId` | Removed; the shared Session read is used. |
| Managed Session reads, provider catalogue, list, association | `/api/sessions/**`, `/api/session-providers`, `/api/sessions/:sessionId/association` | Same paths, registered separately by `sessions/demo/managed-reads.ts` and the demo association targets | Sessions and session-associations features over the in-memory Session store; the separate demo registration goes away. |
| Turn commands | `POST /api/sessions/:sessionId/turns`, cancel, reconcile, interaction respond | not served in demo | Shared routes; start is refused with `PROVIDER_UNAVAILABLE`, and the others answer as for a Session that never ran a Turn. |
| Workflow, Tasks, Task documents, workspaces | as in ADR 0025 | already shared | Unchanged. |

The design step re-checks this table against source before work starts (batch A). Any row it corrects is fixed here.

## 3. Specification creation and documents

- **Create command.** The project Create pipeline (`features/specs/create`: admission, catalogue revision check, idempotency fingerprint, journal, progress, 201/202, inspection) serves the demo. The Engine-shaped dependency it has today (`SpecFlowEngine`) becomes a port with an Engine implementation and an in-memory implementation. Demo ids follow the shared constraints (UUID Specification and operation ids). A replay with the same `operationId` and input returns the stored outcome, and changed input returns the shared conflict code.
- **Targets.** In demo, an omitted target or `{kind: 'existing', workspaceId}` creates in a registered demo workspace. `{kind: 'new-worktree', ...}` is refused as in a Git-disabled project (D2). The demo-only `DemoLocation` (`current` or `simulated-worktree`, `simulated: true`) is removed.
- **Documents.** The documents feature registers its write routes in both modes (`writeRoutes: false` goes away). The demo supplies a `DocumentWriteSource` over the in-memory document store with the same rules: revision preconditions, path validation, archetype rules, size limits, `operationId` replay and conflict. The existing write-capability facts in the document tree (`save`, `organize`, reasons) tell the UI what is allowed, as they do today for Task documents under ADR 0025.
- **Atomicity.** A refused or failed write or Create leaves the in-memory state unchanged, including the unrelated seed data.

## 4. Sessions (D1)

- `POST /api/specs/:specId/sessions` in demo creates a Session record in an in-memory Session store behind the Sessions feature's existing coordinator and store ports. It uses the shared request (`CreateContextSession`), the same refusal precedence (authentication, `SESSION_DISABLED`, capability checks, then Specification verification), and the shared result.
- The created Session is readable through every managed Session read (`/api/sessions/:sessionId`, `history`, `events`, `telemetry`, the list and the association). Its history has no prompt, response, Turn or work item. Its telemetry readings are `unavailable`.
- The provider catalogue (`GET /api/session-providers`) lists the demo's provider and model fixtures with their modes and efforts, so the New Session screen can be filled in. None of them is `ready`; each one says why with a `reason` and `reasonCode`. If the shared create currently refuses a provider that is not ready, the design must make creation succeed for a provider-free Runtime and still refuse it for a broken provider in project mode. The rule is decided by the Runtime's capability, not by a `demo` check in the handler.
- `POST /api/sessions/:sessionId/turns` is refused with `PROVIDER_UNAVAILABLE`. No provider process is spawned, and no Turn, history entry or telemetry is recorded.
- The demo's seeded Sessions and their conversations (`features/sessions/demo/seeded-*.ts`) are written into the in-memory Session store at startup, like the other seed data under ADR 0025. They are showcase history, not output of a Turn the Runtime ran.
- The `startSession.path` override in `SpecificationWorkspaceResponse` (`specs/workspace/index.ts`) is removed. The start route is always the composed `POST /api/specs/:specId/sessions`.

## 5. Fault injection (D3)

- The `x-demo-scenario` header, the `demoScenario` query and body fields, `DEMO_INVALID_SCENARIO`, the `demoScenarios` Runtime option (`runtime.ts`, `server/app.ts`) and `DemoState.scenarioSeam` are removed. Sending a former scenario input has no effect in any mode.
- Tests that need a pending, slow, failing, recovery-required or uncertain-transport Create, or a failing options read, inject a faulting implementation of the in-memory port as a Runtime test dependency. No production code path can reach it.
- Scenarios that only shaped simulated Git facts (`git-disabled`, `git-unavailable`, `protected-primary`, `branch-taken`, `stale-workspace`, `pin-drift` and the like in `features/specs/demo/scenarios.ts`) have no meaning once the demo is Git-disabled. Their behaviour is already owned by the project-mode Create tests. Each one is either deleted or moved to a project-mode test that covers the same rule. None is deleted without checking that the project suite covers that rule.

## 6. Removals

- Runtime: `features/specs/demo/endpoints.ts`, `features/documents/demo/endpoints.ts`, `features/sessions/demo/endpoints.ts` and `managed-reads.ts`, the demo-only Create command and operation list (`features/specs/demo/operations.ts`, `operation-list.ts`, `create-target.ts`, `scenarios.ts`), `demo/http.ts`. Seed and showcase modules stay, but now write through the in-memory ports.
- OpenAPI: the `/api/demo/` exclusion in `server/openapi/operations.ts` goes away. The published document is the same in both modes.
- Contracts: `@nevo/specflow-contracts/demo` no longer exports any HTTP schema (`DemoCatalogueSchema`, `DemoCreateInputSchema`, `DemoCreateOptionsSchema`, `DemoCreateResultSchema`, `DemoOperationStatusSchema`, `DemoLocationSchema`, `DemoSaveInput` and the other aliases, `DemoCreateErrorCode`). The entry point is deleted if nothing is left.

## 7. Verification

- **Dual-mode suite.** One HTTP test suite per converged capability (documents, Create, Sessions), run against a project Runtime (Git enabled and Git disabled) and a demo Runtime. Status, body schema and error code must be equal to the Git-disabled project's, except where section 1 names a provider-free difference. It covers: success; 201/202; replay; changed-input conflict; stale revision; unknown and cross-Specification ids; each forbidden capability; body limits; partial failure.
- **No side effects.** A demo Runtime started with spying Git, provider-launch and workspace-filesystem ports records no call across the suite.
- **Restart.** Writes are visible within one demo Runtime and gone in a fresh one, while the seed is intact.
- **Route census.** A test lists the registered routes of both modes, asserts that no `/api/demo/` path exists, and asserts that the OpenAPI documents of the two modes describe every converged route identically.
