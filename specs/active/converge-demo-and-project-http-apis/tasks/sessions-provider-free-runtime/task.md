# Let the Sessions feature run provider-free over an in-memory store

Batch D, step 1: mode-neutral building blocks, not yet composed into the demo. Source: `architecture.md` sections 4 and 6, `backend.md` section 4, D5, D6, D9 and D12.

## Scope

- **Storage.** `SessionStorage` becomes `{ kind: 'directory'; directory; projectId; workspace? } | { kind: 'memory'; projectId }`. With `memory`, the Worker opens `new DatabaseSync(':memory:')` and skips `mkdir` and the WAL pragma. The schema, owner fence and commands stay as they are. `openSessionStore` checks `isAbsolute` only for `directory`.
- **Seed clock (D12).** The store clock is the Worker's `now()` (`persistence/worker.ts`), so a function cannot be passed to it. The seed time crosses the Worker boundary as data instead:
  - The `create`, `start` and `fact` store commands gain an optional in-process field `at?: string` (ISO time). It follows the existing in-process-only fields `create.sessionId` and `start.ids`: the coordinator and the HTTP handlers never set it, and no request schema carries it.
  - While the Worker runs a command that carries `at`, its `now()` returns that value for the command's transaction, so `createdAt`, Turn times, history entry times and `updatedAt` written by it read that time. A command without `at` uses the wall clock as today.
  - Only the demo seed sends `at` (`sessions-demo-composition-and-seed`). Project composition never does.
- **Driver capability (D9).** `SessionDriver` gains the optional `executesTurns?: false`. In `coordinator.start` (after the replay lookup, before snapshot and admission) and in `respond`, a driver with `executesTurns === false` fails with `SessionError('PROVIDER_UNAVAILABLE')`. That means no Turn, history entry, dispatch intent or telemetry.
- **Catalogue-only driver.** Add `createCatalogueOnlyDriver(fixture)` in `features/sessions/providers/catalogue-only.ts`. `describe()` returns the fixture's modes, models and efforts with `readiness: 'unavailable'`, `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` and a reason text. `validate()` checks the selection as the mock driver does, and never probes or spawns.
- **Availability.** `createSessionsFeature` computes the coordinator's `available` flag as "a configured provider is enabled, or the backend composed drivers". Project composition passes no backend drivers, so its value does not change.
- **Contract.** `ProviderDescriptorSchema.reasonCode` gains `PROVIDER_EXECUTION_DISABLED` ("This Runtime does not run provider processes"). Document it in the Sessions reference as mode-neutral.

## Done when

- Unit tests cover:
  - a memory store that creates, reads and replays like the directory store and writes nothing to disk;
  - Turn start and respond on a catalogue-only driver refused with `PROVIDER_UNAVAILABLE`, with no Turn or history row stored;
  - Session create admitted through the catalogue-only driver;
  - descriptors carrying `PROVIDER_EXECUTION_DISABLED`;
  - the seed clock: `create` (with `sessionId`), `start` (with `ids`) and an `outcome` fact that carry `at` store that time on the Session, the Turn and its history entries, and a later command without `at` uses the wall clock.
- The existing Sessions, coordinator and store tests pass without modification.
- The contract test accepts the new `reasonCode`.
