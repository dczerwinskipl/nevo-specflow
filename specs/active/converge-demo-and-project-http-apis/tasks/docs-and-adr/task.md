# Record the convergence in the docs and ADR 0027

Batch E, documentation. Source: overview "Affected Areas" (Docs) and acceptance criterion 9, `architecture.md` section 8 item 4, `decisions.md`.

`remove-demo-transport` already corrects the pages that described the removed `/api/demo/**` transport as current, and deletes the demo API reference. This Task records the decision and states the demo's refusals in the shared references.

## Scope

- Write ADR 0027, "Demo serves the project HTTP API". It extends ADR 0025 to Create, document writes and Sessions, and records D0–D12 in short.
- Mark `docs/ideas/demo-api-convergence.md` superseded, with a link to the ADR.
- Update the Specification operations, Documents and Sessions references. Mention the demo only through its capability refusals: Git-disabled Create options and the `GIT_DISABLED` refusal, commit state `not-applicable`, `MANUAL_COMMIT_UNAVAILABLE`, provider-free Sessions with `PROVIDER_EXECUTION_DISABLED`, and Turn start refused with `PROVIDER_UNAVAILABLE`.
- If demo data and limitations are still worth describing for a user, add a short demo mode guide (seeded showcase, reset on restart, what is unavailable). Otherwise say in the Task's result why none was added.
- Check that nothing in `docs/` still describes `x-demo-scenario`, `demoScenario`, `CreateDemoForm`, a simulated worktree or a simulated commit as current.

## Done when

- The documentation index and the docs check pass.
- ADR 0027 is listed in the ADR index, and ADR 0025 links to it.
- `grep -r "/api/demo\|x-demo-scenario\|demoScenario\|CreateDemoForm" docs/` finds only ADR or idea history.
