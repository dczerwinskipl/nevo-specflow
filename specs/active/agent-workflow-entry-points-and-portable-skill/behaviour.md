# Behaviour

## Scenarios

## Rules

Carried from the source Idea by the owner (2026-11-25). The next step completes this section.

- **The bound archetype never switches.** An attempt that binds an archetype (for example
  `reviewer`) runs as that archetype for the whole attempt. It MUST NOT switch to another archetype
  (for example `implementer`) because the content mentions that kind of work. The same holds for the
  portable skill: it does not choose or change the archetype the step binds.

## Edge cases

## Acceptance scenarios

These were agreed in Gather requirements (overview.md, decisions.md). The next step adds the
scenarios, rules and edge cases.

- **A1. External skill, Runtime stopped.** An external agent with the installed skill finds the
  project and Specification through the CLI, creates a Specification, registers documents, drafts
  Tasks with the existing owner-attributed commands, and reads `workflow context` for the current
  step. The skill and the README label the OS-user trust limit.
- **A2. External finish on request only.** Asked to finish the current step, the agent runs
  `workflow finish` as the owner with the declared result. For an owner-authority result it stops and
  asks instead. When a gate or dependency blocks the finish, it names the blocker and leaves the
  attempt active.
- **A3. External refusals.** A stale attempt, wrong workspace, missing document or unregistered file
  is refused by the Engine with its diagnostic. While a managed agent Turn holds the project, the
  external write is refused (`SPEC_BUSY`), and the skill tells the agent to wait or ask the owner.
- **A4. Skill delivery.** `nevo-specflow init` on a fresh project writes versioned
  `.claude/skills/nevo-specflow` and `.agents/skills/nevo-specflow` wrappers generated from the one
  shipped source. A re-run updates an older version and leaves an unchanged one and the user's other
  skills alone. A print command serves providers without discovery. No repository-private agent rules
  are needed.
- **A5. Managed brief guarantees (delivered E6, confirmed).** A managed Claude or Codex attempt Turn
  works from the brief without loading native skills or MCP. A provider that cannot take the
  invocation-bound tools makes Run with agent refuse explicitly, never downgrading to an ad-hoc chat.
- **A6. Ad-hoc guidance.** An ad-hoc Turn of a Specification Session gets a brief that lists its
  document operations and says it cannot start or finish a step. Asked to "execute the current step",
  the agent points the owner to Run with agent. No attempt is created. A historical Task association
  of the Session conveys no execution authority.
- **A7. Create with an agent (project mode).** "With an agent" on the project Create form creates the
  Specification, starts an agent attempt of its first agent-executable step (fresh Session, brief,
  claim) and lands in that Session. Nothing in the UI, API or CLI reports the Specification as
  prepared after Create or after that first step. When the agent cannot start (provider not ready,
  dirty baseline), the Specification still exists and the user lands on it with the reason, with Run
  with agent available. Create never fails as a whole.
- **A8. No full preparation.** Asked to prepare a whole Specification, an external or managed agent
  says it does exactly one step. Tests tell a finished first step apart from a prepared Specification.
- **A9. Returned Task attempt (E6 regression, confirmed).** A managed Task implementation attempt 2
  receives its Task context and the failed Review's feedback as its handoff, finishes, and does not
  launch Review by itself.
- **A10. Task drafts (E6 regression, confirmed).** Task creation, dependencies and document
  registration made in an attempt are visible in the UI and CLI at once. An agent's Breakdown finish
  never removes Task drafts the owner created.
- **A11. Archetype stays bound.** A managed attempt that binds `reviewer` runs as reviewer even when
  the subject's content talks about implementation.
