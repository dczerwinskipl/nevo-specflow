# Let the Sessions feature run provider-free over an in-memory store

Batch D, step 1: mode-neutral building blocks, not yet composed into the demo. Source: `architecture.md` sections 4 and 6, `backend.md` section 4, D5, D6, D9 and D12.

## Scope

- **Storage.** `SessionStorage` becomes `{ kind: 'directory'; directory; projectId; workspace? } | { kind: 'memory'; projectId }`. With `memory`, the Worker opens `new DatabaseSync(':memory:')` and skips `mkdir` and the WAL pragma. The schema, owner fence and commands stay as they are. `openSessionStore` checks `isAbsolute` only for `directory`.
- **Seed clock (D12).** The store accepts an optional in-process clock that it uses for `createdAt` and Turn times while it is set. Only the demo seed will pass it. It is not reachable over HTTP or configuration.
- **Driver capability (D9).** `SessionDriver` gains the optional `executesTurns?: false`. In `coordinator.start` (after the replay lookup, before snapshot and admission) and in `respond`, a driver with `executesTurns === false` fails with `SessionError('PROVIDER_UNAVAILABLE')`. That means no Turn, history entry, dispatch intent or telemetry.
- **Catalogue-only driver.** Add `createCatalogueOnlyDriver(fixture)` in `features/sessions/providers/catalogue-only.ts`. `describe()` returns the fixture's modes, models and efforts with `readiness: 'unavailable'`, `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` and a reason text. `validate()` checks the selection as the mock driver does, and never probes or spawns.
- **Availability.** `createSessionsFeature` computes the coordinator's `available` flag as "a configured provider is enabled, or the backend composed drivers". Project composition passes no backend drivers, so its value does not change.
- **Contract.** `ProviderDescriptorSchema.reasonCode` gains `PROVIDER_EXECUTION_DISABLED` ("This Runtime does not run provider processes"). Document it in the Sessions reference as mode-neutral.

## Done when

- Unit tests cover: a memory store that creates, reads and replays like the directory store and writes nothing to disk; Turn start and respond on a catalogue-only driver refused with `PROVIDER_UNAVAILABLE`, with no Turn or history row stored; Session create admitted through the catalogue-only driver; descriptors carrying `PROVIDER_EXECUTION_DISABLED`; seed-clock times applied only while the clock is set.
- The existing Sessions, coordinator and store tests pass without modification.
- The contract test accepts the new `reasonCode`.
