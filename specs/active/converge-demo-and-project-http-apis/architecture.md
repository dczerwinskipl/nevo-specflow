# Architecture

How the Runtime composes one HTTP surface over two backends. `backend.md` says _what_ the routes answer, and `decisions.md` records why each seam is built this way (D0–D11).

## Context

Today the mode split runs through `server/app.ts` in three places:

- **Branches in the composition root.** `writeRoutes: false` turns off the document write routes. `progress` is withheld from the specs feature, so the project Create routes are not registered. `sessions` is withheld from the association feature, so `POST /api/specs/:specId/sessions` is not registered. `demoList` and `demoReads` swap the Session reads.
- **A second route registrar.** `registerDemoRoutes` (`demo/index.ts`) mounts `/api/demo/**` from `features/{specs,documents,sessions}/demo/endpoints.ts`.
- **Seams that are still bound to the Engine.** The project handlers call Engine functions directly, with no port between:

| Seam                                                     | Today's project dependency                                                                                     | Port today                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Create, options, archetypes, inspection, operations list | `SpecFlowEngine` plus nine Engine functions in `features/specs/create/{endpoint,run-create,operation-list}.ts` | none                                                             |
| Document writes                                          | `DocumentWriteSource` (`features/documents/write/write-source.ts`)                                             | yes                                                              |
| Document and manual-commit operations list               | `SpecFlowEngine` (`listDocumentOperationRows`, `listManualCommitRows`) in `write/operation-list.ts`            | `OperationListSource` exists, but the registrar takes the Engine |
| Session store                                            | `SessionStore` (`call(StoreCommand)`) over a SQLite Worker at `<directory>/sessions.sqlite`                    | yes, but only file-backed                                        |
| Session providers                                        | `SessionDriver[]` given to `createSessionCoordinator`                                                          | yes                                                              |
| Session create and association                           | `SessionsRuntime` and `AssociationTargets`                                                                     | yes                                                              |

ADR 0025 already settles the principle: in-memory implementations sit behind ports, the Runtime chooses them at startup, and neither the Engine nor the UI has a demo branch. This design applies it to the three seams that are left.

## Options considered

The full alternatives and reasons are in `decisions.md`.

- **Create backend (D4).** A Runtime-level `SpecificationCreation` port with an Engine adapter and an in-memory adapter (**chosen**), or the Engine's Create pipeline over in-memory ports exported from `@nevo/specflow-engine/demo`.
- **Session backend (D5).** The same coordinator and store Worker over an in-memory SQLite database, plus catalogue-only provider drivers (**chosen**), or a separate TypeScript store or coordinator.
- **Provider-free reason (D6).** A new mode-neutral `reasonCode` (**chosen**), reusing `NOT_ENABLED_ON_WORKSTATION`, or reason text only.
- **Seeded live Sessions (D7).** Keep running Turns, open questions, permission requests and errors as read-only stored state (**chosen by the owner, 2026-11-26**), or settle them to finished history.
- **Composition shape (D8).** One `RuntimeBackends` record built by a project builder or a demo builder and passed to the features unchanged (**chosen**), or keep the per-dependency `demo?.x ?? engine…` ternaries in `app.ts`.
- **Turn refusal for a provider-free driver (D9).** A driver capability (`executesTurns: false`) checked by the coordinator before any store write (**chosen**), or refusing inside the driver's `run` (too late, because the Turn is already admitted), or refusing every non-`ready` provider at Turn start (this changes project behaviour for `unknown` readiness).

## Chosen structure

### 1. Composition: one feature list, two backend builders (D8)

`server/app.ts` builds a single `RuntimeBackends` record and registers every feature from it once. The only mode choice left in the composition root is which builder runs:

```text
dataMode === 'demo'  →  demoBackends(createDemoRuntime(env))     (features/../demo/backends.ts)
otherwise            →  projectBackends(engine, config, deps)    (server/project-backends.ts)

RuntimeBackends {
  projectId            : ProjectIdSource
  taskEngine           : TaskEngine                     (already shared, ADR 0025)
  specs                : { overviewRepository, workspaceRepository, contributions, taskProgress }
  creation             : SpecificationCreation           (new port, section 2)
  documents            : { readSource, writeSource, taskDocuments, operationSources[] }
  sessions             : { storage: SessionStorage, drivers: SessionDriver[], config }
  associationTargets   : AssociationTargets
  workspaces           : WorkspaceListSource
  docs / agentExecution / workflow extras               (project only, as today: the demo has none)
}
```

- `registerDemoRoutes`, `writeRoutes`, `demoList`, `demoReads` and the `demo ? {} : …` branches around `progress` and `sessions` are removed. Every feature is registered with the same options in both modes, and the operation progress registry is passed in both.
- The features that are project-only today and stay that way (agent step execution, documentation search, retry commit) are still composed only by `projectBackends`. Their routes already answer as unavailable without a backend, and nothing about that changes.
- `dependencies.dataMode` still exists and still feeds `GET /api/runtime/info` (`dataMode`). It is a fact the shell displays, not an operation branch.
- `RuntimeAppDependencies` keeps its test overrides. It gains `specs.creation` (D10) and loses `demoScenarios`. `RuntimeStartOptions.demoScenarios` is removed too.

### 2. Create: the `SpecificationCreation` port (D4)

The new port lives in `features/specs/create/port.ts` and is owned by the specs feature. Its methods match what the handlers need, in contract shapes:

```ts
interface SpecificationCreation {
  archetypes(): Promise<ArchetypeCatalogue>;
  options(onPolicyProblem: (problem: unknown) => void): Promise<CreateOptionsRead>; // pre-wire, as today
  willCommit(): Promise<boolean>;
  defaultTarget(): Promise<{ kind: 'existing'; workspaceId: string }>;
  create(
    request: CreateSpecificationInput,
    observe: (o: CreateStageObservation) => void,
  ): Promise<CreatedSpec>;
  inspect(operationId: string): Promise<CreateOperationInspection | undefined>;
  row(operationId: string): Promise<{ updatedAt: string } | undefined>;
  readonly operations: OperationListSource; // kind 'specification-create'
}
```

- **Engine adapter.** `createEngineSpecificationCreation(engine)` in `features/specs/create/engine-creation.ts` moves today's calls behind the port: `toArchetypeCatalogue(loadProjectCatalogue)`, `inspectCreateOptions`, `willCommitCreatedScaffold`, `readRegistrySnapshot`, `createSpecificationFromRequest` and `projectCreatedSpecification`, `inspectPublicCreateOperation`, `readPublicCreateOperationRow`, and `createOperationSource`. Project behaviour does not change. The existing project Create tests are the proof.
- **Endpoint and `runCreate`.** These take the port instead of `SpecFlowEngine`. Admission, the 201/202 race, `track`/`onClose`, progress, ETag, error mapping (`createErrorCode`/`statusForCreateError`) and the `ENGINE_UNAVAILABLE` 503 (when no port is given) stay where they are. `CreateStageObservation` and the error classes are still the Engine's types. Both adapters emit and throw them, so `error-status.ts` and `progress.ts` stay shared.
- **In-memory adapter.** `createMemorySpecificationCreation(state, documents)` in `features/specs/demo/creation.ts` replaces `operations.ts`, `create-target.ts` and `operation-list.ts`. It follows the Engine's admission order and outcomes. The observable rules, and the error class each one throws:
  - **Idempotency.** An in-memory journal is keyed by `operationId` across the project, not per subject, as the Engine's journal is. The fingerprint uses `fingerprintInput`. A replay returns the stored result, changed input fails with `CreateOperationError('CREATE_CONFLICT')`, and a recovery-required record fails with `CREATE_RECOVERY_REQUIRED`.
  - **Catalogue and archetype checks.** In order: `CATALOGUE_STALE`, `ARCHETYPE_UNKNOWN`, then the version as `CATALOGUE_STALE` (`DocumentError`).
  - **Targets.** An omitted target and `existing` go to registered demo workspaces. A `new-worktree` target fails with `GitCapabilityError('GIT_DISABLED')`, the same refusal as a Git-disabled project's worktree step. An unknown or unselectable workspace gets the Engine's registry code.
  - **Scaffold.** The scaffold is built by the documents module's `scaffold` (Engine templates, paths, limits). It is validated before anything is stored, and the store is replaced in one step, so a refusal changes nothing.
  - **Ids.** Specification ids and generated operation ids are `randomUUID()`. The `demo-` prefix goes away. Seeded ids stay as they are, because they already match `SpecIdSchema`.
  - **Stages.** The adapter emits the stage sequence a Git-disabled project emits for an `existing` target (no commit stage, because `willCommit()` is `false`). It yields to the event loop between stages, so `Prefer: respond-async` gets a 202 as it does in a project, and the inspection and SSE routes see `in-progress`.
  - **Options.** `options()` returns the Git-disabled read: `newWorktree: { status: 'disabled', reason: 'git-disabled' }`, no `commits`, and workspace facts without branches or dirty state. The demo registry's simulated linked worktrees and branches are removed from the seed, along with `DemoLocation` and `simulated-worktree`.
- **Operations list.** `registerSpecsOperationList` takes `creation.operations` (an `OperationListSource`) instead of the Engine, so the list, its filters and ETag/`304` are the shared code in both modes.

### 3. Documents: register the write routes in both modes

- **Write source.** `createDemoDocumentWriteSource(documents, catalogue, projectId)` in `features/documents/demo/write-source.ts` implements `DocumentWriteSource` over today's pure planners (`demo/writes.ts`, which already reuse the Engine's path, id, template and limit rules). It answers every method in the shapes a Git-disabled Engine source returns: commit state `not-applicable` / `git-disabled`, an empty uncommitted ledger, and the same manual-commit, flush, retry and abandon answers. The oracle is the Git-disabled project Runtime in the dual-mode suite, not a value copied by hand (D11).
- **Operation lists.** `registerDocumentOperationList` takes `sources: readonly OperationListSource[]` instead of the Engine. The project passes `createDocumentOperationSource(engine)` and `createManualCommitOperationSource(engine)`. The demo passes a document-change source over its operation records. Demo writes settle atomically and never leave an active journal, so this source lists nothing, just as a Git-disabled project lists nothing once its writes have settled.
- **Removed.** `writeRoutes` goes away, and so does `DemoDocumentsOptions.commitLatencyMs` (it simulated a commit). `onPathsChanged → sessions.refreshDocuments` also goes, because the demo Session detail that used it is gone (section 4).

### 4. Sessions: the shared coordinator over an in-memory store (D5, D6, D7, D9)

- **Storage.** `SessionStorage` becomes a union: `{ kind: 'directory'; directory; projectId; workspace? }` (today's shape) or `{ kind: 'memory'; projectId }`. With `memory`, the Worker opens `new DatabaseSync(':memory:')`, skips `mkdir` and the WAL pragma, and keeps the schema, the owner fence and every command. `openSessionStore` checks `isAbsolute` only for `directory`. Nothing is written to disk, and a restart starts empty (acceptance 6).
- **Sessions enabled.** The demo backend passes a Sessions config with `enabled: true` and every native provider off, plus its drivers as `backends.sessions.drivers`. Today `createSessionsFeature` computes the coordinator's `available` flag only from the config's provider switches (mock, claude, codex, antigravity). It becomes "a configured provider is enabled, or the backend composed drivers". Project composition passes no backend drivers, so its value does not change, and the test-only `driver` override keeps its current meaning. The execution context is `{ kind: 'no-effects' }`: there is no Engine, so no effects, workspace resolver or occupancy. A `workspace-write` selection is already refused with `CAPABILITY_UNSUPPORTED` by the coordinator's existing check.
- **Catalogue-only drivers.** `createCatalogueOnlyDriver(fixture)` in `features/sessions/providers/catalogue-only.ts` creates one driver per demo provider fixture:
  - `describe()` returns the fixture's modes, models and efforts, with `readiness: 'unavailable'`, `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` and a reason text (D6). A fixture that is already unavailable (`local`) has the same code and keeps its own reason.
  - `validate(selection)` checks the selection against the fixture (`MODEL_UNSUPPORTED`, `CAPABILITY_UNSUPPORTED`, `PROVIDER_UNAVAILABLE` for an unknown provider), as the mock driver does. It never probes and never spawns.
  - `executesTurns: false` (D9).
- **Turn refusal (D9).** `SessionDriver` gains the optional `executesTurns?: false`. In `coordinator.start`, after the replay lookup and before `snapshot` and admission, a driver with `executesTurns === false` fails with `SessionError('PROVIDER_UNAVAILABLE')`. That means no Turn, no history entry, no dispatch intent and no telemetry. The same check guards `respond`. Telemetry refresh answers as for any driver without a `telemetry` binding. The same check guards `cancel` of an active Turn, because a seeded Session can hold a stored running Turn (D7) and no process exists to stop. `reconcile` and startup recovery leave such a Turn as stored. The implementer pins how recovery treats an active Turn with no dispatch intent, and guards it by the driver capability, not by a mode check. On a Session without an active Turn, `cancel` and `reconcile` fail with their own codes. Real drivers do not set the flag, so project behaviour does not change.
- **Create admission.** Project mode needs no change. `coordinator.create` admits through `driver.validate`, and the catalogue-only driver admits a valid selection. Whether a provider-free Runtime can create Sessions is decided by the driver it composes, not by a mode check. A broken native provider in project mode is still refused by its own `validate`.
- **Reads.** The snapshot's `effectiveReadiness` is `unavailable` (the provider isn't `ready`), `capabilities.start` is `false`, and telemetry readings are `unavailable` (no telemetry binding). All of it comes from today's projection code.
- **Composed create and associations.** `createSessionAssociationsFeature` gets `sessions: sessionsFeature.runtime` in both modes, so `POST /api/specs/:specId/sessions` is registered for the demo with the shared refusal precedence. The demo keeps `createDemoAssociationTargets` as its `AssociationTargets`. The association owner is `createStoreSessionAssociations(sessionsFeature.runtime, targets)` in both modes. The workspace `sessions` contribution is the shared `createWorkspaceSessionContribution`. The demo's `sessionReferences` overlay, `demoList`, `demoReads` and `contribution.ts` go away.
- **Seed (D7).** After the workflow seed, `seedDemoSessions(store, catalogue)` (`features/sessions/demo/seed.ts`) writes each seeded Session through store commands at startup, the way ADR 0025 seeds the workflow through Engine commands:
  - `create` gets the catalogue's UUID `sessionId`, title, provider, model and association.
  - Each Session's catalogue state is written as stored state with the store's own commands and fact kinds: a running agent (`start` with no outcome, so the Turn stays active), an open question or permission request, a failed Turn, or finished history. No `dispatch-intent` is sent, so nothing runs.
  - A seed that fails stops the start.

  The catalogue keeps its Session-targeted `attention` signals and its `active` Session status, because the stored state backs them. Task execution facts (`currentExecutions`) stay, because they are the workflow's (ADR 0025). The demo shows this state through the same components and contracts as a project. Any action that would execute work is refused with `PROVIDER_UNAVAILABLE` and records nothing, so the demo never returns a false success (D7, owner 2026-11-26).

- **Start route.** `actions.startSession.path` is removed from `SpecificationWorkspaceResponse`. The demo workspace repository no longer sets it.

### 5. Fault injection (D3, D10)

- Scenario tests pass a decorated port as `RuntimeAppDependencies.specs.creation`. `faultingCreation(base, plan)` lives in `features/specs/demo/faulting-creation.test-support.ts`, and production code does not import it. A plan names a stage and an effect:
  - `hold` keeps the operation pending (202, then `in-progress`).
  - `fail` throws a typed error after acceptance, so the inspection reads `failed`.
  - `recovery-required` leaves the journal record `recovery-required`, which replays as `CREATE_RECOVERY_REQUIRED`.
  - `options-fail` makes `options()` throw.
- The `x-demo-scenario` header, the `demoScenario` fields, `parseScenarios`, `DemoState.scenarioSeam`, `DemoStateOptions.fail` and `DEMO_INVALID_SCENARIO` are removed. Git-shaping scenarios move to project-mode Create tests, or are deleted once a project test covers the rule (`backend.md` section 5).

### 6. Contracts and OpenAPI

- **Sessions contract.** `ProviderDescriptorSchema.reasonCode` gains `PROVIDER_EXECUTION_DISABLED`, with the doc comment "This Runtime does not run provider processes". It is mode-neutral, and a project Runtime that composes catalogue-only drivers would return it too.
- **Workspace contract.** `specs/workspace` drops `StartSessionAction.path`.
- **Demo entry point.** `@nevo/specflow-contracts/demo` is deleted. The few seed types still needed at runtime (`DemoCatalogue`, its provider fixtures) move to `packages/specflow-runtime/src/features/demo-catalogue.ts`, which already holds the catalogue model. They are not published.
- **OpenAPI.** `server/openapi/operations.ts` drops the `/api/demo/` exclusion. The route census test (`backend.md` section 7) proves that both modes publish the same document.

### 7. UI: one client per operation

- **Services.** `services/index.tsx` drops `demoCreationApi`, `demoDocumentsApi` and `createDemoSessionsApi`. `sessionsApi` becomes the composed create client (`POST /api/specs/:specId/sessions`) plus the managed Session reads.
- **Documents.** `useDocumentsApi` always returns `projectDocumentsApi`. `DocumentsLayout` loses its mode key.
- **Create.** `CreateRuntimeGate` and `CreateSpecificationScreen` render the project form in both modes. The archetype catalogue comes from `GET /api/specs/archetypes`, the providers from `GET /api/session-providers`, and the workspaces from `GET /api/workspaces`. `CreateDemoForm`, `api.demo.ts`, `useCreateDemoSpecification`, `classifyDemoCreateFailure` and the demo branch of `operationKind.ts` are deleted.
- **New Session.** `NewSessionScreen` uses the project start source. `useDemoStartSource` and `DemoNewSession` are deleted.
- **Capability states.** The UI already renders `newWorktree` disabled with `git-disabled`, commit state `not-applicable`, and Session readiness `unavailable`. The new reason code needs one hint string next to the existing `reasonCode` hints. `useRuntimeMode` stays for the shell's data-mode badge and the connection check in `SpecificationWorkflow.tsx`. Neither of those is an operation branch.

### 8. Delivery order

The Break-down step uses this order. Each batch leaves both modes working and green.

1. **B, documents.** Add the demo write source and the sources-based document operation list, and register the write routes in both modes. Then remove `features/documents/demo/endpoints.ts`, `demoDocumentsApi`, and their rows in the transitional demo reference.
2. **C, Create.** Add the port and the Engine adapter (no behaviour change), then the in-memory adapter and faulting test support. Register Create in both modes, switch the UI to the project form, and remove the demo spec endpoints, scenarios and contracts.
3. **D, Sessions.** Add the in-memory storage kind, the catalogue-only driver, `executesTurns`, the new reason code and the seed. Register the composed create in both modes, switch the UI start screen, and remove the demo Session endpoints, managed reads and the `startSession.path` override.
4. **E, removal and docs.** Delete `@nevo/specflow-contracts/demo`, `demo/http.ts` and the OpenAPI exclusion. Add the route census and dual-mode suites as gates. Delete `docs/reference/api/specification-creation-demo.md`, mark `docs/ideas/demo-api-convergence.md` superseded, add a short demo mode guide if one is still useful, update the Documents, Sessions and Specification operations references, and write ADR 0027 ("Demo serves the project HTTP API"), which extends ADR 0025.

The dual-mode suite harness (one suite, a project Runtime with Git on and off, and a demo Runtime) is built in batch 1. Batches 2 and 3 extend it.

## Constraints

- No `demo` conditional in the Engine, in a feature's handler, or in the UI's operation code. The only mode choice is `demoBackends` versus `projectBackends` in the composition root.
- No demo-only field in a shared schema. The one new contract value (`PROVIDER_EXECUTION_DISABLED`) is mode-neutral and documented in the Sessions reference.
- The demo touches no Git, spawns no provider process and writes nothing to a workspace or to disk (the Session store is `:memory:`). The no-side-effects test proves it with spying ports.
- A refused or failed demo command leaves the in-memory state unchanged. Planners and Create validate first and then replace state in one step. The Session store relies on its own SQLite transactions.
- Project mode behaviour is unchanged. The Engine adapter and the driver capability are refactors that the existing project tests must pass without being modified.

## Open questions

These stay open for the Break-down or the implementer. None of them changes the structure above.

1. **Seeded Session times.** The store Worker stamps `createdAt` and Turn times with its own clock, so seeded Sessions would read as the startup time instead of the seed run's time a few days before (ADR 0025). Settled by D12: the `create`, `start` and `fact` store commands take an optional in-process `at` time that only the demo seed sets, and seeded Sessions keep their catalogue times.
2. **Which stages the in-memory Create emits.** It must emit exactly the public steps a Git-disabled `existing` Create reports (`specificationCreateSteps('existing', false)`), and the 202 timing must match the project's `isAcceptedObservation`. The implementer pins the exact internal stage names from the Engine.
3. **Git-disabled answers of the remaining document routes.** The exact bodies and codes of `uncommitted`, `commit`, `document-commits/flush`, `retry` and `abandon` in a Git-disabled project are taken from the dual-mode suite's project run (D11), and `backend.md` section 2 is updated with them. They are not fixed here.
