# Put Specification creation behind a `SpecificationCreation` port

Batch C, step 1: a refactor with no behaviour change. Source: `architecture.md` section 2, D4 and D10.

## Scope

- Add the `SpecificationCreation` interface in `features/specs/create/port.ts` (`archetypes`, `options`, `willCommit`, `defaultTarget`, `create`, `inspect`, `row`, `operations`).
- Add `createEngineSpecificationCreation(engine)` in `features/specs/create/engine-creation.ts`. It moves today's Engine calls behind the port.
- The Create endpoint, `runCreate` and `registerSpecsOperationList` take the port, or `creation.operations`, instead of `SpecFlowEngine`. Admission, the 201/202 race, progress, ETag, error mapping and the `ENGINE_UNAVAILABLE` 503 when no port is given stay where they are.
- `RuntimeAppDependencies` gains the `specs.creation` override (D10).

## Not in this Task

- The in-memory adapter and the demo registration (`create-in-memory-adapter`).

## Done when

- The existing project Create, Create options, archetype, inspection, progress and operation-list tests pass without modification.
- No file under `features/specs/create` except `engine-creation.ts` imports an Engine Create function.
