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
  <a href="#getting-started">Getting started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#product-capabilities">Capabilities</a> ·
  <a href="#configurable-workflows">Workflows</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-hero-dark.webp">
    <img src="./assets/readme/specflow-hero.webp" alt="Nevo SpecFlow Specification overview showing Waiting for Tasks, items under Needs you, In progress, and Next, alongside Specification documents and Details" width="960">
  </picture>
</p>

<p align="center"><sub>Screenshots are real Nevo SpecFlow UI captures using demonstration data.</sub></p>

## Why Nevo SpecFlow?

Nevo SpecFlow keeps your development process inside your Git repository and runs it through a deterministic Engine rather than leaving state scattered across chat transcripts or manual boards.

- **Repository-defined workflows.** Steps, allowed executors, transitions, required documents, and review gates live in YAML files alongside your code.
- **Persistent execution state.** The Engine records where every Specification and Task stands, validates transitions, and preserves handoff context across agent sessions and restarts.
- **Human-led decisions.** Repository owners decide scope, resolve escalated Notes, review changes, and handle final acceptance. Coding agents propose options and implement approved work within the rules of the current step.
- **Connected workspaces.** Specifications, Tasks, agent sessions, Git branches, and code diffs stay linked in one self-hosted Runtime and browser UI, backed by a CLI.

## How it works

Nevo SpecFlow separates what the **Engine** enforces for every project from what your **workflow definitions** choose:

- **The Engine** tracks the active step and attempt, checks exit gates and checkout admission before work starts or finishes, records handoffs and review feedback, and manages attempt commits according to your repository's commit policy.
- **Your definitions** under `.nevo/definitions/` choose the steps, who may run each step (`agent`, `human`, or both), which agent archetype and model to suggest, which transitions exist, and when a step continues automatically or waits for an owner action.

The diagram below shows the standard Specification and Task workflows installed by `nevo-specflow init` as starting-point examples.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-process-dark.webp">
    <img src="./assets/readme/workflow-process.webp" alt="Example standard Specification and Task workflows: Gather requirements, Write the Specification, Design the solution, Break the solution down, Review the breakdown, Waiting for Tasks, and Acceptance, with Task steps Implement and Review" width="960">
  </picture>
</p>

## Product capabilities

### Specifications, archetypes, and documents

Every non-trivial change starts as a **Specification**. Choosing an archetype (`architecture`, `feature`, `minimal`, or a custom one) defines which document types are required and suggested. You can author, search, and retype Specification documents in the Nevo SpecFlow UI or edit them directly in Git.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-documents-dark.webp">
    <img src="./assets/readme/specflow-documents.webp" alt="Specification Documents screen showing expected document types, folder tree, and rendered Markdown overview" width="900">
  </picture>
</p>

<details>
  <summary>More Specification views: Specifications list and Create Specification</summary>

  <p><strong>Specifications list.</strong> Group active Specifications by what needs attention, what is in progress, and what has not started yet.</p>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-specifications-dark.webp">
      <img src="./assets/readme/specflow-specifications.webp" alt="Specifications list grouping items under Requires attention, In progress, and Not started" width="860">
    </picture>
  </p>

  <p><strong>Create Specification.</strong> Start manually from an archetype or with a Spec Writer agent session, and choose whether to use the current checkout, an existing workspace, or a new Git worktree.</p>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-create-dark.webp">
      <img src="./assets/readme/specflow-create.webp" alt="New specification screen offering Manually or With an agent entry paths" width="860">
    </picture>
  </p>
</details>

### Tasks, execution control, and recovery

Break a Specification down into **Tasks**, each bound to a Task type and its own workflow. The Tasks view groups work by status (`In progress`, `Waiting`, `On hold`, `Done`). When a step runs with an agent, you can stop the run, take over manually, or resume an interrupted attempt with preserved state. Unfinished or stashed work is tracked so a Specification cannot close with unaddressed local changes.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-tasks-dark.webp">
    <img src="./assets/readme/specflow-tasks.webp" alt="Tasks page grouping work under In progress, Waiting, On hold, and Done" width="900">
  </picture>
</p>

<details>
  <summary>Task step execution and review handoff</summary>

  <p>Each Task step shows the current action, whether it can be started manually or run with an agent, and the last completed handoff.</p>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-review-dark.webp">
      <img src="./assets/readme/specflow-review.webp" alt="Task page at the Review step showing Start Review, Run with agent, and the last completed Implement result" width="860">
    </picture>
  </p>
</details>

### Human decisions, Notes, and independent review

When an agent hits an open question or spots an issue outside its current Task, it records a **Note** (`issue` or `idea`) instead of guessing. Escalated Notes surface under **Needs you** and block Specification completion until the owner decides (`Decide`, `Carry out in a session`, or `Reject`). Workflow review steps can also return a Task to implementation with required feedback.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-notes-decision-dark.webp">
    <img src="./assets/readme/specflow-notes-decision.webp" alt="Specification Notes page showing an issue awaiting owner decision with observation details, recommendation, and Decide action" width="900">
  </picture>
</p>

### Managed agent sessions and mobile workbench

Run a workflow step with an agent or open a Specification-scoped **Session**. The Context panel links the conversation to the active Specification, Tasks, Documents, and **Work history**. Because Nevo SpecFlow is self-hosted, you can leave agents running on your workstation and answer `Response required` prompts or review decisions from your phone.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-session-dark.webp">
    <img src="./assets/readme/specflow-session.webp" alt="Managed Session screen showing an agent waiting for input with response choices and the Context sidebar" width="900">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-mobile-dark.webp">
    <img src="./assets/readme/specflow-mobile.webp" alt="Mobile workbench view of Specification overview showing Needs you, In progress, and Next actions on a phone screen" width="320">
  </picture>
</p>

### Git workspaces, branch updates, and Changes viewer

Specifications can run in the current project checkout, an existing workspace, or a dedicated Git worktree. The **Repository** screen shows branch status (`ahead` / `behind`), incoming commits, working tree state, and lets you update the Specification branch from its integration branch (with conflict resolution locally or with an agent). The **Changes** viewer displays progressive file diffs for committed agent attempts from a Session, Task history, or Specification overview.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-changes-dark.webp">
    <img src="./assets/readme/specflow-changes.webp" alt="Changes viewer displaying collapsible file diffs for an agent implementation attempt" width="640">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-repository-dark.webp">
    <img src="./assets/readme/specflow-repository.webp" alt="Repository screen showing dedicated worktree, branch ahead and behind counts, Update branch action, and incoming commits" width="820">
  </picture>
</p>

### Project documentation and access control

- **Documentation reader.** Browse and search project documentation scoped to any authorized workspace directly inside the Nevo SpecFlow UI.
- **Self-hosting and permissions.** Configure authentication (`none`, password, or OIDC) and role-based permissions so reviewers can inspect work and participate in decisions while workspace and agent controls stay restricted.

## Configurable workflows

Workflows, Task types, document types, Specification archetypes, and agent archetypes are stored as YAML under `.nevo/definitions/`. Teams can edit the installed defaults or write their own.

The excerpt below is from the installed [standard Task workflow](packages/specflow-engine/definitions/workflow/task-standard.yaml) (`review` step):

```yaml
- id: review
  kind: work
  title: Review
  executors: [agent, human]
  archetype: reviewer
  sessionGroup: review
  purpose: The change is confirmed correct, in scope and within repository rules.
  transitions:
    - id: approved
      label: Approved
      result: pass
      to: { terminal: completed }
    - id: changes-requested
      label: Changes requested
      result: fail
      to: { step: implement }
      feedback: required
      continuation: auto
    - id: escalated
      result: needs-spec-change
      label: The Specification needs a change
      to: { step: implement }
      feedback: required
      escalate: true
```

In this definition, either an agent or a person can run `review`. An `Approved` result completes the Task. `Changes requested` requires written feedback and returns the Task to `implement` with automatic continuation enabled. If the Task uncovers a gap in the Specification, `escalate: true` puts the Task on hold and escalates to the Specification workflow.

## Coding agents

Nevo SpecFlow includes native Runtime adapters for **Claude Code** (`claude`), **Codex** (`codex`), and **Antigravity** (`antigravity`).

- **Readiness and telemetry.** The Runtime probes provider availability (separating unverified setups from unavailable ones), discovers available models and modes per archetype, and surfaces session usage and limit telemetry where supported by the provider.
- **Verification status.** Claude Code is used day to day. Codex and Antigravity have native Runtime adapters, though end-to-end verification across all workflow steps varies by provider.

## Getting started

Standalone binaries and npm packages are not published yet. Until public releases are available, install from source.

### Prerequisites

- Node.js `24.20.0` or later (`24.x`)
- Git
- Corepack (`corepack enable`)

### Install from source

```bash
git clone https://github.com/dczerwinskipl/nevo-specflow.git
cd nevo-specflow
corepack enable
pnpm install --frozen-lockfile
pnpm dogfood:install
```

Then initialize and start Nevo SpecFlow inside the target Git repository you want to work on:

```bash
nevo-specflow init
nevo-specflow start
```

Follow the setup prompts and open the URL printed in your terminal. To explore the workbench with built-in sample data without configuring a live provider, run:

```bash
nevo-specflow start --demo
```

## Project status and limitations

Nevo SpecFlow is under active development and used internally for its own development:

- **Implemented:** Specification and Task workflows, archetypes and document management, Notes and owner decision requests, Managed Sessions, execution recovery (`Stop`, `Resume agent`, `Take over`, work stashing), Repository screen and branch updates, Changes viewer, Documentation reader, CLI, and role-based access control.
- **Evolving:** Public distribution packages (standalone binaries / npm), full end-to-end parity across all coding agent providers, and additional workflow integrations.

## Documentation

- [Product overview](docs/product/specflow/overview.md)
- [Architecture overview](docs/architecture/overview.md)
- [CLI reference](docs/reference/cli/nevo-specflow-contract.md)
- [Full documentation index](docs/README.md)

## Contributing

Contributions, issues, and feedback are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
