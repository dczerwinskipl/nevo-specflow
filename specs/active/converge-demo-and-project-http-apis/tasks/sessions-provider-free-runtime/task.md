# Let the Sessions feature run provider-free over an in-memory store

Batch D, step 1: mode-neutral building blocks, not yet composed into the demo. Source: `architecture.md` sections 4 and 6, `backend.md` section 4, D5, D6, D9 and D12.

## Scope

- **Storage.** `SessionStorage` becomes `{ kind: 'directory'; directory; projectId; workspace? } | { kind: 'memory'; projectId }`. With `memory`, the Worker opens `new DatabaseSync(':memory:')` and skips `mkdir` and the WAL pragma. The schema, owner fence and commands stay as they are. `openSessionStore` checks `isAbsolute` only for `directory`.
- **Seed clock (D12).** The store clock is the Worker's `now()` (`persistence/worker.ts`), so a function cannot be passed to it. The seed time crosses the Worker boundary as data instead:
  - The `create`, `start` and `fact` store commands gain an optional in-process field `at?: string` (ISO time). It follows the existing in-process-only fields `create.sessionId` and `start.ids`: the coordinator and the HTTP handlers never set it, and no request schema carries it.
  - While the Worker runs a command that carries `at`, its `now()` returns that value for the command's transaction, so `createdAt`, Turn times, history entry times and `updatedAt` written by it read that time. A command without `at` uses the wall clock as today.
  - Only the demo seed sends `at` (`sessions-demo-composition-and-seed`). Project composition never does.
- **Driver capability (D9).** `SessionDriver` gains the optional `executesTurns?: false`. In `coordinator.start` (after the replay lookup, before snapshot and admission), in `respond` and in `cancel` of an active Turn, a driver with `executesTurns === false` fails with `SessionError('PROVIDER_UNAVAILABLE')`. That means no Turn, history entry, dispatch intent, telemetry or state change. A Session of such a driver can hold a stored active Turn (the demo seed, D7), so `reconcile` and startup recovery leave that Turn as stored. The implementer pins how recovery treats an active Turn with no dispatch intent and guards it by the capability, not by a mode check.
- **Catalogue-only driver.** Add `createCatalogueOnlyDriver(fixture)` in `features/sessions/providers/catalogue-only.ts`. `describe()` returns the fixture's modes, models and efforts with `readiness: 'unavailable'`, `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` and a reason text. `validate()` checks the selection as the mock driver does, and never probes or spawns.
- **Availability.** `createSessionsFeature` computes the coordinator's `available` flag as "a configured provider is enabled, or the backend composed drivers". Project composition passes no backend drivers, so its value does not change.
- **Contract.** `ProviderDescriptorSchema.reasonCode` gains `PROVIDER_EXECUTION_DISABLED` ("This Runtime does not run provider processes"). Document it in the Sessions reference as mode-neutral.

## Done when

- Unit tests cover:
  - a memory store that creates, reads and replays like the directory store and writes nothing to disk;
  - Turn start and respond on a catalogue-only driver refused with `PROVIDER_UNAVAILABLE`, with no Turn or history row stored;
  - cancel of a stored active Turn on a catalogue-only driver refused with `PROVIDER_UNAVAILABLE`, and reconcile and a store restart leaving that Turn active;
  - Session create admitted through the catalogue-only driver;
  - descriptors carrying `PROVIDER_EXECUTION_DISABLED`;
  - the seed clock: `create` (with `sessionId`), `start` (with `ids`) and the facts the seed writes (interaction requests and outcomes) that carry `at` store that time on the Session, the Turn and its history entries, and a later command without `at` uses the wall clock.
- The existing Sessions, coordinator and store tests pass without modification.
- The contract test accepts the new `reasonCode`.

## Owner acceptance notes (2026-11-26)

- **O10, check existing codes first.** Before adding `PROVIDER_EXECUTION_DISABLED`, check every existing `ProviderDescriptor.reasonCode` value. If one already represents a Runtime that runs no provider processes, use it and drop the new code (and update D6, `backend.md` and the dependent Tasks). Add the new code only if none does. Record the result of the check in the change.
- **O14, no production-path effect.** The seed clock must not affect the production execution path. A command without `at` behaves exactly as today. The coordinator, the HTTP handlers and project composition never set `at`, and no request schema carries it. The existing store and coordinator tests pass without modification.
