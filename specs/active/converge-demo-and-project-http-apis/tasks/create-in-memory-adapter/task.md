# Serve Create in demo over an in-memory `SpecificationCreation`

Batch C, step 2. Source: `architecture.md` sections 2 and 5, `backend.md` sections 2, 3 and 5, D2, D3, D4, D10 and D11.

## Scope

- Add `createMemorySpecificationCreation(state, documents)` in `features/specs/demo/creation.ts`. It follows the Engine's observable rules:
  - a project-wide `operationId` journal with `fingerprintInput`, giving `CREATE_CONFLICT` and `CREATE_RECOVERY_REQUIRED`;
  - the catalogue and archetype check order;
  - `new-worktree` refused with `GitCapabilityError('GIT_DISABLED')`, and the registry codes for an unknown workspace;
  - a scaffold that is validated first and then stored in one step;
  - `randomUUID()` ids;
  - the Git-disabled `existing` stage sequence (`specificationCreateSteps('existing', false)`), yielding between stages so `Prefer: respond-async` gets a 202. The implementer pins the exact stage names from the Engine (`architecture.md` open question 2).
- `options()` returns the Git-disabled read. Remove the simulated linked worktrees and branches from the demo seed, along with `DemoLocation` and `simulated-worktree`.
- Composition: the demo passes this adapter and the operation progress registry. `archetypes`, `create-options`, `POST /api/specs`, inspection, SSE and `GET /api/specs/operations` are then the shared routes in demo too.
- Add `faultingCreation(base, plan)` in `features/specs/demo/faulting-creation.test-support.ts` (`hold`, `fail`, `recovery-required`, `options-fail`). Migrate the pending, slow, failing, recovery and options-failure tests (`create-progress`, `operations-list`) to inject it as `RuntimeAppDependencies.specs.creation`.
- Git-shaping scenarios (`git-disabled`, `git-unavailable`, `protected-primary`, `branch-taken`, `stale-workspace`, `pin-drift` and the like): for each one, confirm that a project-mode Create test covers the rule, or move the test there. Only then delete it.
- Extend the dual-mode suite with Create: success, 201/202, replay, changed-input conflict, `new-worktree` refusal, unknown ids, forbidden capability, body limits, and the SSE stages.

## Not in this Task

- The UI switch (`create-ui-project-form`).
- Deleting the `/api/demo/**` Create routes and the scenario seam (`remove-demo-transport`).

## Done when

- The dual-mode Create suite passes in all three Runtimes. Demo answers equal the Git-disabled project's.
- A refused or failed demo Create leaves the in-memory state unchanged (test).
- Every migrated scenario test passes through the injected port. Each Git-shaping scenario removed from the demo has a named project-mode test for its rule.
- The project Create tests pass without modification.
