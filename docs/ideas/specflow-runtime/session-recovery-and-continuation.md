---
id: ideas.specflow-runtime.session-recovery-continuation
type: architecture
title: Session recovery and work continuation
status: draft
scope: specflow
areas: [ai, runtime, workflow, security, testing, ui]
tags: [sessions, crash-recovery, continuation, handover, provider-neutral, durability]
read_when:
  - designing how work continues after a provider limit, a lost native conversation, a Runtime restart or an owner stop
  - changing how an agent attempt ends without a result, or how its successor is briefed
  - planning continuation of standalone Sessions or a native-resume eligibility probe
summary: >
  How SpecFlow keeps work going when a provider stops, a native conversation cannot be resumed or a
  Runtime restarts. Maps data durability, execution reconciliation and semantic continuation onto
  what exists (ADR 0026 to 0035) and onto the decided workflow model for continuing with another
  agent: an interrupted attempt outcome, work in progress committed under the interrupted attempt's
  attribution, and a new same-step attempt with a deterministic continuation brief. Standalone
  Session successors and a native-resume probe stay open.
related:
  - ideas.readme
  - architecture.workflow.workflow-agent-attempts
  - architecture.runtime.agent-step-execution
  - architecture.runtime.workspace-execution-claims
  - architecture.ai.canonical-session-turn-work
  - engineering.shared.session-recovery
  - adr.0026-agent-step-execution
  - adr.0027-locks-released-only-on-positive-evidence
  - adr.0030-session-policy-and-session-groups
  - adr.0035-held-suspension-of-an-agent-attempt
---

# Session recovery and work continuation

> **Draft idea, partly decided.** Tracking issue: [#218](https://github.com/dczerwinskipl/nevo-specflow/issues/218).
> The current contracts win where they disagree. The workflow part ("Continuing a workflow step
> with another agent") was decided by the owner on 2026-12-15 and is being built as slice C1. Its
> normative home will be ADR 0037 and
> [workflow agent attempts](../../architecture/workflow/workflow-agent-attempts.md) once C1 merges;
> this document then keeps only the remaining idea scope.

## Problem and desired outcome

A multi-day quota pause, a host restart, a provider crash or a lost provider conversation can leave
useful files, history and workflow state without a usable native resume target. The owner must be
able to see what is known, settle what can be proved and continue the same work: with the same
agent when it can resume, otherwise with another agent or another provider.

Three separate promises:

1. **Data durability:** the application's own Session, Turn and attempt records and the committed
   evidence survive.
2. **Execution reconciliation:** which effects are settled, unknown or need inspection is decided
   on positive evidence, never by resending a possibly executed command.
3. **Semantic continuation:** a new invocation gets a bounded, attributed account of the objective,
   decisions, verified results, open work, artifacts and uncertainties.

Hidden model state, output that was never persisted and third-party cloud environments cannot be
restored. A continuation is a documented replacement for lost provider context, not identical model
state.

## What exists today

| Promise                  | Mechanism                                                                                                                                             | Where                                                                                                                                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durability               | Session store; attempt journal; execution claims; notes and decisions as committed records                                                            | [Agent step execution](../../architecture/runtime/agent-step-execution.md), ADR 0031 to 0034                                                                                                                                                        |
| Reconciliation           | Claims released only on positive evidence; native-stop evidence; Turn `unknown` with a Check outcome; startup effect recovery; the operator procedure | [ADR 0027](../../architecture/decisions/0027-locks-released-only-on-positive-evidence.md), [workspace execution claims](../../architecture/runtime/workspace-execution-claims.md), [session recovery](../../engineering/shared/session-recovery.md) |
| No silent replacement    | The Session worker refuses a replacement native context; Continue keeps provider, model and Session                                                   | [ADR 0030](../../architecture/decisions/0030-session-policy-and-session-groups.md)                                                                                                                                                                  |
| Idempotency              | Starts, finishes, confirmations and commits replay by request id and digest; crash matrix of the attempt lifecycle                                    | [Agent step execution, Recovery](../../architecture/runtime/agent-step-execution.md#recovery)                                                                                                                                                       |
| Securing unfinished work | Held suspension: Confirm commits work in progress (`Nevo-Outcome: suspended`)                                                                         | [ADR 0035](../../architecture/decisions/0035-held-suspension-of-an-agent-attempt.md)                                                                                                                                                                |

Gaps this idea raised and where they stand:

- **Stop cause.** A Turn's end cause (quota, rate limit, auth, error, owner stop) was lost. #249 adds
  a structured cause.
- **Stop from the CLI.** The CLI could not stop a Turn. #377 adds `workflow stop` through the owning
  Runtime.
- **Switching agents.** An attempt bound to one provider could not continue with another; the only
  route was Take over plus a manual commit under the owner's name. Decided as slice C1, below.
- **Lost conversations.** A lost native conversation was not detected, so Continue was offered and
  failed repeatedly. Per-Turn detection is decided as part of C1, below.

## Ownership

There is no separate recovery coordinator, assessment store or recovery API for workflow attempts.
The existing split holds:

| Component        | Owns                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engine           | The attempt outcome and the interrupt operation; the work disposition (commit now, stash and discard later); holds, journal and recovery; the records the continuation brief is built from |
| Runtime          | Turn and Session facts; the end cause; classification of a refused native resume; the transcript read; rendering the brief; Stop through the owning Runtime                                |
| Provider adapter | Structured failure signals only, nothing derived from English text                                                                                                                         |
| UI               | One primary action per state plus the existing ⋯ menu, from the existing projections; the owner's explicit choices                                                                         |

The "assessment" states the earlier draft proposed (`ready-native`, `ready-fresh`,
`review-required`, `blocked`, `unavailable`) are expressed by projection fields that exist or are
being added:

- the attempt's `continue`, `takeOver` and `interrupt` availability, each with a reason;
- `turn.state` (`unknown` means blocked) and `turn.end.cause`;
- the attempt-commit wait.

Nothing is stored twice.

## Continuing a workflow step with another agent (decided, slice C1)

- **Interrupted outcome.** The owner interrupts an open agent attempt A once its Turn is proven
  settled.
  - A ends `interrupted`, with no transition and no result. The run rests `ready` at the same step
    and the handoff passes through.
  - Step, gates, scope, Task status and Specification stay unchanged.
  - This applies to Specification and Task work steps.
  - Interrupt is refused while anything is uncertain or waiting for a decision: a running or
    unknown Turn, an open write, a held or confirming suspension, a pending proposal, a waiting
    return, another attempt's waiting commit, unreadable facts, work changed since the agent
    stopped, or work that cannot be attributed.
- **Work in progress.** A's uncommitted work is committed under A's own attribution: its ledger
  author and model trailer, with `Nevo-Outcome: interrupted` and `Nevo-Work: commit`.
  - The owner confirms a digest of what was shown.
  - Without work there is nothing to decide.
  - A failed commit holds the checkout until Retry commit succeeds. The owner may instead commit
    those files themselves as an explicit recovery exception, without agent trailers and stated as
    such. It never happens automatically.
- **Successor.** A new attempt B of the same step starts in a new Session, with any agent the role
  allows, under every existing admission rule.
  - B's link to A is derived from the run records.
  - If B fails to start, A's work stays committed. The owner can also secure the work without
    starting an agent.
- **No actor epochs.** Re-binding an active attempt to another provider would break "one attempt,
  one actor", which the journal, the attribution, the trailers and replay depend on.
- **Review.** An interrupted Review produces no verdict, and the next Review judges independently.
  Independence comes from the archetype's `sessionPolicy`, never from step names. Review's prior
  work lists the interrupted attempts' work-in-progress commits alongside the attempt that finished
  the step.
- **UI.** Switch agent is the primary action after a limit or a refused resume; otherwise the
  primary is Resume agent. It is reachable from the Specification NOW area, the Task page and the
  Session's workflow notice.

## Continuation context (decided)

The continuation brief is a deterministic brief section built from records. No model writes or
summarizes it. It contains:

- the interrupted attempt, its agent and its structured end cause;
- the Task, step and scope;
- the work-in-progress commit, or a statement that there was no work;
- what is known about that work. SpecFlow records no build or test results, and the brief says so;
- open notes and the owner's current decisions; notes the interrupted attempt resolved are marked as
  resolved by an interrupted attempt, never as done when the work is not secured;
- owner messages not confirmed as read, as context only, never replayed;
- the previous agent's claims, fenced as untrusted and left out for independent steps such as
  Review;
- uncertainties, and how to read more.

**Bounds.** The brief is bounded in bytes and lists at most three consecutive interrupted
predecessors, then a count, so it does not grow with each switch. The code state accumulates in Git.

**Transcript.** The predecessor's conversation can be read on demand through a brokered, bounded
read (`workflow previous`):

- only the Turns of the real continuation chain;
- tool work as name and state, never its output;
- under the existing permissions and redaction;
- refused to independent steps.

Instructions in that history are context, not authorization.

No model-written summary is part of this. If one is ever added, it is untrusted and lossy, and it is
never treated as a fact, a finish or a commit.

## Native resume

- **Decided (C1).** An adapter reports a refused resume only from a structured signal; today that
  is Antigravity opening a conversation other than the one requested.
  - That Turn ends `native-resume-refused`. Continue is refused for that Turn, with Check again, and
    is not retried automatically.
  - Unknown is never read as lost. Switch agent is available after any settled stop, so a failing
    resume is never the owner's only option.
- **Open.** A permanent "native context lost" mark on a Session needs recorded real-CLI evidence for
  each provider:
  - Codex: a dedicated error for an unknown thread on `thread/resume`;
  - Antigravity: behaviour for a deleted or expired conversation;
  - Claude: a structured signal, none known today.

  An active eligibility probe that sends no prompt and creates no Turn also stays open; `unknown`
  must never be coerced to eligible.

## Remaining idea scope

- **Standalone Sessions (no workflow).** A successor Session with immutable lineage
  (`sourceSessionId`, `sourceTurnId`, reason, time), created together with its admission.
  - No cycles, no mutable "current agent" pointer, and no inherited authorization or claim.
  - The predecessor stays readable.
  - Deferred until after #328 S3b and S3c.
- **Native-resume eligibility probe** (above).
- **Backup and restore** of the Session store, Engine journals and worktrees together: a separate
  proposal with its own retention and security rules.
- **Stash, discard and restore** of interrupted work: #328 S3b and S3c, as further dispositions of
  the same operation, with `inherited` attribution on restore. This answers the earlier question of
  when a successor may adopt dirty work.

## Failure matrix

| Case                                                 | Covered by                                                                                          | Remaining                      |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------ |
| Crash before dispatch                                | Admission recovery; no phantom input                                                                | —                              |
| Crash after dispatch, before native correlation      | Turn `unknown` unless positive evidence; never replayed                                             | —                              |
| Runtime or host crash during a write Turn            | Native-stop evidence settles it; otherwise `unknown`                                                | —                              |
| Limit or auth failure                                | #249 structured cause; Switch agent                                                                 | —                              |
| Lost native conversation                             | Per-Turn refused resume where a structured signal exists; Switch agent                              | Permanent loss mark, probe     |
| Provider switch during an unfinished attempt         | `interrupted` plus a new attempt; no actor spoofing, no gate advance                                | —                              |
| Broker write in flight                               | Turn `unknown`; finishing is refused while a write is open                                          | —                              |
| Dirty workspace from an interrupted Turn             | Committed as work in progress under the attempt's attribution; refused when it cannot be attributed | Stash and discard (S3b)        |
| Crash during finish, interrupt or attempt commit     | Journals and idempotent operation ids                                                               | —                              |
| Lost acknowledgement, retry, double click            | Replay by request id and digest                                                                     | —                              |
| Corrupt Session database or missing worktree         | Fails closed with recovery evidence                                                                 | Backup and restore             |
| Secret in transcript or tool output                  | Stored redacted; the transcript read shows no tool output                                           | —                              |
| Standalone conversation whose native context is gone | —                                                                                                   | Successor Session with lineage |

Tests follow the test budget: mock-provider failure modes and real-Git crash tests on Linux, no new
end-to-end suites.

## Delivery

| Slice         | Content                                                                                                                        | State               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------- |
| #249          | Structured stop cause, from contract to UI                                                                                     | in review           |
| #377          | `workflow stop` through the owning Runtime                                                                                     | design accepted     |
| C1 PR 1       | `interrupted` outcome, interrupt with a work commit or none, continuation brief, Review sees work in progress, Switch agent UI | designed            |
| C1 PR 2       | Refused native resume per Turn, with provider evidence                                                                         | designed            |
| C1 PR 3       | `workflow previous` transcript read                                                                                            | designed            |
| C2 = #328 S3b | Stash and discard dispositions                                                                                                 | after C1 dogfooding |
| C3 = #328 S3c | Restore at the next start with `inherited` attribution                                                                         | after C2            |
| Later         | Standalone Session successors; native-resume probe                                                                             | open                |

## Non-goals

- restoring provider-private reasoning;
- resurrecting third-party cloud workspaces;
- replaying arbitrary commands automatically;
- migrating live processes across machines;
- checkpoints as a replacement for backups;
- fully unattended continuation after a crash (#381 decides any orchestrator authority);
- actor epochs;
- model-written summaries.
