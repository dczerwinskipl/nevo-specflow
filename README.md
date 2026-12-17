<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/nevo-specflow-repository-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/brand/nevo-specflow-repository-light.svg">
    <img alt="Nevo SpecFlow" src="./assets/brand/nevo-specflow-repository-light.svg" width="320">
  </picture>
</p>

<p align="center"><strong>Spec-driven development with configurable workflows.</strong></p>

Nevo SpecFlow is an open-source, self-hosted workbench for software development with people and AI coding agents.

Define your development workflows in Git, from requirements and solution design through implementation, review, and acceptance. The Engine tracks progress, enforces workflow rules, and preserves execution state across agent sessions.

Manage Specifications, Tasks, documents, agent sessions, decisions, and code changes from a single workbench, on desktop or mobile.

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-hero-dark.webp">
    <img src="./assets/readme/specflow-hero.webp" alt="Nevo SpecFlow product showcase: Persistence Rework and Transactional Consistency overview on desktop alongside a Claude Code implementation session on mobile" width="960">
  </picture>
</p>

<p align="center"><sub>Screenshots show Nevo SpecFlow running on the NEvo .NET repository alongside a live Changes viewer capture.</sub></p>

## How it works

You define your process in Git under `.nevo/definitions/` and bring the coding agents installed in your environment. Nevo SpecFlow reads those definitions, tracks progress across sessions, enforces transition and gate rules, and coordinates workspaces and owner decisions.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/how-it-works-dark.webp">
    <img src="./assets/readme/how-it-works.webp" alt="Nevo SpecFlow system overview: repository definitions in Git (workflows, archetypes, Task types) feed the self-hosted Engine and Runtime, which orchestrates coding agents, people, and Git workspaces" width="920">
  </picture>
</p>

## Features

### Configurable workflows

Workflows, Task types, document types, Specification archetypes, and agent archetypes are versioned as YAML in `.nevo/definitions/`. For a quick start, `nevo-specflow init` installs built-in starter archetypes (`feature`, `architecture`, `minimal`) alongside starter workflows such as [standard Specification](packages/specflow-engine/definitions/workflow/specification-standard.yaml) and [standard Task](packages/specflow-engine/definitions/workflow/task-standard.yaml), which teams can customize or replace.

<details>
  <summary>Example: built-in starter workflows (<code>specification-standard.yaml</code> and <code>task-standard.yaml</code>)</summary>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-process-dark.webp">
      <img src="./assets/readme/workflow-process.webp" alt="Example built-in starter workflows: Requirements, Specification, Solution, Breakdown, Waiting for Tasks, Acceptance, and Completed, with Task steps Implement and Review" width="880">
    </picture>
  </p>
</details>

### Specifications & Tasks

Non-trivial changes start as a **Specification** with an archetype that declares required and suggested documents. Specifications break down into **Tasks**, each running its own workflow, with execution controls to stop an agent, take over manually, or resume an interrupted attempt.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-documents-dark.webp">
    <img src="./assets/readme/specflow-documents.webp" alt="Specification Documents screen for Persistence Rework and Transactional Consistency showing the document tree, overview.md, properties, and contents outline" width="880">
  </picture>
</p>

### Human decisions

When an agent hits an open question or spots an issue outside its Task, it records a **Note** (`issue` or `idea`). Escalated Notes surface under **Needs you** and block Specification completion until the owner decides. Review steps can also return a Task to implementation with required feedback.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-notes-decision-dark.webp">
    <img src="./assets/readme/specflow-notes-decision.webp" alt="Specification Notes screen showing an open issue about unapproved DefaultSchema constants with Resolve and Decide actions and source file references" width="880">
  </picture>
</p>

### Coding agents

Run workflow steps with an agent or open a Specification-scoped **Session** linked to Tasks, Documents, and **Work history**. You can send guidance while an agent works, inspect every file read, search, edit, and command, and continue from where an interrupted run left off.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-session-dark.webp">
    <img src="./assets/readme/specflow-session.webp" alt="Managed Session screen showing Claude Code migrating ExampleApp, the commit and Review handoff to Antigravity, and Work history expanding 16 tool actions" width="880">
  </picture>
</p>

### Git integration

Specifications can run in the current project checkout, an existing workspace, or a dedicated Git worktree. The **Repository** view tracks branch status and updates from the integration branch, while the **Changes** viewer displays file diffs for committed agent attempts directly from a Session, Task history, or Overview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-changes-dark.webp">
    <img src="./assets/readme/specflow-changes.webp" alt="Changes viewer displaying collapsible file diffs for an agent implementation attempt" width="600">
  </picture>
</p>

### Mobile workbench

Leave agents running on your workstation and steer the workflow from your phone: review what needs attention, answer agent questions, and approve or return steps.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-mobile-dark.webp">
    <img src="./assets/readme/specflow-mobile.webp" alt="Mobile workbench view of the Single sign-on Specification overview showing Needs you, In progress, and Next actions" width="320">
  </picture>
</p>

## Supported agents

Nevo SpecFlow includes native Runtime adapters for **Claude Code**, **Codex**, and **Antigravity**, with readiness checks, model and mode selection per archetype, and session usage telemetry where supported. Claude Code is used day to day; Codex and Antigravity have native Runtime adapters, though end-to-end verification across all workflow steps varies by provider.

## Quick start

Standalone binaries and npm packages are not published yet. Until public releases are available, install from source (requires Node.js `24.20.0+`, Git, and Corepack):

```bash
git clone https://github.com/dczerwinskipl/nevo-specflow.git
cd nevo-specflow
corepack enable
pnpm install --frozen-lockfile
pnpm dogfood:install
```

Initialize and start Nevo SpecFlow in your target Git repository:

```bash
nevo-specflow init
nevo-specflow start
```

To explore the workbench with built-in sample data without configuring a live provider, run `nevo-specflow start --demo`.

## Project status

Nevo SpecFlow is under active development and used internally for its own development. Core workflows, Specifications, documents, Tasks, Notes and decision requests, Managed Sessions, execution recovery, Repository branch updates, Changes viewer, Documentation reader, CLI, and role-based access control are implemented on `main`. Public release packaging and full end-to-end parity across all agent providers are in progress.

## Documentation

- [Product overview](docs/product/specflow/overview.md)
- [Architecture overview](docs/architecture/overview.md)
- [CLI reference](docs/reference/cli/nevo-specflow-contract.md)
- [Full documentation index](docs/README.md)

## Contributing

Contributions, issues, and feedback are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
