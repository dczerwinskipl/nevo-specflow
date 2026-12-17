<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/nevo-specflow-repository-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/brand/nevo-specflow-repository-light.svg">
    <img alt="Nevo SpecFlow" src="./assets/brand/nevo-specflow-repository-light.svg" width="320">
  </picture>
</p>

<p align="center"><strong>Spec-driven development with configurable workflows.</strong></p>

Nevo SpecFlow is an open-source, self-hosted workbench for building software with people and AI coding agents.

Define your development workflows in Git, from requirements and design through implementation, review, and acceptance. The Engine tracks progress, enforces workflow rules, and keeps execution state independent of any single agent session.

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#start-simple-evolve-your-workflow">Workflows</a> ·
  <a href="#context-management">Context management</a> ·
  <a href="#project-knowledge">Project knowledge</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-hero-dark.webp">
    <img src="./assets/readme/specflow-hero.webp" alt="Nevo SpecFlow product showcase: Persistence Rework and Transactional Consistency overview on desktop alongside a Claude Code implementation session on mobile" width="960">
  </picture>
</p>

<p align="center"><sub>Screenshots show Nevo SpecFlow running on the NEvo .NET repository.</sub></p>

**At a glance**

- **Configurable workflows in Git:** start with three steps or define custom types, gates, and approvals.
- **Context-aware execution:** build step-specific briefs, reuse sessions with incremental updates, or isolate independent review.
- **Multi-agent handoffs:** pass architecture, Task scope, commits, and review feedback across Claude Code, Codex, and Antigravity.
- **Shared project knowledge:** browse and search repository documentation with keyword, semantic, and hybrid retrieval.
- **Human control & self-hosting:** resolve escalated Notes, inspect committed diffs, and steer work from desktop or mobile.

## Start simple. Evolve your workflow.

Nevo SpecFlow does not lock you into one methodology or force a heavy process onto small changes. Workflows live as YAML in `.nevo/definitions/`, so you can start with a lightweight loop and add structure when a project needs it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-evolution-dark.webp">
    <img src="./assets/readme/workflow-evolution.webp" alt="Workflow progression examples: Start simple (Plan, Implement, Review), Add structure (Requirements, Design, Breakdown, Task A/B/C, Acceptance), Evolve your workflow (Custom workflows, Specialized roles, Quality gates, Required deliverables, Task dependencies, Human approvals)" width="820">
  </picture>
</p>

<details>
  <summary>Example: built-in starter workflows (<code>specification-standard.yaml</code> and <code>task-standard.yaml</code>)</summary>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-process-dark.webp">
      <img src="./assets/readme/workflow-process.webp" alt="Example built-in starter workflows: Requirements, Specification, Solution, Breakdown, Waiting for Tasks, Acceptance, and Completed, with Task steps Implement and Review" width="880">
    </picture>
  </p>
</details>

## Specifications & Tasks

Non-trivial changes start as a **Specification** with an archetype (`feature`, `architecture`, `minimal`, or a custom definition) that declares required and suggested documents. Larger work breaks down into **Tasks** with explicit dependencies, each running its own workflow within a declared scope and permitted SpecFlow operations.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-documents-dark.webp">
    <img src="./assets/readme/specflow-documents.webp" alt="Specification Documents screen for Persistence Rework and Transactional Consistency showing the document tree, overview.md, properties, and contents outline" width="880">
  </picture>
</p>

## Context management

Each step brief is assembled around three design goals: **completeness** for the task at hand, **relevance** to the current role and scope, and **efficiency** when continuing an existing session.

Rather than forwarding raw chat transcripts, Nevo combines repository instructions, workflow rules, Specification and Task context, prior handoffs, and human decisions into a step brief, tracking delivery history so continued sessions receive incremental updates instead of repeating unchanged sections. Agents can also search and read additional documentation on demand.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/context-assembly-dark.webp">
    <img src="./assets/readme/context-assembly.webp" alt="Context assembly and delivery diagram showing six context sources feeding Context assembly, Session state reading and updating Context delivery, Agent retrieval on demand, and Recorded work feeding back into subsequent work" width="820">
  </picture>
</p>

## Agent collaboration

Agents do not share a single chat transcript. Each role produces recorded deliverables and handoffs that Nevo SpecFlow carries into the next step's brief:

- **Solution designer** writes requirements, architecture, and design decisions, which feed into Task planning.
- **Task planner** turns that design into scoped Tasks, dependencies, and context references for execution.
- **Implementer** receives the Task brief, produces code, tests, and commits, and records deliverables and artifact references.
- **Reviewer** verifies the recorded result and commits, returning approval or feedback that shapes the next implementation brief.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/how-agents-collaborate-dark.webp">
    <img src="./assets/readme/how-agents-collaborate.webp" alt="Sequence diagram showing Nevo SpecFlow orchestrating step briefs, implementation results, review handoffs, feedback loops, and re-review approval between Claude Code and Antigravity" width="840">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-session-dark.webp">
    <img src="./assets/readme/specflow-session.webp" alt="Managed Session screen showing Claude Code completing ExampleApp migration with commit 37ca67b and handing off to Antigravity for Review" width="880">
  </picture>
</p>

## Review & code changes

Implement with Claude Code, review with Antigravity, or use your own combination of agents. Inspect committed code changes in the **Changes** viewer, review implementation results, and send work back with feedback when changes are needed. Nevo carries the context between agents and tracks each attempt.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-review-session-dark.webp">
    <img src="./assets/readme/specflow-review-session.webp" alt="Independent review session showing passing dotnet build, dotnet test, and docs check, a recorded note b191de32, and Review Approved" width="880">
  </picture>
</p>

In the review above, the reviewer approved the Task and logged an out-of-scope observation as Note `b191de32`, which surfaces in **Notes** (shown below) for the owner to resolve or decide.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-changes-dark.webp">
    <img src="./assets/readme/specflow-changes.webp" alt="Changes viewer opened alongside the implementation Session, displaying collapsible file diffs for ExampleApp Program.cs" width="880">
  </picture>
</p>

## Decisions & recovery

When an agent hits an open question or spots an issue outside its Task, it records a **Note** (`issue` or `idea`) instead of expanding scope on its own. Escalated Notes appear under **Needs you** and block Specification completion until the owner decides.

If an agent run stops or is interrupted, you can stop, take over manually, or resume the attempt—including switching providers where supported—with workflow state preserved.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-notes-decision-dark.webp">
    <img src="./assets/readme/specflow-notes-decision.webp" alt="Specification Notes screen showing an open issue about unapproved DefaultSchema constants with Resolve and Decide actions and source file references" width="880">
  </picture>
</p>

## Project knowledge

Alongside Specification documents, your repository's general documentation lives in one shared knowledge base for both people and agents:

- **Built-in Documentation reader:** browse project docs, headings, and related links, distinguishing current rules from proposals.
- **Keyword, semantic, and hybrid RAG retrieval:** search by keywords, enable configurable embeddings for semantic retrieval, and fall back cleanly to lexical search when embeddings are not configured.
- **Workspace-aware:** browse and search documentation in any authorized workspace, including uncommitted local changes.
- **Section-level agent retrieval:** agents query the same documentation index through the CLI to retrieve relevant documents and specific sections without loading entire files.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-docs-search-dark.webp">
    <img src="./assets/readme/specflow-docs-search.webp" alt="Nevo SpecFlow Documentation reader showing search results for transaction on the NEvo repository" width="880">
  </picture>
</p>

## Configure & run

- **Supported agents:** Native Runtime adapters for **Claude Code**, **Codex**, and **Antigravity**, with readiness checks, model and mode selection per archetype, and session usage and limit monitoring where supported. Claude Code is used day to day; Codex and Antigravity have native Runtime adapters, though end-to-end verification across all workflow steps varies by provider.
- **Workflows & gates:** Steps, executors, exit gates, and transition conditions live in `.nevo/definitions/`. `nevo-specflow init` installs starter archetypes (`feature`, `architecture`, `minimal`) and workflows you can edit or replace.
- **Self-hosting, Git & mobile:** Host the Runtime yourself with authentication (`none`, password, or OIDC), role-based permissions, and Git checkout, branch-update, or worktree management. Leave agents running on your workstation and steer decisions from your phone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-mobile-dark.webp">
    <img src="./assets/readme/specflow-mobile.webp" alt="Mobile workbench view of Persistence Rework and Transactional Consistency showing 14 of 21 tasks done and Run with agent actions" width="320">
  </picture>
</p>

### Quick start

Standalone binaries and npm packages are not published yet. Install from source (requires Node.js `24.20.0+`, Git, and Corepack):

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
