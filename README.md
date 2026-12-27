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
  <a href="#specification-workbench">Workbench</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#context-management--transparency">Context management</a> ·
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

- **Configurable workflows in Git:** start with a simple three-step loop or define custom document types, quality gates, and approvals.
- **Specification workbench:** track progress, see what is ready to run, and steer agent work from one interface.
- **Multi-agent handoffs:** pass architecture, Task scope, commits, and review feedback across Claude Code, Codex, and Antigravity.
- **Context transparency:** inspect the exact brief sent to an agent and deliver incremental updates on continued sessions.
- **Shared project knowledge:** browse and search repository documentation with keyword, semantic, and hybrid retrieval.
- **Human control & mobile access:** resolve escalated Notes, inspect committed diffs, and guide work from desktop or phone.

## Specification workbench

Manage requirements, architecture, Tasks, agent runs, and code changes in one place without losing track of what is next.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-overview-dark.webp">
    <img src="./assets/readme/specflow-overview.webp" alt="Specification Overview screen showing Persistence Rework and Transactional Consistency progress, 14 of 21 tasks done, next ready actions, last completed result, and navigation to documents, Tasks, sessions, Notes, and repository" width="920">
  </picture>
</p>

- **Track progress:** see preparation, execution, and Task completion at a glance.
- **Spot what needs attention:** identify Tasks that are ready to run, active runs, and items waiting on an owner decision.
- **Launch and continue work:** start or resume agent sessions directly from the Specification or Task view.
- **Inspect outcomes:** open execution results, review findings, and committed changes from the same screen.
- **Stay connected:** jump between documents, Tasks, sessions, Notes, and Git repository state.

## Agent execution, review & code changes

Run steps with **Claude Code**, **Codex**, or **Antigravity**. Nevo SpecFlow records each attempt's result, commit, and handoff state so you can inspect committed code changes alongside the session, verify implementation results, and send work back with required feedback when changes are needed.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-changes-dark.webp">
    <img src="./assets/readme/specflow-changes.webp" alt="Managed Session and Changes viewer showing Claude Code completing ExampleApp migration with commit 37ca67b, handing off to Antigravity for Review, and displaying collapsible file diffs" width="880">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-review-session-dark.webp">
    <img src="./assets/readme/specflow-review-session.webp" alt="Independent review session showing passing dotnet build, dotnet test, and docs check, a recorded note b191de32, and Review Approved" width="880">
  </picture>
</p>

In the review above, the reviewer approved the Task and logged an out-of-scope observation as Note `b191de32`, which surfaces in **Notes** for the owner to resolve or decide.

## Stay in control

When an agent hits an open question or spots an issue outside its Task, it records a **Note** (`issue` or `idea`) instead of expanding scope on its own. Escalated Notes appear under **Needs you** and can block workflow gates such as Specification completion until the owner decides.

If an agent run stops or is interrupted, you can stop, take over manually, or resume the attempt or start a new attempt with another supported provider while keeping workflow state intact.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-notes-decision-dark.webp">
    <img src="./assets/readme/specflow-notes-decision.webp" alt="Specification Notes screen showing an open issue about unapproved DefaultSchema constants with Resolve and Decide actions and source file references" width="880">
  </picture>
</p>

Leave agents running on your workstation and check progress, read diffs, or answer escalated decisions from your phone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-mobile-dark.webp">
    <img src="./assets/readme/specflow-mobile.webp" alt="Mobile workbench view showing an open Note decision for Unapproved public DefaultSchema constants with Resolve and Decide actions" width="320">
  </picture>
</p>

---

## How it works

### Start simple. Evolve your workflow.

Nevo SpecFlow does not lock you into one methodology or force a heavy process onto small changes. Workflows live as YAML in `.nevo/definitions/`, so you can work directly within a single Specification or add structured planning, Task dependencies, and quality gates as your project grows.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-evolution-dark.webp">
    <img src="./assets/readme/workflow-evolution.webp" alt="Workflow progression examples: Start simple (One Specification, no Tasks: Plan, Implement, Review with feedback loop), Add structure (Requirements, Design, Breakdown fanning out to dependent Tasks and Owner acceptance), and Evolve your workflow" width="820">
  </picture>
</p>

<details>
  <summary>Example: built-in starter workflows (<code>specification-standard.yaml</code> and <code>task-standard.yaml</code>)</summary>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-process-dark.webp">
      <img src="./assets/readme/workflow-process.webp" alt="Example built-in starter workflows: Requirements, Specification, Solution, Breakdown, Breakdown review, Waiting for Tasks, Acceptance, and Completed, with Task steps Implement and Review and escalation paths" width="880">
    </picture>
  </p>
</details>

### Specifications & Tasks

Non-trivial changes start as a **Specification** with an archetype (`feature`, `architecture`, `minimal`, or a custom definition) that declares required and suggested documents. Larger work breaks down into **Tasks** with explicit dependencies, each running its own workflow within a declared scope and permitted SpecFlow operations.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-documents-dark.webp">
    <img src="./assets/readme/specflow-documents.webp" alt="Specification Documents screen for Persistence Rework and Transactional Consistency showing the document tree, overview.md, properties, and contents outline" width="880">
  </picture>
</p>

### Context management & transparency

Workflow-generated step requests let you open **View brief sent** to inspect what Nevo delivered to the agent. You can review the structured brief, expand the full raw text sent to the agent, trace the exact context of an attempt, and investigate context issues without guessing.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-brief-dark.webp">
    <img src="./assets/readme/specflow-brief.webp" alt="Managed Session showing the generated SpecFlow request, View brief sent action, and the adjacent What the agent received pane displaying step purpose, agent profile, and handoff from the previous step" width="920">
  </picture>
</p>

Nevo assembles each step brief around three design goals: **completeness** for the current step, **relevance** to the role and scope, and **efficiency** when continuing an existing session. Context quality still depends on how well Specifications, Tasks, and references are prepared.

Depending on the step and session policy, a brief combines:

- **Inline instructions & rules:** built-in Nevo rules, permitted SpecFlow operations, workflow step instructions, and agent role definitions.
- **Specification & Task scope:** acceptance criteria, selected document sections, and explicit references to documents and repository files.
- **Prior work & human input:** dependency results, previous attempts, handoffs, artifact references, review feedback, and owner decisions.
- **On-demand retrieval:** project knowledge and additional documentation sections that the agent can search and read during execution.

New conversations receive a full brief. When continuing an existing session, Nevo tracks confirmed delivery history so unchanged sections can be omitted while new or updated context is delivered and essential instructions are repeated when needed.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/context-assembly-dark.webp">
    <img src="./assets/readme/context-assembly.webp" alt="Context assembly and delivery diagram showing six context sources feeding Context assembly, Session state reading and updating Context delivery on confirmed delivery, Agent retrieval from Project knowledge on demand, and Recorded work feeding back into subsequent work" width="820">
  </picture>
</p>

### Agent collaboration

Agents do not share a single chat transcript. Each role produces recorded deliverables, handoffs, or execution records that Nevo SpecFlow carries into the next step's brief:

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

### Project knowledge

Alongside Specification documents, your repository's general documentation lives in one shared knowledge base for both people and agents:

- **Built-in Documentation reader:** browse project docs, headings, and related links, distinguishing current rules from proposals.
- **Hybrid search and retrieval for RAG workflows:** search by keywords, enable configurable embeddings for semantic retrieval, and fall back cleanly to lexical search when embeddings are not configured.
- **Workspace-aware:** browse and search documentation in any authorized workspace, including uncommitted local changes.
- **Section-level agent retrieval:** agents query the same documentation index through the CLI to retrieve relevant documents and specific sections without loading entire files.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-docs-search-dark.webp">
    <img src="./assets/readme/specflow-docs-search.webp" alt="Nevo SpecFlow Documentation reader showing search results for transaction on the NEvo repository" width="880">
  </picture>
</p>

---

## Configure & run

- **Supported agents:** Native Runtime adapters for **Claude Code**, **Codex**, and **Antigravity**, with readiness checks, model and mode selection per archetype, and session usage and limit monitoring where supported. Claude Code is used day to day; Codex and Antigravity have native Runtime adapters, though end-to-end verification across all workflow steps varies by provider.
- **Workflows & gates:** Steps, executors, exit gates, and transition conditions live in `.nevo/definitions/`. `nevo-specflow init` installs starter archetypes (`feature`, `architecture`, `minimal`, `visual-identity`, `new-product`) and workflows you can edit or replace.
- **Self-hosting & Git:** Host the Runtime yourself with authentication (`none`, password, or OIDC), role-based permissions, and Git checkout, branch-update, or worktree management.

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

### Photographs for agents

Agents can use photographs in their designs. Without any setup they come from Wikimedia Commons. For photographs from Pixabay:

1. Create a free account at [pixabay.com](https://pixabay.com). Signed in, open [pixabay.com/api/docs](https://pixabay.com/api/docs/): the key is on that page.
2. Write the line `PIXABAY_API_KEY=<your key>` in `.nevo/local/.env` of your project. Git ignores this file.
3. Ask an agent for a photograph. The answer of the tool names Pixabay as the source.

No restart is needed. [More about keys](docs/architecture/runtime/configuration.md#keys-of-outside-services)

### Sample data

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
