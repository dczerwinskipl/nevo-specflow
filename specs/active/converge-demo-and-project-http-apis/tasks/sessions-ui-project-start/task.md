# Use the project New Session screen in both modes

Batch D, UI side. Source: `architecture.md` section 7, `behaviour.md` "New Session", D6.

## Scope

- `NewSessionScreen` uses the project start source: providers from `GET /api/session-providers`, create through `POST /api/specs/:specId/sessions`. Delete `useDemoStartSource`, `DemoNewSession`, `features/sessions/api.demo.ts` and `createDemoSessionsApi` in `services/index.tsx`. `sessionsApi` is the composed create client plus the managed Session reads.
- Add one hint string for `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` next to the existing `reasonCode` hints.
- The Session screen shows a provider-free Session as unavailable, with its reason visible. It has no prompt box that can send and no telemetry values. A Turn refused with `PROVIDER_UNAVAILABLE` is shown as for any unavailable provider.
- Demo-flavoured stories use the shared clients with demo fixtures.

## Done when

- A source search finds none of the deleted names and no `runtimeMode` branch for Session create or the start screen.
- In `--demo`: the provider, model, mode and effort choices list the demo fixtures, each marked as unable to run with its reason. Starting a Session opens its screen in the unavailable state. The seeded Sessions show as finished history.
- UI tests and Storybook pass.
