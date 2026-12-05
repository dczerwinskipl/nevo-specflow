# Verify create-port-engine-adapter on Linux and fix what fails

Follow-up to the completed Task `create-port-engine-adapter` (Implement commit `d2c57b34`, Review commit
`33ed6c6b`). That Task stays completed. Its Review approved the change, but the real-Git create tests
were left unverified: `create-async.http` and `create.http` timed out on the Windows machine, and
`create-async` failed the same way on the unchanged baseline.

## Scope

- Run the real-Git create tests on Linux with `tools/dev/linux-test.sh`:
  - `packages/specflow-runtime/test/specs/create-async.http.test.ts`;
  - `packages/specflow-runtime/test/specs/create.http.test.ts`.
- Fix any failure the run finds, in the code that `create-port-engine-adapter` changed or in the
  tests, whichever is at fault. Keep the port's behaviour as that Task defined it (no behaviour change).

## Not in this Task

- Changing or reopening `create-port-engine-adapter`.
- Windows timeouts that also occur on the unchanged baseline, unless they reproduce on Linux.

## Done when

- `create-async.http` and `create.http` pass on Linux through `tools/dev/linux-test.sh`.
- The results are reported in this Task's hand-off: the command, the pass/fail counts and any fix made.
