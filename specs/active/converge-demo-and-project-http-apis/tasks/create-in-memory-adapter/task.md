# Serve Create in demo over an in-memory `SpecificationCreation`

Batch C, step 2. Source: `architecture.md` sections 2 and 5, `backend.md` sections 2, 3 and 5, D2, D3, D4, D10 and D11.

## Scope

- Add `createMemorySpecificationCreation(state, documents)` in `features/specs/demo/creation.ts`. It follows the Engine's observable rules:
  - `archetypes()` returns the demo catalogue the demo serves today, including the demo-only owner archetype `cross-module` (`demo/catalogue.ts`), in the shared archetype catalogue shape with its revision;
  - a project-wide `operationId` journal with `fingerprintInput`, giving `CREATE_CONFLICT` and `CREATE_RECOVERY_REQUIRED`;
  - the catalogue and archetype check order, including `CATALOGUE_STALE` for a stale catalogue revision;
  - `new-worktree` refused with `GitCapabilityError('GIT_DISABLED')`, and the registry codes for an unknown workspace;
  - a scaffold that is validated first and then stored in one step;
  - `randomUUID()` ids;
  - the Git-disabled `existing` stage sequence (`specificationCreateSteps('existing', false)`), yielding between stages so `Prefer: respond-async` gets a 202. The implementer pins the exact stage names from the Engine (`architecture.md` open question 2).
- `options()` returns the Git-disabled read. Remove the simulated linked worktrees and branches from the demo seed, along with `DemoLocation` and `simulated-worktree`.
- Composition: the demo passes this adapter and the operation progress registry. `archetypes`, `create-options`, `POST /api/specs`, inspection, SSE and `GET /api/specs/operations` are then the shared routes in demo too.
- Add `faultingCreation(base, plan)` in `features/specs/demo/faulting-creation.test-support.ts` (`hold`, `fail`, `recovery-required`, `options-fail`). It wraps any `SpecificationCreation`, the Engine adapter as well as the in-memory one. Migrate the pending, slow, failing, recovery and options-failure tests (`create-progress`, `operations-list`) to inject it as `RuntimeAppDependencies.specs.creation`.
- Git-shaping scenarios (`git-disabled`, `git-unavailable`, `protected-primary`, `branch-taken`, `stale-workspace`, `pin-drift` and the like): for each one, confirm that a project-mode Create test covers the rule, or move the test there. Only then delete it.
- Extend the dual-mode suite with Create: success, 201/202, replay, changed-input conflict (`CREATE_CONFLICT`), stale catalogue revision (`CATALOGUE_STALE`), `new-worktree` refusal (`GIT_DISABLED`), unknown ids, forbidden capability, body limits, the SSE stages, and failure after acceptance. The failure case injects `faultingCreation(base, { fail })` over each Runtime's own port and checks that the inspection reads `failed` and that a replay returns the stored failure.

## Not in this Task

- The UI switch (`create-ui-project-form`).
- Deleting the `/api/demo/**` Create routes and the scenario seam (`remove-demo-transport`).

## Done when

- The dual-mode Create suite passes in all three Runtimes. Demo answers equal the Git-disabled project's.
- `GET /api/specs/archetypes` in demo lists the same archetypes as `GET /api/demo/specification-creation` did, `cross-module` included.
- A refused or failed demo Create leaves the in-memory state unchanged (test).
- Every migrated scenario test passes through the injected port. Each Git-shaping scenario removed from the demo has a named project-mode test for its rule.
- The project Create tests pass without modification.

## Owner acceptance notes (2026-11-26)

- **O8, no duplicated Engine rules.** The `SpecificationCreation` port is confirmed on condition that it does not duplicate Engine rules. An adapter calls the Engine, or reuses its exported pure rules (fingerprints, check order, error classes and codes, templates, stage lists). It does not restate a rule in its own code. A rule the in-memory adapter needs and cannot import is reported as a gap, not copied. The reviewer checks this.
