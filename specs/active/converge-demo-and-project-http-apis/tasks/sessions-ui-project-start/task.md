# Use the project New Session screen in both modes

Batch D, UI side. Source: `architecture.md` section 7, `behaviour.md` "New Session", D6. It closes the transitional gap described in `sessions-demo-composition-and-seed`: after it, every demo Session is created through the composed route and shows in the list and associations.

## Scope

- `NewSessionScreen` uses the project start source: providers from `GET /api/session-providers`, create through `POST /api/specs/:specId/sessions`. The UI stops reading `startSession.path`. Delete `useDemoStartSource`, `DemoNewSession`, `features/sessions/api.demo.ts` and `createDemoSessionsApi` in `services/index.tsx`. `sessionsApi` is the composed create client plus the managed Session reads.
- Remove the remaining UI imports of `@nevo/specflow-contracts/demo`. Retype them to the shared Sessions and Create contracts, or delete what only the demo start used:
  - `features/sessions/api.ts`: type `SessionsApi` with the shared request and result (`CreateContextSession` and its result, the managed Session snapshot) instead of `DemoSessionInput`, `DemoSessionResult` and `DemoSessionDetail`;
  - `features/sessions/recovery/sessionRecoveryStore.ts` (used by `SessionStateProvider`): stores the shared create request;
  - `features/sessions/start/catalogue/fromDemoCatalogue.ts` and its test (exported from `features/sessions/index.ts`, used by `startCatalogue.ts`): replaced by the catalogue from `GET /api/session-providers`, or retyped if a project path still needs it;
  - `app/contracts/ConnectedConsistency.stories.tsx` (`DemoSessionDetail`);
  - `features/specs/creation/new-session/demoStart.stories-support.tsx`, `demoStartCatalogue.stories-support.ts` and `NewSessionScreen.test.tsx`: switched to shared fixtures, or deleted with the demo start.
- Add one hint string for `reasonCode: 'PROVIDER_EXECUTION_DISABLED'` next to the existing `reasonCode` hints.
- The Session screen shows a provider-free Session as unavailable, with its reason visible. It has no prompt box that can send and no telemetry values. A Turn refused with `PROVIDER_UNAVAILABLE` is shown as for any unavailable provider.
- Demo-flavoured stories use the shared clients with demo fixtures.

## Done when

- A source search finds none of the deleted names, no `startSession.path` read, and no `runtimeMode` branch for Session create or the start screen.
- None of the files named above, nothing under `features/sessions`, and no file under `features/specs/creation/new-session` or `app/contracts` imports `@nevo/specflow-contracts/demo`. With `create-ui-project-form`, this leaves `packages/specflow-ui` importing nothing from it, which `remove-demo-transport` checks.
- In `--demo`: the provider, model, mode and effort choices list the demo fixtures, each marked as unable to run with its reason. Starting a Session opens its screen in the unavailable state, and the new Session shows in the Session list and in the Specification's Sessions. The seeded Sessions show their stored state (D7, owner 2026-11-26): a running agent, open questions and permission requests, errors and history, in the same components as a project. Acting on them (send, answer, cancel) shows the `PROVIDER_UNAVAILABLE` refusal with its reason, and nothing reads as a success.
- UI tests and Storybook pass.

## Owner acceptance notes (2026-11-26)

- **O1, UI rules apply.** This is a UI Task. Its Task type does not exempt the agent from the frontend rules. The implementer follows the `implementer-ui` profile's rules (`.nevo/agents/definitions/implementer-ui.yaml`) and loads its required documents, among them `design-system.principles.ui-ux-guidelines`, `design-system.implementation.react.component-guidelines` and `design-system.implementation.storybook.guidelines`. The reviewer checks the change against them.
