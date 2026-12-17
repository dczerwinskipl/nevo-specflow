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

## Start simple. Evolve your workflow.

Nevo SpecFlow does not lock you into one methodology or force a heavy process onto small changes. Workflows are YAML definitions in `.nevo/definitions/`—you can start with three steps and add structure as your needs grow.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-evolution-dark.webp">
    <img src="./assets/readme/workflow-evolution.webp" alt="Workflow progression examples: Start simple (Plan, Implement, Review on one Specification), Add structure (Requirements, Design, Tasks, Dependencies), Evolve your workflow (Custom types, roles, gates, and approvals)" width="900">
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

Nevo SpecFlow assembles each step's brief around three design goals:

- **Completeness:** give the agent the requirements, scope, and prior results needed for the current step.
- **Relevance:** narrow context to the current role, step, and Task instead of dumping an entire project history.
- **Efficiency:** avoid repeating unchanged sections when continuing an existing session.

Context quality still depends on how clearly Specifications, Tasks, and document references are prepared. Rather than forwarding a single prompt, Nevo combines inline instructions, structured state, explicit references, and on-demand retrieval from these sources:

- **Built-in Nevo instructions:** rules, allowed operations, execution boundaries, result reporting, and Note handling.
- **Configurable definitions:** step instructions, agent archetypes, session reuse vs. fresh-session policies, and gates.
- **Project knowledge:** repository instructions, project documentation, and CLI retrieval commands.
- **Specification & Task context:** requirements, design decisions, Task scope, acceptance criteria, and document or code references.
- **Previous work:** dependent Task results, earlier attempts, handoffs, review feedback, and commit or artifact references.
- **Human input:** owner messages, answers to agent questions, decisions, and review feedback.
- **Session state:** existing native conversation, previously delivered brief sections, and context updates.

### Incremental context delivery

When continuing an existing native conversation, Nevo tracks which brief sections were already delivered. A new conversation receives a full brief; subsequent turns receive new or changed sections, identify withdrawn context when it no longer applies, and can omit unchanged sections while repeating essential instructions where needed. The agent can still retrieve additional documents and sections on demand.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/context-assembly-dark.webp">
    <img src="./assets/readme/context-assembly.webp" alt="Context assembly and delivery diagram showing six context sources feeding full or incremental briefs to an AI coding agent, with a First turn vs Continued session comparison" width="840">
  </picture>
</p>

## Agent collaboration

Agents do not share a single chat transcript. They work through structured handoffs and recorded state managed by Nevo SpecFlow:

- **Specification deliverables** (requirements, architecture, decisions, plans) stay separate from **Task deliverables** (code, tests, documentation).
- **Workflow handoffs** carry execution results, review feedback, and artifact references across steps and providers.
- **Execution records** preserve attempts, commits, workflow position, and session history independently of any conversation.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/how-agents-collaborate-dark.webp">
    <img src="./assets/readme/how-agents-collaborate.webp" alt="Sequence diagram showing Nevo SpecFlow orchestrating step briefs, implementation results, review handoffs, and feedback loops between Claude Code and Antigravity" width="840">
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
- **Keyword, semantic, and hybrid search:** search by keywords, enable configurable embeddings for semantic retrieval, and fall back cleanly to lexical search when embeddings are not configured.
- **Workspace-aware:** browse and search documentation in any authorized workspace, including uncommitted local changes.
- **Agent CLI retrieval:** agents query the same index with `nevo-specflow docs` (`find`, `search`, `get --content id#sectionId`) to load only the sections they need.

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
