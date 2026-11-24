---
id: spec.agent-workflow-entry-points-and-portable-skill
type: change
title: "Agent workflow entry points and portable skill"
status: draft
change: agent-workflow-entry-points-and-portable-skill
---

# Agent workflow entry points and portable skill

## Context

The source is the draft Idea `ideas.specflow-engine.agent-workflow-entrypoints` from PR #189 (Git ref
gh/pr189). Only that Idea is in scope. The other PR #189 Ideas get their own Specifications. E6
(ADR 0026) has since delivered managed single-step execution (Run with agent, broker, brief,
`workflow context`, finish proposals, Confirm). What exists and what is missing is in research.md.
The owner's decisions are in decisions.md (D1 to D4).

## Goal

A user can ask an agent to work on a Specification from three entry points. All three use the same
one-step execution contract and the same Engine operations:

1. **External agent with the portable skill.** An agent started outside Runtime (Claude Code or Codex
   in a terminal) loads one product-owned, versioned `nevo-specflow` skill. The skill teaches it to
   find the project and subject, inspect before acting, read the step context and documents, edit
   documents and Tasks through the CLI, finish only when the user asks, and stop. Its actions are
   recorded as the local owner, and the skill says so.
2. **Create with an agent in project mode (L131).** The project Create form gets "With an agent". It
   creates the Specification, starts Run with agent on the first agent-executable step as a real E6
   attempt, and lands in that Session. It never reports the Specification as prepared.
3. **Ad-hoc Session guidance.** A write Turn of a Specification Session that is not an attempt gets a
   bounded protocol brief. The brief says what the Turn may do (D11b), that it cannot start or finish
   a step, and that the owner uses Run with agent for that.

The skill and the briefs say how to use SpecFlow. The Engine's step context says what to do now. The
bound archetype says how to do the work, and it never switches during an attempt.

## Non-goals

P103 (full preparation), L140 (external agent identity and claims), MCP or native extensions,
starter packs, orchestration, the NEvo migration, and the Now-block **Start workflow** wording (a
separate UI bug). Also out: automatic continuation or Task selection, batches, schedulers, parallel
worktrees, PR automation, and changes to E6 rules beyond what the entry points need.

## Constraints

- The skill and the briefs MUST use the existing CLI and Engine operations. They MUST NOT define their
  own transitions, context assembly (E6 D13) or state.
- The external skill runs with the local OS user's authority. The skill and the README MUST say that
  this is not an agent identity or proof of the owner's approval.
- The external skill MAY run `workflow start` and `workflow finish` only when the user asked for it in
  that conversation. It MUST stop and ask before any owner-authority result. This is instruction-only,
  and the skill MUST say so.
- The skill MUST find the project, subject and workspace through the CLI. It MUST NOT infer them from
  a folder name, the prompt or an earlier Session.
- The skill has one provider-neutral, versioned source in the CLI package, and the wrappers are
  generated from it. A provider file MUST NOT become authoritative over the Engine definitions.
- Managed Turns MUST NOT depend on native skills or MCP. When a provider cannot take the
  invocation-bound tools, the action MUST refuse explicitly and MUST NOT fall back to an ad-hoc chat.
- Create with an agent MUST reuse the E6 start. It adds no second start path or identity.
- An agent never manufactures owner approval, and a completed chat Turn is never a workflow completion.

## Affected Areas

The CLI package (skill source, `init` wrappers, a print command, packaging). The Runtime brief for
ad-hoc Turns. Runtime and Engine Create (`architecture.runtime.specification-create-lifecycle`). The
UI Create form and the post-Create landing. Docs: Create, CLI, the README trust note, the L131 open
item, and roadmap coverage.

## Acceptance Criteria & Verification

The scenarios A1 to A11 in behaviour.md (Acceptance scenarios) are the acceptance criteria. A1 to A8
cover the new work: external skill with Runtime stopped, finish only on request, external refusals,
skill delivery through `init`, managed brief guarantees, ad-hoc guidance, project-mode Create with an
agent, and no full preparation. A9 to A11 confirm Idea rules E6 should already meet: the returned
Task attempt, Task drafts, and the bound archetype.

Readiness: requirements agreed. The next step writes the rest of behaviour.md and backend.md. Still
open for it: the Create request shape, the skill's version and update rule in `init`, the print
command's name, and the ad-hoc brief's budget.
