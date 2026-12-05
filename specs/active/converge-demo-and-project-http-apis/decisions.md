# Decisions

## Context

The demo duplicates the Create, document-write and Session-allocation transport under `/api/demo/**`. Converging it onto the project routes forces choices with lasting consequences:

- **D0–D3.** The owner made these during requirements gathering (2026-11-25).
- **D4–D7.** The owner made these during the Design step (2026-11-25), after the seams were traced in source.
- **D8–D11.** The design chose these, following from D0–D7 and ADR 0025. Each one lists the alternatives it rejected.
- **D12.** The owner made this during the Break-down (2026-11-25), settling `architecture.md` open question 1.
- **Owner confirmation (2026-11-26).** The owner re-confirmed the decisions a tester made while standing in for the owner, and reversed D7. See the last section.

Everything else follows the proposal in `docs/ideas/demo-api-convergence.md`. `architecture.md` says how each decision is built.

## Options

**D0 – Scope.** (a) all batches A–E in one Specification; (b) A–C and E, with Sessions deferred; (c) A–B only.

**D1 – Demo Session on the shared route.** (a) a provider-free Session in the shared in-memory Session store, with Turn start refused as `unavailable`; (b) a scripted mock provider that runs canned Turns; (c) refuse Session creation in demo.

**D2 – `new-worktree` Create target in demo.** (a) report it unavailable in Create options and refuse it on Create with a typed code; (b) keep simulating it, with a mode-neutral `simulated` fact in the shared schemas.

**D3 – Fault-injection scenarios.** (a) a test-only injected port (a faulting in-memory operation port given as a Runtime dependency); (b) keep the `x-demo-scenario` header, accepted only under a test-only Runtime option.

**D4 – Create backend.** The project Create handlers call nine Engine functions directly, and the Engine's Create pipeline is bound to disk and Git (Project Home journal, workspace registry, binding, scaffold writer).

- (a) A Runtime-level `SpecificationCreation` port. Its Engine adapter wraps today's calls. Its in-memory adapter is the demo's Create, reshaped to the shared contract and reusing the Engine's pure rules.
- (b) The Engine's Create pipeline over in-memory ports, exported from `@nevo/specflow-engine/demo` like `openInMemoryWorkflow`.

**D5 – Session backend.**

- (a) The same coordinator and store Worker over an in-memory SQLite database (`:memory:`), plus catalogue-only provider drivers.
- (b) A separate TypeScript implementation of the store protocol, or of the coordinator.

**D6 – Why a demo provider cannot run.** None of the existing `ProviderDescriptor.reasonCode` values says "this Runtime runs no provider processes" honestly.

- (a) Add one mode-neutral code.
- (b) Reuse `NOT_ENABLED_ON_WORKSTATION`.
- (c) Give a reason text with no code.

**D7 – Seeded Sessions that show a running Turn or an open question.**

- (a) Keep them as read-only stored state, with cancel and answer refused.
- (b) Settle them to finished history, and drop the matching Session signals.

**D8 – Composition shape.**

- (a) One `RuntimeBackends` record, built by `projectBackends` or `demoBackends`, and passed to every feature unchanged.
- (b) Keep the per-dependency `demo?.x ?? engine…` ternaries and feature flags (`writeRoutes`) in `server/app.ts`.

**D9 – How a provider-free driver refuses a Turn.**

- (a) An optional driver capability `executesTurns: false`, checked by the coordinator before snapshot or admission.
- (b) The driver throws from its run or launch.
- (c) The coordinator refuses every provider that is not `ready` at Turn start.

**D10 – Where the faulting Create port is injected.**

- (a) As `RuntimeAppDependencies.specs.creation`, wrapping the in-memory adapter, from test-support code only.
- (b) As a `DemoEnvironment` option.

**D11 – Oracle for the demo's Git-disabled answers.**

- (a) The Git-disabled project Runtime, run by the dual-mode suite. The demo must equal it.
- (b) Values copied from the Engine into the demo source and its own tests.

**D12 – Times of the seeded Sessions.** The store Worker stamps `createdAt` and Turn times with its own clock.

- (a) An injectable, in-process seed clock that the store uses only while the demo seed runs.
- (b) Accept the Runtime start time as the seeded Sessions' times.

## Decision

- **D0: (a).** Full convergence in this Specification. The demo API reference is retired when the last demo route goes.
- **D1: (a).** The demo creates real, provider-free Session records through `POST /api/specs/:specId/sessions` and serves them through the managed Session routes. Starting a Turn is refused on the same route with a typed `unavailable` capability. Nothing invents a prompt, response or Turn.
- **D2: (a).** The demo creates Specifications only in its registered workspaces. `new-worktree` is unavailable with a reason, and the demo-only `simulated-worktree` location schema is removed. While writing the Specification, the reason was fixed to the existing Create options value (`newWorktree: { status: 'disabled', reason: 'git-disabled' }`) instead of a new one. The demo then reads as a Git-disabled project everywhere (see `backend.md` section 1). A `new-worktree` target is refused with `GIT_DISABLED`, the code a Git-disabled project's worktree step throws.
- **D3: (a).** Scenarios are reached only through an injected test port. No header or body field exists, and public schemas and OpenAPI carry nothing about scenarios.
- **D4: (a), owner.** A Runtime port, with no Engine change. Option (b) is truer to ADR 0025 by construction, but it means refactoring a disk- and Git-bound pipeline for a demo, which is more risk than the demo is worth. Drift between the two adapters is caught by the dual-mode suite (D11). The in-memory adapter must follow the Engine's observable rules: project-wide `operationId` replay, admission order, error classes and codes, UUID ids, and the Git-disabled stage sequence.
- **D5: (a), owner.** The demo gets the store's real rules, idempotency, reads and transactions. The only change to the store is a storage kind: the Worker opens `:memory:` instead of `<directory>/sessions.sqlite`. Option (b) would re-implement the store's rules and drift from them.
- **D6: (a), owner.** `PROVIDER_EXECUTION_DISABLED` ("This Runtime does not run provider processes") is added to `ProviderDescriptor.reasonCode`. It is mode-neutral: any Runtime that composes catalogue-only drivers returns it. It is documented in the Sessions reference, and the UI gets one hint string for it.
- **D7: (a), owner (2026-11-26).** This reverses the earlier (b), which the tester chose while standing in for the owner. Seeded Sessions are written into the store as their stored state, through store commands: a running agent (an active Turn), open questions and permission requests, failed Turns and finished history, each as the catalogue describes it. The demo catalogue keeps its Session-targeted `attention` signals and its `active` Session status, because the stored state now backs them. Task execution facts stay, because they are the workflow's under ADR 0025. The demo is a full product demo: it shows this state through the same components and contracts as a project. It never pretends to execute work and never returns a false success. Nothing advances a seeded Session. Turn start, an answer to a question or permission request, and cancel of a seeded running Turn are refused with `PROVIDER_UNAVAILABLE` through the driver capability (D9), and nothing is recorded. Reconcile and startup recovery leave a seeded Turn as stored.
- **D8: (a), design.** The composition root keeps exactly one mode choice: which backend builder runs. Option (b) keeps the branches this Specification exists to remove, and it lets the two modes' feature options drift apart.
- **D9: (a), design.** A capability of the driver, not of the mode, so no handler has a demo check. Option (b) refuses only after the Turn is admitted and stored, which breaks "no Turn is recorded". Option (c) changes project behaviour: a native provider whose readiness is still `unknown` before its first probe would be refused.
- **D10: (a), design.** A test dependency of the Runtime, in a `*.test-support.ts` module that production code never imports. Option (b) would put a fault seam into the shipped demo environment, which is close to the scenario seam D3 removes.
- **D11: (a), design.** The project Runtime is the definition of "Git-disabled". Copied values (b) go stale silently when the Engine changes.
- **D12: (a), owner.** Seeded Sessions keep their catalogue times (`DEMO_SEEDED_AT`), so they read in the same past as the seeded workflow (ADR 0025). The store clock runs inside the store Worker, so the seed time crosses the Worker boundary as data. The `create`, `start` and `fact` store commands take an optional in-process `at` time, like the existing in-process `create.sessionId` and `start.ids`. Only the demo seed sets it. Project composition never sends it, and no request schema carries it, so it is not reachable over HTTP. The owner accepted this mechanism at the breakdown review (2026-11-25).

## Consequences

- The UI loses its demo-only creation, document and Session code paths and its `runtimeMode` branches for them. Demo UX now shows exactly the project screens, with capability refusals where the demo cannot act. `dataMode` in `GET /api/runtime/info` stays, for the shell's badge only.
- The demo can no longer show a simulated new worktree, a live Session conversation or a simulated commit. Those effects are reported unavailable instead (D2, D6). Seeded running Turns, questions, permission requests and errors still show, as stored state that cannot be acted on (D7).
- The shared contracts gain one value (`PROVIDER_EXECUTION_DISABLED`, D6) and lose `StartSessionAction.path` and the whole `@nevo/specflow-contracts/demo` entry point. Create's new-worktree refusal and document commit states reuse existing values.
- The project Create handlers depend on a port instead of the Engine (D4). The project document and operation lists take sources (`architecture.md` sections 2 and 3). Project behaviour does not change, and the existing project tests are the proof.
- `SessionStorage` gains a `memory` kind and `SessionDriver` gains `executesTurns` (D5, D9). Both are available to project composition too, but nothing in project mode uses them yet.
- Scenario-driven tests change from HTTP inputs to injected ports (D3, D10). The `demoScenarios` Runtime option and `DEMO_INVALID_SCENARIO` go away.
- The decision is recorded as ADR 0027, which extends ADR 0025 to Create, document writes and Sessions.
- A scripted mock provider (D1 b) is still possible as a separate, later change behind the driver port. It would be a driver with `executesTurns` left unset.

## Owner confirmation (2026-11-26)

A tester stood in for the owner during this Specification's preparation (O1–O20 in the dogfood report). The owner reviewed those choices on 2026-11-26:

- **O1, archetype `architecture`: confirmed.** The Task type does not exempt an agent from the frontend rules. UI Tasks (`create-ui-project-form`, `documents-ui-one-client`, `sessions-ui-project-start`) follow the repository's UI implementation rules.
- **O2, Opus 5.5 at high effort: confirmed.**
- **O3, all batches A–E (D0): confirmed** as one coherent architectural change. The 11 Tasks deliver it in stages, so the Specification is not split.
- **O4 (D1), O5/O7 (D2), O6 (D3, D10), O9 (D5): confirmed.** The fault simulation stays out of the public API.
- **O8 (D4): confirmed, with a condition.** The `SpecificationCreation` port must not duplicate Engine rules. Adapters call or reuse the Engine's rules, and they do not restate them.
- **O10 (D6): conditional.** Before `PROVIDER_EXECUTION_DISABLED` is added, the implementer checks whether an existing `reasonCode` already represents a Runtime that runs no provider processes. A new code is added only if none does.
- **O11 (D7): reversed.** The seeded Sessions stay as stored state, not settled history. See D7.
- **O12/O13, the take-over of "Design the solution": accepted.** `architecture.md` and D4–D11 stand. Finished stages are not reopened.
- **O14/O19 (D12): confirmed, with a condition.** The seed clock must not affect the production execution path. Only the demo seed sets `at`.
- **O15–O18: accepted as temporary workarounds by the tester.** They are not product decisions.
- **O20, the 11 Tasks: confirmed.**
