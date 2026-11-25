# Serve the document write routes in both modes

Batch B, Runtime side. Source: `architecture.md` section 3, `backend.md` sections 1–3 and 7, D8 and D11.

## Scope

- Add `createDemoDocumentWriteSource(documents, catalogue, projectId)` in `features/documents/demo/write-source.ts`. It implements `DocumentWriteSource` over the existing planners in `demo/writes.ts`, and answers every method as a Git-disabled Engine source does: commit state `not-applicable` / `git-disabled`, an empty uncommitted ledger, and the same manual-commit (`MANUAL_COMMIT_UNAVAILABLE`, cause `git-disabled`), flush, retry and abandon answers.
- `registerDocumentOperationList` takes `sources: readonly OperationListSource[]` instead of the Engine. The project passes `createDocumentOperationSource(engine)` and `createManualCommitOperationSource(engine)`. The demo passes a document-change source over its operation records, and that source lists nothing once the demo's writes have settled.
- Register the write routes in both modes. Pass the demo write source from the composition root.
- Remove the simulated commit: `writeRoutes`, `DemoDocumentsOptions.commitLatencyMs`, and `DemoEnvironmentOptions.documentCommitLatencyMs` with its forwarding in `createDemoEnvironment` (`demo/index.ts`), plus any caller or test that sets it.
- Build the **dual-mode suite harness**: one HTTP suite run against a project Runtime with Git enabled, a project Runtime with Git disabled, and a demo Runtime. The Git-disabled project run is the oracle (D11). Add the documents suite: success, replay, changed-input conflict, stale revision, unknown and cross-Specification ids, each forbidden capability, body limits and partial failure. It covers every documents row of the `backend.md` section 2 table.
- Write the Git-disabled bodies and codes of `uncommitted`, `commit`, `document-commits/flush`, `retry` and `abandon` that the suite observes into `backend.md` section 2 (`architecture.md` open question 3).

## Not in this Task

- The UI switch (`documents-ui-one-client`).
- Deleting `features/documents/demo/endpoints.ts` (`remove-demo-transport`). The demo routes keep working until then.
- `onPathsChanged → sessions.refreshDocuments`. It goes with the demo Session detail (`remove-demo-transport`).

## Done when

- The dual-mode documents suite passes in all three Runtimes. In demo, status, body schema and error code equal those of the Git-disabled project.
- A refused or failed demo write leaves the in-memory documents and the unrelated seed data unchanged (test).
- The existing project document tests pass without modification.
- A source search finds no `writeRoutes`, `commitLatencyMs` or `documentCommitLatencyMs` in `packages/specflow-runtime`.
