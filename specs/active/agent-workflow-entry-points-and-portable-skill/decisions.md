# Decisions

## Context

The owner took these decisions on 2026-11-25, in attempt 4 of Gather requirements, when PR #189's
Idea "Agent workflow entry points and portable SpecFlow skill" was turned into this Specification.
E6 (ADR 0026) had already delivered managed single-step agent execution, so only the remaining
entry points were open.

## Options

- **Scope.** Options were: the portable external skill, project-mode Create with an agent (L131),
  ad-hoc Session guidance, and the Now-block **Start workflow** / **Run with agent** wording.
- **External trust (no L140).** Options were: owner-attributed finish on the user's request, authoring
  only (no workflow start, finish or return), or reads only until L140.
- **Skill delivery.** Options were: `init` generates provider wrappers from one shipped source, a
  separate install command, or docs and a print command only.
- **Create with an agent.** Options were: start the first step as a real agent attempt, open an idle
  ad-hoc Session as in the demo, or leave L131 out.

## Decision

- **D1 Scope.** In scope: the portable external skill, project-mode Create with an agent (L131, first
  step only, never "prepared"), ad-hoc Session guidance (Idea acceptance 6), and the managed protocol
  brief requirements of the Idea (no native skills or MCP, refuse instead of a silent downgrade).
  Out of scope: the Now-block wording (a UI bug the owner files separately), P103, L140, MCP, starter
  packs, orchestration and the NEvo migration.
- **D2 External trust.** The skill MAY run `workflow start` and `workflow finish` as the local owner
  only when the user asked for it in that conversation. These actions are recorded and labelled as
  the owner's. The skill stops and asks before any owner-authority result. This is instruction-only,
  and the skill says so.
- **D3 Delivery.** One provider-neutral skill source ships with the CLI package. `nevo-specflow init`
  generates versioned `.claude/skills/nevo-specflow` and `.agents/skills/nevo-specflow` wrappers from
  it, and a read command prints it as a manual fallback.
- **D4 Create with an agent.** The project Create's "With an agent" method creates the Specification
  and starts Run with agent on its first agent-executable step as a real E6 agent attempt, landing in
  that Session.

## Consequences

- External work stays owner-attributed until L140. Nothing in this Specification adds an agent
  identity outside Runtime.
- The guard before owner-authority results is enforced for managed agents (D17 confirmation) but not
  for external agents. The skill and the docs state this limit.
- `init` writes files into provider folders. Re-running it must update the skill without clobbering
  the user's other skills.
- Create with an agent depends on E6's availability checks. A Create whose agent cannot start must
  still leave a usable Specification.
- The demo's idle-Session Create with an agent now differs from project mode. Aligning them is not
  part of this Specification.
