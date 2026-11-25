# Compose the Runtime from one `RuntimeBackends` record

Batch E, composition refactor. Source: `architecture.md` section 1, D8.

## Scope

- Add `RuntimeBackends` (`projectId`, `taskEngine`, `specs`, `creation`, `documents`, `sessions`, `associationTargets`, `workspaces`, and the project-only extras) with two builders: `projectBackends(engine, config, deps)` in `server/project-backends.ts`, and `demoBackends(createDemoRuntime(env))` in the demo module.
- `server/app.ts` registers every feature once, with the same options in both modes and from the record. The only mode choice left is which builder runs. The remaining `demo?.x ?? engine…` ternaries and `demo ? {} : …` branches go away.
- The project-only features (agent step execution, documentation search, retry commit) are still composed only by `projectBackends`, and their routes answer as unavailable without a backend, as today.
- `dependencies.dataMode` still feeds `GET /api/runtime/info`. The test overrides of `RuntimeAppDependencies` keep their meaning.

## Done when

- `server/app.ts` has exactly one mode branch: the builder choice. A source search finds no other `demo` conditional in `server/app.ts` or in a feature's handler.
- The route census, the dual-mode suites and every existing Runtime test pass without modification.
