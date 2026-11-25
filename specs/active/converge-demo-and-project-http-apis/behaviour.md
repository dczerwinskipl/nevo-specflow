# Behaviour: what a demo user sees

The demo now shows the project screens for creating a Specification, editing its documents and starting a Session. Where the demo cannot act, the screen says so before the user tries, using the same states a project Runtime uses for the same limitation. The UI has no demo branch for these screens.

## New Specification

- The project Create form is shown in demo, not `CreateDemoForm`. It offers the demo's registered workspaces. "New worktree" is shown as unavailable with the Git-disabled explanation. Nothing presents a simulated worktree, path or branch as created.
- Create progress, the Operations panel and replay after a lost response behave as in a project. Steps that need Git are not shown, as in a Git-disabled project.
- After Create, the user lands on the new Specification. Its documents open and save in the same screens as in project mode.

## Documents

- Save, add, rename, move, classify and delete work in demo where the document tree allows them, through the same controls as in project mode.
- Commit state reads as it does in a Git-disabled project. No "committed" or "pending commit" state appears, and manual commit is not offered.
- Stale-revision and validation refusals show the same messages as in project mode.

## New Session

- The project New Session screen is shown in demo, not the demo start source. The provider, model, mode and effort choices list the demo's fixtures, and each provider is marked as unable to run here, with its reason.
- Starting the Session creates it and opens the Session screen. The Session is shown as unavailable: no prompt box that can send, no invented conversation, no telemetry values. The reason is visible.
- If the user still tries to start a Turn (for example through a stale screen), the refusal is shown as for any provider that is unavailable.

## Unchanged

- The seeded showcase (Specifications at different steps, Tasks in each state, document content, the seeded Session conversations from the demo catalogue) still appears on first start, and resets on Runtime restart.
- Workflow, Tasks and Task documents behave as under ADR 0025.

## Verification

- Storybook and the UI tests render these screens from one set of components. Demo-flavoured stories use the shared clients with demo fixtures, not demo clients.
- A manual walkthrough of `--demo` covers creating a Specification, editing and organizing its documents, and starting a Session. Every unavailable action shows its reason and no simulated success.
