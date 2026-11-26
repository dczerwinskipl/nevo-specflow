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
| No provider process (D1) | Provider descriptors from `GET /api/session-providers` are not `ready` (`reasonCode: PROVIDER_EXECUTION_DISABLED`, the one mode-neutral value this change adds, D6). A Session snapshot has `readiness: 'unavailable'` and `capabilities.start: false`. `POST /api/sessions/:sessionId/turns` is refused with `PROVIDER_UNAVAILABLE`. |
| No durability | Data lives in memory for the Runtime instance. Nothing reports that it was persisted to disk or Git. |

If the design finds a limitation that none of these values expresses honestly, it adds one mode-neutral value to the shared contract that a project Runtime could also return, and documents it in the shared reference. A demo-only field is never acceptable.

## 2. Route parity map (batch A)

"Demo today" is what `packages/specflow-runtime/src/features/*/demo/endpoints.ts`, `features/sessions/demo/managed-reads.ts` and `server/app.ts` register as of commit `803d98ee`. After this change, every row is served in both modes by the project feature's registration.

The source check (re-run at the Break-down) corrected the rows marked **(corrected)**. In summary:

- The project Create routes are already registered in demo, but they answer 503 `ENGINE_UNAVAILABLE` because there is no Engine. Only the Create progress (SSE) route and `GET /api/specs/operations` are not registered, because `progress` is withheld.
- The Session command routes are already registered in demo. They refuse with `SESSION_DISABLED` because no coordinator is composed.
- The table was missing the document retry, abandon and operation-list routes, and the Session management, standalone-create and telemetry-refresh routes.

| Capability | Shared route | Demo today | After |
| --- | --- | --- | --- |
| Archetype catalogue **(corrected)** | `GET /api/specs/archetypes` | Shared route registered, answers 503 `ENGINE_UNAVAILABLE`. The demo serves `GET /api/demo/specification-creation` (superset: `demo`, `project`, `currentLocation`, `providers`). | Shared route. The superset's extra parts come from their own shared reads: providers from `GET /api/session-providers`, and project and workspace facts from `GET /api/workspaces` and `GET /api/specs/:specId/workspace`. |
| Create options **(corrected)** | `GET /api/specs/create-options` | Shared route answers 503 `ENGINE_UNAVAILABLE`. The demo serves `GET /api/demo/specs/create-options`. | Shared route, Git-disabled answer (`newWorktree: { status: 'disabled', reason: 'git-disabled' }`, no `commits`). |
| Create **(corrected)** | `POST /api/specs` | Shared route answers 503 `ENGINE_UNAVAILABLE`. The demo serves `POST /api/demo/specifications`. | Shared route: 201, and 202 with `Prefer: respond-async`. A `new-worktree` target is refused with `GIT_DISABLED`. |
| Operation list **(corrected)** | `GET /api/specs/operations` | Not registered (no `progress`). The demo serves `GET /api/demo/specifications/operations`. | Shared route (status and limit filters, ETag/`304`), over `creation.operations`. |
| Create inspection **(corrected)** | `GET /api/specs/create/operations/:operationId` | Shared route answers 503 `ENGINE_UNAVAILABLE`. The demo serves `GET /api/demo/specifications/operations/:operationId`. | Shared route. |
| Create progress (SSE) **(corrected)** | `GET /api/specs/create/operations/:operationId/events` | Not registered (no `progress`). The demo serves `.../demo/specifications/operations/:operationId/events`. | Shared route; the stages a Git-disabled project reports for an `existing` target (no `commit-writing`). |
| Save a document | `PUT /api/specs/:specId/documents/:documentId` | `PUT /api/demo/specs/:specId/documents/:documentId` | Shared route. |
| Save several | `POST /api/specs/:specId/documents/save` | not served | Shared route; the demo gains it. |
| Add documents/folders batch | `POST /api/specs/:specId/documents` | `POST /api/demo/specs/:specId/documents` | Shared route. |
| Create folder | `POST /api/specs/:specId/folders` | `POST /api/demo/specs/:specId/folders` | Shared route. |
| Rename / move / classify / delete | `POST /api/specs/:specId/document-operations` | `POST /api/demo/specs/:specId/document-operations` | Shared route. |
| Document operation status | `GET /api/specs/:specId/document-operations/:operationId` | not served | Shared route; the demo gains it. |
| Retry / abandon a document operation **(corrected: row added)** | `POST /api/specs/:specId/document-operations/:operationId/retry`, `.../abandon` | not served (`writeRoutes: false`) | Shared route, Git-disabled answer. |
| Document operation list **(corrected: row added)** | `GET /api/specs/document-operations` | not served (`writeRoutes: false`) | Shared route over `operationSources`. The demo source lists nothing, because demo writes settle atomically, as a Git-disabled project's do. |
| Uncommitted ledger | `GET /api/specs/:specId/uncommitted` | not served | Shared route, Git-disabled answer (empty ledger). |
| Manual commit **(corrected)** | `POST /api/specs/:specId/commit` | not served | Shared route, refused with `MANUAL_COMMIT_UNAVAILABLE`, cause `git-disabled` (step 1 of the Engine's manual-commit admission). |
| Commit flush | `POST /api/specs/:specId/document-commits/flush` | not served | Shared route, Git-disabled answer. |
| Document tree, content, raw | `GET /api/specs/:specId/document-tree`, `.../documents/:documentId`, `.../raw` | shared routes, demo read source | Unchanged (already converged). |
| Start a Session **(corrected)** | `POST /api/specs/:specId/sessions` | Not registered (the association feature gets no `sessions`). The demo serves `POST /api/demo/specs/:specId/sessions` (idle placeholder). | Shared route, provider-free Session (section 4). |
| Allocated Session detail | `GET /api/sessions/:sessionId` | `GET /api/demo/specs/:specId/sessions/:sessionId` | Removed; the shared Session read is used. |
| Managed Session reads, provider catalogue, list, association | `GET /api/session-providers`, `GET /api/sessions`, `/api/sessions/:sessionId` (`history`, `events`, `telemetry`, `turns/:turnId/work`, `work/:workId/actions`, `content/:contentId`), `/api/sessions/:sessionId/association` | Same paths, served by `sessions/demo/managed-reads.ts` (`demoReads`), `sessions/demo/list.ts` (`demoList`) and the demo association targets | Sessions and session-associations features over the in-memory Session store; the separate demo registration goes away. |
| Turn commands **(corrected)** | `POST /api/sessions/:sessionId/turns`, `.../turns/:turnId/cancel`, `.../turns/:turnId/reconcile`, `.../interactions/:interactionId/respond` | Registered, refused with `SESSION_DISABLED` (no coordinator) | Shared routes with a coordinator. Start and respond are refused with `PROVIDER_UNAVAILABLE` before admission (D9). Cancel and reconcile answer with the store's own codes, as for a Session that has no active Turn. |
| Session management **(corrected: row added)** | `POST /api/sessions/:sessionId/rename`, `archive`, `unarchive`, `DELETE /api/sessions/:sessionId` | Registered, refused with `SESSION_DISABLED` | Shared routes over the in-memory store, with the same rules as in project mode. |
| Standalone Session create **(corrected: row added)** | `POST /api/sessions` | Registered, refused with `SESSION_DISABLED` | Shared route. It creates a provider-free Session with no association, as `POST /api/specs/:specId/sessions` does with one. |
| Telemetry refresh **(corrected: row added)** | `POST /api/sessions/:sessionId/telemetry/refresh` | Registered, refused with `SESSION_DISABLED` | Shared route; answers as for any driver without a telemetry binding. |
| Workflow, Tasks, Task documents, workspaces | as in ADR 0025 | already shared | Unchanged. |

The exact Git-disabled bodies of `uncommitted`, `document-commits/flush`, `retry` and `abandon` are taken from the dual-mode suite's Git-disabled project run (D11, `architecture.md` open question 3), not copied by hand. They are recorded here when the documents batch lands.

## 3. Specification creation and documents

- **Create command.** The project Create pipeline (`features/specs/create`: admission, catalogue revision check, idempotency fingerprint, journal, progress, 201/202, inspection) serves the demo. The Engine-shaped dependency it has today (`SpecFlowEngine`) becomes the `SpecificationCreation` port (D4), with an Engine adapter and an in-memory adapter. Demo ids follow the shared constraints (UUID Specification and operation ids). A replay with the same `operationId` and input returns the stored outcome, and changed input returns `CREATE_CONFLICT`.
- **Targets.** In demo, an omitted target or `{kind: 'existing', workspaceId}` creates in a registered demo workspace. `{kind: 'new-worktree', ...}` is refused with `GIT_DISABLED`, as in a Git-disabled project (D2). The demo-only `DemoLocation` (`current` or `simulated-worktree`, `simulated: true`) is removed.
- **Documents.** The documents feature registers its write routes in both modes (`writeRoutes: false` goes away). The demo supplies a `DocumentWriteSource` over the in-memory document store with the same rules: revision preconditions, path validation, archetype rules, size limits, `operationId` replay and conflict. The existing write-capability facts in the document tree (`save`, `organize`, reasons) tell the UI what is allowed, as they do today for Task documents under ADR 0025.
- **Atomicity.** A refused or failed write or Create leaves the in-memory state unchanged, including the unrelated seed data.

## 4. Sessions (D1, D5–D7, D9)

- **Store.** The demo runs the shared Sessions coordinator and store Worker over an in-memory SQLite database (`SessionStorage` kind `memory`, D5). The store's rules, idempotency, reads and transactions are the project's. Nothing is written to disk, and a fresh Runtime starts with an empty store before the seed runs.
- **Create.** `POST /api/specs/:specId/sessions` in demo creates a Session record through the coordinator. It uses the shared request (`CreateContextSession`), the same refusal precedence (authentication, `SESSION_DISABLED`, capability checks, then Specification verification), and the shared result. Admission goes through the driver's `validate`. The demo's catalogue-only drivers admit a valid selection, and a broken native provider in project mode is still refused by its own `validate`. No handler has a `demo` check.
- **Reads.** The created Session is readable through every managed Session read (`/api/sessions/:sessionId`, `history`, `events`, `telemetry`, the list and the association). Its history has no prompt, response, Turn or work item. Its snapshot has `readiness: 'unavailable'` and `capabilities.start: false`, and its telemetry readings are `unavailable`.
- **Provider catalogue.** `GET /api/session-providers` lists the demo's provider and model fixtures with their modes and efforts, so the New Session screen can be filled in. None of them is `ready`. Each one has `readiness: 'unavailable'`, `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` ("This Runtime does not run provider processes", D6) and a reason text. A fixture that is already unavailable keeps its own reason text with the same code. The code is mode-neutral: any Runtime that composes catalogue-only drivers returns it.
- **Turns.** `POST /api/sessions/:sessionId/turns` is refused with `PROVIDER_UNAVAILABLE`, and so is an interaction respond. The coordinator checks the driver's `executesTurns: false` after the replay lookup and before snapshot and admission (D9). No provider process is spawned, and no Turn, history entry, dispatch intent or telemetry is recorded. Cancel of a seeded running Turn is refused with `PROVIDER_UNAVAILABLE` by the same driver check, and the Turn stays as stored. On a Session without an active Turn, cancel and reconcile answer with their own codes.
- **Seeded Sessions (D7).** At startup, after the workflow seed, the demo's seeded Sessions are written into the store through store commands, with their catalogue UUIDs, titles, providers, models and associations. Each one is **stored state** as the catalogue describes it (D7, owner 2026-11-26): a running agent with an active Turn, an open question or permission request, a failed Turn, or finished history. Nothing runs and nothing advances it: start, answer and cancel are refused with `PROVIDER_UNAVAILABLE`, and the demo never returns a false success. The demo catalogue keeps its Session-targeted `attention` signals and its `active` Session status. Task execution facts (a Task in progress by an agent Session) stay, because they are the workflow's under ADR 0025. A seed that fails stops the start.
- **Start route.** The `startSession.path` override in `SpecificationWorkspaceResponse` (`specs/workspace/index.ts`) is removed. The start route is always the composed `POST /api/specs/:specId/sessions`.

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
