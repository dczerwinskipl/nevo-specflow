---
id: adr.0028-agent-executions-scoped-to-their-checkout
type: adr
title: An agent execution claims its checkout, not the project
status: current
date: 2026-11-30
scope: specflow
areas: [runtime, workflow, ai]
tags: [agent-execution, claims, concurrency, worktrees, configuration]
summary: >
  The execution claim of an agent Turn is the checkout it runs in (`checkout:<workspaceId>`), no
  longer the whole project. Agents of Specifications in different worktrees run at the same time;
  the same checkout (the Tasks of one Specification, Specifications sharing a checkout) stays
  exclusive. Workflow writes are admitted against the claim of the Specification's own checkout;
  the definitions install stays project-wide. The project caps agents at once with
  `sessions.maxConcurrentAgents` (default 3). The UI's `project-busy` becomes `checkout-busy`, plus
  `agent-limit`.
related:
  - adr.0026-agent-step-execution
  - adr.0027-locks-released-only-on-positive-evidence
  - architecture.runtime.workspace-execution-claims
  - architecture.runtime.agent-step-execution
  - architecture.runtime.configuration
---

# 0028 — An agent execution claims its checkout, not the project

## Status

Current. Owner rule after dogfood round 4b (2026-11-30): "Different Specifications should run in
parallel without problems, especially since they're on separate worktrees." Amends
[ADR 0026](0026-agent-step-execution.md), whose consequence "at most one agent execution runs per
project" it replaces.

## Context

Dogfood 4b (B4): starting an agent step on a second Specification was refused as `project-busy`
while another Specification's agent ran, so all work was serial (two Task steps alone took 1 h
45 min). Every Specification with a worktree has its own checkout and branch.

The claim was project-wide (`project-write:<projectId>`, `execution/model.ts`) because "a native CLI
agent started in one checkout can check out branches, commit, rewrite refs or edit another
worktree": a checkout claim "would pretend a containment that does not exist". But the project-wide
claim never contained the agent either. The protocol is cooperative (ADR 0026, trust model): the
claim keeps other Engine writers out, and a write past the Engine is detected by the finish, not
prevented. What the project-wide scope bought was serial work across checkouts that share nothing
an Engine writer touches.

What is really shared, and what is not:

| Shared thing                                                 | Shared by checkouts?                  | Safe for concurrent writers                                              |
| ------------------------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------ |
| Working tree, index (`index.lock`), checked-out branch, HEAD | no: one per worktree                  | the claim must be exclusive per checkout                                 |
| Git object store                                             | yes                                   | yes: objects are written atomically by content name                      |
| Branch refs, `packed-refs`, `gc --auto`                      | yes                                   | yes: per-ref lock; `packed-refs` locked only to delete or pack; `gc.pid` |
| Registry, journals, ledger (Project Home)                    | yes                                   | yes: written only under the short project control lock                   |
| Document commit queue, manual commit lease                   | no: one per checkout (ADR 0016, 0018) | already per checkout                                                     |
| Provider processes, CPU                                      | the workstation                       | a resource limit, not a safety one                                       |

## Decision

1. **The claim is the checkout.** An execution claims `checkout:<workspaceId>` of the workspace it
   runs in (the Engine's own checkout or a Specification's worktree). The claim algebra already
   makes `checkout:` exclusive against `checkout-scoped:` of the same workspace, so a second agent,
   a Close of that checkout and a Create, document change or manual commit into it are refused,
   and the same writes elsewhere are admitted. A Specification's Tasks share its checkout and stay
   serial; so do Specifications that share a checkout (the primary one).
2. **Workflow writes are scoped to the Specification's checkout.** Every write of a Specification's
   state (the execution store, the agent attempt's journal) asks only the claims of the checkout
   the Specification is bound to (`specificationWriteScope`; the registry lookup runs only when
   some claim is unsettled). Writes with no Specification (the definitions install, an archetype's
   remembered model) stay project-wide: every unsettled agent refuses them.
3. **Crash recovery and evidence stay per claim.** Nothing about release changes: a claim settles
   only on a not-dispatched or native-result receipt
   ([ADR 0027](0027-locks-released-only-on-positive-evidence.md) for the owner evidence). A claim
   left `dispatched` or `unknown` by a crash holds its own checkout only; recovery of one attempt
   never waits for another's.
4. **A limit of agents at once.** The project policy `sessions.maxConcurrentAgents` (whole number
   1 to 16, default 3, project config only) caps executions `admitted` or `dispatched` at once.
   The Engine enforces it in the admission's control-lock section (`EXECUTION_LIMIT`); a claim in
   `unknown` does not count. Not hard-coded to 1: three worktrees in parallel is the default.
5. **Explain before action, in the checkout's words.** The agent option's `project-busy` becomes
   `checkout-busy` (another agent works in this subject's checkout), and `agent-limit` is new (as
   many agents as the project allows work elsewhere; the detail names the key). The projection's
   `projectHold` becomes `checkoutHold` and names only an agent of the same checkout.
6. **Agents run no Git housekeeping in the shared repository.** Every write Turn's provider
   process gets `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>` for `gc.auto=0`
   and `maintenance.auto=false` (`sessions/lifecycle/agent-git-environment.ts`): its own Git
   processes inherit them, no repository config changes. The `gc --auto` an agent's `git commit`
   would trigger (`pack-refs`, prune) can no longer rewrite `packed-refs` under another checkout's
   Engine operation.
7. **Close waits out another Git process's ref locks.** Before it records the publication intent,
   a Close waits, bounded (10 s), until the target checkout's `index.lock` and `HEAD.lock`, the
   target branch's ref lock and `packed-refs.lock` are free; when they stay held it is refused with
   `CLOSE_CONFLICT` naming the lock, nothing changed, and the same Close can be retried. If a lock
   appears in between, the fast-forward is completed from the state Git left: run again when Git
   refused first, or the branch moved by compare-and-swap (`update-ref <new> <old>`) when Git had
   already checked out; both retried, bounded, while the lock is held
   (`version-control/git/ref-locks.ts`). Worktree add and remove touch no shared ref.
8. **A crashed attempt keeps its slot.** A claim a crash left `admitted` or `dispatched` counts
   against `maxConcurrentAgents` until its Session is recovered. The `agent-limit` explanation says
   how many slots such attempts hold (claims this Runtime does not run).
9. **Create says which checkouts an agent holds.** Create's options mark a checkout an agent works
   in `selectable: false`, reason `agent-working`, and not an integration destination
   (`integrationSelectable: false`): a Create into it, or one that names it as the merge target
   (which claims `checkout:<destination>`), is explained before the owner submits.
10. **Legacy claims.** A journal recorded with `project-write:` before this decision is still read
    and still overlaps everything until it settles, so an upgrade never admits a writer beside an
    unsettled old claim.

## Consequences

- Agents of different Specifications in their own worktrees run concurrently and commit to their
  own branches; their Engine commits race safely into the one repository.
- The Tasks of one Specification are still one at a time: they share a checkout. Parallel Tasks
  would need a worktree per Task, a separate decision.
- A misbehaving agent that writes in another checkout is detected there (dirty baseline at the next
  start, the finish's judgement), as before; it was never prevented.
- The Auto bypass of [ADR 0026](0026-agent-step-execution.md) D20 reaches further. An agent in Auto
  that runs the product CLI without the Turn's variables (`env -u NEVO_AGENT_CAPABILITY …`) or with
  `--project-root` acts as the owner's local CLI. Under the project-wide claim its own unsettled
  claim refused every workflow write in the project; now it refuses only those of its own checkout,
  so an agent on Specification A can confirm, return or edit Specification B in another checkout.
  Not addressed here: mitigation is the open owner question of the
  [agent access policy](../../ideas/specflow-runtime/agent-access-policy.md).
- The NOW page and Run with agent say which checkout is busy, or that the project's limit is
  reached, instead of "the project is busy".

## Rejected

- **A claim per Specification id** without the checkout: two Specifications in the primary checkout
  would share one index and one dirty set, and the attempt commit could no longer attribute work.
- **A claim per Task**: the same reason inside one worktree.
- **Keeping the project-wide claim until a sandbox exists**: it does not contain the agent today
  either; it only serialises independent work.
- **A hard-coded limit of one**, or no limit: one is the defect; none lets an owner start more
  provider processes than a workstation runs well.
