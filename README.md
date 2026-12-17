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
  <a href="#how-it-works">How it works</a> ·
  <a href="#context--handoffs">Context &amp; handoffs</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-hero-dark.webp">
    <img src="./assets/readme/specflow-hero.webp" alt="Nevo SpecFlow product showcase: Persistence Rework and Transactional Consistency overview on desktop alongside a Claude Code implementation session on mobile" width="960">
  </picture>
</p>

<p align="center"><sub>Screenshots show Nevo SpecFlow running on the NEvo .NET repository.</sub></p>

## How it works

Agents do not coordinate through a shared chat transcript. They work through structured handoffs, documents, code changes, and execution state managed by Nevo SpecFlow:

- **Context management:** Each agent receives a brief built for its role, step, and current Task rather than the full project history.
- **Knowledge transfer:** Work results, decisions, documents, dependency outputs, and review feedback move across steps and providers.
- **Session management:** Nevo SpecFlow controls when to continue an existing session with incremental context updates and when to start a separate session for independent review.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/how-agents-collaborate-dark.webp">
    <img src="./assets/readme/how-agents-collaborate.webp" alt="Sequence diagram showing Nevo SpecFlow orchestrating step briefs, implementation results, review handoffs, and feedback loops between Claude Code and Antigravity" width="840">
  </picture>
</p>

## Specifications & Tasks

Non-trivial changes start as a **Specification** with an archetype (`feature`, `architecture`, `minimal`, or a custom definition) that declares required and suggested documents. Specifications break down into **Tasks**, each running its own configured workflow—such as implementation and review—within a declared scope and allowed operations.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-documents-dark.webp">
    <img src="./assets/readme/specflow-documents.webp" alt="Specification Documents screen for Persistence Rework and Transactional Consistency showing the document tree, overview.md, properties, and contents outline" width="880">
  </picture>
</p>

## Context & handoffs

Each workflow step receives a step-specific brief containing its instructions, Task scope, applicable Specification documents, dependency results, and previous handoffs. Implementation results, review feedback, artifact references, and owner decisions follow the workflow across sessions and providers. Continued sessions receive incremental context updates instead of repeating unchanged material.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-session-dark.webp">
    <img src="./assets/readme/specflow-session.webp" alt="Managed Session screen showing Claude Code completing ExampleApp migration with commit 37ca67b and handing off to Antigravity for Review" width="880">
  </picture>
</p>

## Review & code changes

Because workflow state is separate from any single agent conversation, one provider can implement a Task while another runs an independent review in a separate session. When review requests changes, feedback returns with the Task to implementation; when review approves, the Engine records the review outcome alongside the committed changes. You can inspect file diffs for committed agent attempts directly in the **Changes** viewer from a Session, Task history, or Overview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-review-session-dark.webp">
    <img src="./assets/readme/specflow-review-session.webp" alt="Independent review session showing passing dotnet build, dotnet test, and docs check, a recorded note b191de32, and Review Approved" width="880">
  </picture>
</p>

In the review above, the reviewer approved the Task and also logged an out-of-scope observation as Note `b191de32`, which surfaces in **Notes** (shown below) for the repository owner to resolve or decide.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-changes-dark.webp">
    <img src="./assets/readme/specflow-changes.webp" alt="Changes viewer opened alongside the implementation Session, displaying collapsible file diffs for ExampleApp Program.cs" width="880">
  </picture>
</p>

## Decisions & recovery

When an agent hits an open question or spots an issue outside its current Task, it records a **Note** (`issue` or `idea`) instead of guessing. Escalated Notes surface under **Needs you** and block Specification completion until the owner decides. If an agent run is interrupted, you can stop, take over manually, or resume the attempt—including switching providers—with preserved workflow state.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-notes-decision-dark.webp">
    <img src="./assets/readme/specflow-notes-decision.webp" alt="Specification Notes screen showing an open issue about unapproved DefaultSchema constants with Resolve and Decide actions and source file references" width="880">
  </picture>
</p>

## Configurable workflows

Workflows, Task types, document types, Specification archetypes, and agent archetypes are stored as YAML under `.nevo/definitions/`, with configurable exit gates and transition conditions between steps. For a quick start, `nevo-specflow init` installs built-in starter archetypes (`feature`, `architecture`, `minimal`) and starter workflows such as [standard Specification](packages/specflow-engine/definitions/workflow/specification-standard.yaml) and [standard Task](packages/specflow-engine/definitions/workflow/task-standard.yaml). Teams can edit or replace any definition.

<details>
  <summary>Example: built-in starter workflows (<code>specification-standard.yaml</code> and <code>task-standard.yaml</code>)</summary>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-process-dark.webp">
      <img src="./assets/readme/workflow-process.webp" alt="Example built-in starter workflows: Requirements, Specification, Solution, Breakdown, Waiting for Tasks, Acceptance, and Completed, with Task steps Implement and Review" width="880">
    </picture>
  </p>
</details>

## Agents & self-hosting

- **Agents:** Native Runtime adapters for **Claude Code**, **Codex**, and **Antigravity**, with readiness checks, model and mode selection per archetype, and session usage and provider limit monitoring where supported. Claude Code is used day to day; Codex and Antigravity have native Runtime adapters, though end-to-end verification across all workflow steps varies by provider.
- **Self-hosting, Git, and documentation:** Run the Runtime in an environment you control with authentication (`none`, password, or OIDC), role-based permissions, and built-in project documentation discovery (`Documentation`). Specifications work with the current project checkout, an existing workspace, or managed Git worktrees.
- **Mobile workbench:** Leave agents running on your workstation and steer the workflow from your phone—review what needs attention, answer agent questions, and approve or return steps.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-mobile-dark.webp">
    <img src="./assets/readme/specflow-mobile.webp" alt="Mobile workbench view of Persistence Rework and Transactional Consistency showing 14 of 21 tasks done and Run with agent actions" width="320">
  </picture>
</p>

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

## Development & roadmap

Nevo SpecFlow is actively developed and used in the development of the NEvo framework itself.

Follow the [project roadmap](docs/ideas/roadmap.md) and [GitHub issues](https://github.com/dczerwinskipl/nevo-specflow/issues) for upcoming capabilities and ongoing work.

Feedback and contributions are welcome.

## Documentation

- [Product overview](docs/product/specflow/overview.md)
- [Architecture overview](docs/architecture/overview.md)
- [CLI reference](docs/reference/cli/nevo-specflow-contract.md)
- [Full documentation index](docs/README.md)

## Contributing

Contributions, issues, and feedback are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
