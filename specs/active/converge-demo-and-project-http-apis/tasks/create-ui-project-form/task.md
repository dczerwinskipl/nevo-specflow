# Use the project Create form in both modes

Batch C, UI side. Source: `architecture.md` section 7, `behaviour.md` "New Specification".

## Scope

- `CreateRuntimeGate` and `CreateSpecificationScreen` render the project form in both modes. The archetype catalogue comes from `GET /api/specs/archetypes`, the providers from `GET /api/session-providers`, and the workspaces from `GET /api/workspaces`.
- Delete `CreateDemoForm`, `features/specs/creation/api/api.demo.ts`, `useCreateDemoSpecification`, `classifyDemoCreateFailure`, the demo branch of `operationKind.ts`, and `demoCreationApi` in `services/index.tsx`.
- Remove the Create code's imports of `@nevo/specflow-contracts/demo`. Delete the modules only the demo form uses, or retype them to the shared contracts if the project form uses them:
  - `form/createReadiness.ts` and its test (used only by `CreateDemoForm`);
  - `operation/creationPipeline.ts` and its test (used only by `useCreateDemoSpecification` and `classifyDemoCreateFailure`);
  - `options/CreateAgentSection.tsx` and its test (used only by `CreateDemoForm`).
- Retype the Create stories and their fixtures to the shared Create types: `CreateSpecificationScreen.stories.tsx`, `options/creationCatalogue.stories-support.ts` (`DemoCatalogue`) and `options/creationOptions.stories-support.ts` (`DemoCreateOptions`, `DemoCreatedSpec`). The many project tests that import these fixtures keep passing.

## Not in this Task

- `features/specs/creation/new-session/*` and the Sessions client (`sessions-ui-project-start`).

## Done when

- A source search finds none of the deleted names and no `runtimeMode` branch for Create, Create options, archetypes, inspection or progress.
- No file under `features/specs/creation` outside `new-session/` imports `@nevo/specflow-contracts/demo`.
- In `--demo`: the form offers the demo workspaces and archetypes, and "New worktree" shows as unavailable with the Git-disabled explanation. Progress, the Operations panel and replay behave as in a project. After Create, the new Specification opens.
- UI tests and Storybook pass.

## Owner acceptance notes (2026-11-26)

- **O1, UI rules apply.** This is a UI Task. Its Task type does not exempt the agent from the frontend rules. The implementer follows the `implementer-ui` profile's rules (`.nevo/agents/definitions/implementer-ui.yaml`) and loads its required documents, among them `design-system.principles.ui-ux-guidelines`, `design-system.implementation.react.component-guidelines` and `design-system.implementation.storybook.guidelines`. The reviewer checks the change against them.
