<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/nevo-specflow-repository-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/brand/nevo-specflow-repository-light.svg">
    <img alt="Nevo SpecFlow" src="./assets/brand/nevo-specflow-repository-light.svg" width="320">
  </picture>
</p>

<p align="center"><strong>Spec-driven development with workflows you define.</strong></p>

**Nevo SpecFlow** runs development workflows defined in your Git repository. Its engine records where each Specification and Task stands, applies the repository's rules, and coordinates work across people and coding agents. That execution state persists across agent sessions. You host Nevo SpecFlow yourself and interact with the project through a browser workbench and CLI.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/specflow-hero-dark.webp">
    <img src="./assets/readme/specflow-hero.webp" alt="The single sign-on Specification Overview on desktop and phone. Now shows the Specification waiting for its Tasks, with Claude working on attempt 2 of the session cookie Task. Below are the Repository block with all changes committed, the items that require attention, and the Tasks list." width="960">
  </picture>
</p>

<p align="center"><sub>All screenshots are real Nevo SpecFlow screens showing demo data.</sub></p>

## Orchestrating development work

A single sign-on Specification includes a Task to exchange an authorization code for a session. During independent review, the reviewer finds that the original return URL is lost when the session cookie expires and requests a fix and a test. The engine records the result, sends the Task back to implementation, and makes the feedback available to the next executor. If the workflow calls for automatic continuation and an executor is available, corrections can begin in a fresh agent session.

Once review passes, the Task can complete. When all linked Tasks are done, the Specification can move to owner acceptance. Developers can also complete workflow steps manually. Your team defines how much review and verification each kind of work needs. A discovery Task might end with a research note and a decision, while a small change might need only implementation and automated verification.

### The example in the workbench

The Specification Overview shows the single sign-on Specification waiting for its linked Tasks. Review asked for changes on the session cookie Task, so its next Implementation attempt is ready to start.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-specification-waiting-dark.webp">
    <img src="./assets/readme/workflow-specification-waiting.webp" alt="The single sign-on Specification Overview: Now shows Waiting for tasks with one of six Tasks done, and Requires attention lists the session cookie Task with Review asked for changes and Start Implementation" width="860">
  </picture>
</p>

<details>
  <summary>See how review feedback follows the Task back to implementation</summary>

  <p><strong>Review.</strong> The reviewer finishes Review with Changes requested and writes the required feedback.</p>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-review-changes-requested-dark.webp">
      <img src="./assets/readme/workflow-review-changes-requested.webp" alt="The Finish Review dialog on the session cookie Task with Changes requested selected and feedback about the lost return URL" width="860">
    </picture>
  </p>

  <p><strong>Implementation.</strong> The Task is back in Implementation. Claude runs attempt 2, and the review feedback opens beside it.</p>
  <p align="center">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow-implementation-attempt-2-dark.webp">
      <img src="./assets/readme/workflow-implementation-attempt-2.webp" alt="The session cookie Task with Claude working on Implementation attempt 2, Changes requested as the last hand-off, and the review feedback open in a side panel" width="860">
    </picture>
  </p>
</details>

## Workflows defined in your repository

Workflow definitions live in your Git repository, alongside the code. SpecFlow installs starting points under `.nevo/definitions/`, including the [standard Specification workflow](packages/specflow-engine/definitions/workflow/specification-standard.yaml) and the [standard Task workflow](packages/specflow-engine/definitions/workflow/task-standard.yaml).

A **workflow** defines the steps, who executes them, which results allow a transition, and when work can continue automatically or needs a human decision. A **Task type** selects the workflow for a kind of work. For example, [UI implementation](packages/specflow-engine/definitions/task-type/ui-implementation.yaml) selects the [UI Task workflow](packages/specflow-engine/definitions/workflow/task-ui.yaml). An **agent archetype**, such as [Reviewer](packages/specflow-engine/definitions/agent-archetype/reviewer.yaml), points to the executor's instructions and sets provider and model preferences.

This [review step from the Nevo workflow prototype](assets/readme/workflow-prototype-review.yaml) illustrates the intended model for workflow gates and finalization actions. The current SpecFlow Engine uses a different schema.

```yaml
steps:
  review:
    exitGates:
      - type: command
        action: test
    finalize:
      - id: commit-and-push
    transitions:
      - value: pass
        to: human-verification
        continuation: auto
      - value: fail
        to: implementation
        continuation: auto
        execution:
          session: fresh
          role: refiner
```

In the prototype, the engine runs the configured test gate before it finalizes the review with a commit and push. A pass moves the work to human verification. A failed review sends it back to implementation in a fresh session.

Planned extensions build on the same model, with client approval steps and actions backed by Git hosting, issue trackers, CI/CD, release tooling, scripts, or plugins.

## The workbench

The workbench shows which Specifications and Tasks are active, what's finished, and what needs your attention. You start, finish, and return workflow steps there, or hand a step to a coding agent. The CLI sets up the project, inspects it, validates definitions, and runs the same Specification, Task, and workflow commands.

Run the workbench in an environment you control. Git branches and isolated worktrees keep changes tied to their Specification. Scoped permissions let a reviewer inspect work and participate in decisions while agent and workspace management can stay with the people responsible for it.

### Run with agent

A Task step can run with a coding agent. SpecFlow starts a managed session with the step's brief, and the Task's Now block shows the agent at work.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/agent-task-working-dark.webp">
    <img src="./assets/readme/agent-task-working.webp" alt="The session cookie Task in Implementation attempt 2 with Agent working: Claude Sonnet 5, Open session and Stop agent, and the previous review's Changes requested hand-off" width="860">
  </picture>
</p>

You can write to the agent while it works. Each message shows its delivery status: Queued, Delivered, or Not delivered.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/agent-message-delivered-dark.webp">
    <img src="./assets/readme/agent-message-delivered.webp" alt="The agent's session for Implementation attempt 2: the owner's message about the refresh token rotation is marked Delivered, and Claude replies and keeps editing" width="860">
  </picture>
</p>

Uncommitted changes keep the Specification from closing, and changes made outside SpecFlow also keep an agent from starting. The Repository block on the Overview commits them.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/agent-commit-repository-dark.webp">
    <img src="./assets/readme/agent-commit-repository.webp" alt="The Commit changes panel opened from the Repository block, listing six changed files on the feature branch with a commit message" width="860">
  </picture>
</p>

Run with agent is used day to day with Claude Code. Codex and Antigravity are listed as session providers but haven't been verified end to end.

### Agent sessions in Specification context

A managed session can also be a conversation linked to a Specification. Here the owner asks Claude to check what happens to the return URL, and Work history lists what it read.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/agent-session-repository-read-dark.gif">
    <img src="./assets/readme/agent-session-repository-read.gif" alt="A managed session linked to the single sign-on Specification: Claude reads src/auth/callback.ts, explains that the return URL is lost when the session cookie expires, and Work history opens with its two reads and one search" width="960">
  </picture>
  <br><em>Claude reads <code>src/auth/callback.ts</code> and finds where the return URL is lost.</em>
</p>

With remote access configured, the same session works on a phone. Its Context panel links back to the Specification and its Tasks, and opens the agent's Work history.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/agent-session-mobile-dark.gif">
    <img src="./assets/readme/agent-session-mobile.gif" alt="The same session on a phone: the conversation, then its Context panel with the single sign-on Specification and two related Tasks, then Work history with the files Claude read" width="310">
  </picture>
</p>

## Getting started

Standalone downloads and npm distribution aren't public yet. For the first release, the plan is to download Nevo SpecFlow for Windows, macOS, or Linux from [GitHub Releases](https://github.com/dczerwinskipl/nevo-specflow/releases), then run these commands in your Git repository:

```bash
nevo-specflow init
nevo-specflow start
```

Follow the setup prompts, then open the address printed in your terminal.

### Install from source (development)

Until public builds are available, you can install from source. You'll need Node.js 24.20 or later in the 24.x line, Git 2.40 or later, and Corepack:

```bash
git clone https://github.com/dczerwinskipl/nevo-specflow.git
cd nevo-specflow
corepack enable
pnpm install --frozen-lockfile
pnpm dogfood:install
```

Then run `nevo-specflow init` and `nevo-specflow start` in the Git project you want to use, not in this repository.

For sample data, run `nevo-specflow start --demo` from a configured Git project.

## Documentation

- [Product overview](docs/product/specflow/overview.md)
- [Architecture](docs/architecture/overview.md)
- [CLI reference](docs/reference/cli/nevo-specflow-contract.md)
- [Full documentation](docs/README.md)

## Contributing

Contributions, issues, and feedback are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE).
