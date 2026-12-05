# Use the project documents client in both modes

Batch B, UI side. Source: `architecture.md` section 7, `behaviour.md` "Documents".

It depends on `create-in-memory-adapter` as well as on the write routes. `projectDocumentsApi.catalogue` reads `GET /api/specs/archetypes` (`features/documents/api.project.ts`), and in demo that route answers 503 `ENGINE_UNAVAILABLE` until the in-memory `SpecificationCreation` is composed. Switching earlier would leave the demo documents screen without its catalogue.

## Scope

- `useDocumentsApi` always returns `projectDocumentsApi`. `DocumentsLayout` loses its mode key.
- Delete `demoDocumentsApi` from `services/index.tsx`, `features/documents/api.demo.ts`, and every demo-only documents client code path.
- Remove `DocumentsApi.emulated` (`features/documents/api.ts`) and its branch in `DocumentsWorkspace.tsx` (the `demo-scope` action and the demo notice it opens), with the notice's strings if nothing else uses them. Update the stories that set it (`SpecFlowShell.stories.tsx`, `DocumentsArchetypes.stories.tsx`).
- Stories and UI tests render the documents screens from the same components, with demo fixtures served through the shared client.

## Done when

- A source search finds no `demoDocumentsApi`, no `emulated` on the documents client, and no `runtimeMode` branch for document operations.
- In `--demo`: the documents screen shows the archetype catalogue (including the demo owner archetype). Save, add, rename, move, classify and delete work through the project controls. Commit state reads as in a Git-disabled project, and manual commit is not offered. Stale-revision and validation refusals show the project messages.
- UI tests and Storybook pass.

## Owner acceptance notes (2026-11-26)

- **O1, UI rules apply.** This is a UI Task. Its Task type does not exempt the agent from the frontend rules. The implementer follows the `implementer-ui` profile's rules (`.nevo/agents/definitions/implementer-ui.yaml`) and loads its required documents, among them `design-system.principles.ui-ux-guidelines`, `design-system.implementation.react.component-guidelines` and `design-system.implementation.storybook.guidelines`. The reviewer checks the change against them.
