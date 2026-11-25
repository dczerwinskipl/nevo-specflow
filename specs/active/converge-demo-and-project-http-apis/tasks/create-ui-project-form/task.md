# Use the project Create form in both modes

Batch C, UI side. Source: `architecture.md` section 7, `behaviour.md` "New Specification".

## Scope

- `CreateRuntimeGate` and `CreateSpecificationScreen` render the project form in both modes. The archetype catalogue comes from `GET /api/specs/archetypes`, the providers from `GET /api/session-providers`, and the workspaces from `GET /api/workspaces`.
- Delete `CreateDemoForm`, `features/specs/creation/api.demo.ts`, `useCreateDemoSpecification`, `classifyDemoCreateFailure`, the demo branch of `operationKind.ts`, and `demoCreationApi` in `services/index.tsx`.
- Demo-flavoured stories use the shared clients with demo fixtures.

## Done when

- A source search finds none of the deleted names and no `runtimeMode` branch for Create, Create options, archetypes, inspection or progress.
- In `--demo`: the form offers the demo workspaces, and "New worktree" shows as unavailable with the Git-disabled explanation. Progress, the Operations panel and replay behave as in a project. After Create, the new Specification opens.
- UI tests and Storybook pass.
