---
id: adr.0036-interrupted-agent-attempt
type: adr
title: 'An interrupted agent attempt ends without a result, and a new attempt continues the step'
status: current
date: 2026-12-15
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [agent, interruption, attempt-commit, continuation, provider, session]
summary: >
  The owner may interrupt an open agent attempt once its Turn is proven settled. The attempt ends
  `interrupted`, with no transition and no result, and the run rests `ready` at the same step,
  with the handoff passed through. Its uncommitted work is committed as work in progress under the
  attempt's own attribution (`Nevo-Outcome: interrupted`, `Nevo-Work: commit`), after the owner
  confirmed a digest of it; an attempt with nothing of its own needs no disposition. A new attempt
  of the same step, in a new Session with any agent the step allows, continues with a deterministic
  continuation brief. The interrupt is refused while anything about the attempt is uncertain or
  waits for a decision. Actor epochs are rejected.
related:
  - adr.0026-agent-step-execution
  - adr.0029-owner-commit-of-checkout-files
  - adr.0030-session-policy-and-session-groups
  - adr.0032-agent-note-lifecycle
  - adr.0035-held-suspension-of-an-agent-attempt
  - architecture.workflow.workflow-agent-attempts
  - architecture.runtime.agent-step-execution
---

# 0036 — An interrupted agent attempt ends without a result, and a new attempt continues the step

## Status

Current once C1 PR 1 merges. Owner decisions of issue #218: round 1 (D5–D8) and round 2
(C1 O1–O6, Mock/UX), 2026-12-15. It **amends**:

- ADR 0026 D19: a new owner action;
- ADR 0035: the work-in-progress attempt commit also serves an interruption;
- ADR 0030: a continuation starts in a new Session.

It does not change the held suspension (0035), Take over, Return or the attempt commit of a finished
attempt.

Delivered in steps. The first delivers decisions 1 to 8, 10 to 12 and the Engine, Runtime, CLI and
HTTP surface of 9, the continuation brief with the end cause of the interrupted Turn included.
The third step delivered `workflow previous` (9). The native-resume classification (13), the owner's
UI and the renaming of the Specification NOW state follow in other steps of issue 218, as do: the successor check listing
dirty paths of other subjects, `interrupt/check` reporting `checkout-busy` through the lock-free
holder read, and the display variants of an interrupted attempt's notes.

## Context

An agent attempt stays bound to one actor: provider, model and Session (ADR 0026). When that
provider stops for a quota or rate limit, refuses to resume its native conversation, or the owner
simply wants another agent, Continue cannot change the agent (ADR 0030 §5). Until now the only
route was Take over, a manual commit of the agent's files under the owner's name, and Hand to agent.
That put the agent's code under the owner, added an owner attempt, and left the next agent's brief
without the earlier work, because prior work counts only attempts that ended with a transition.

## Decision

1. **Outcome.** The workflow core gains the attempt outcome `interrupted` and the command
   `interrupt`.
   - The active attempt ends with no transition, result or feedback.
   - The run rests `ready` at the same step, like after a rejected confirmation; it is not a
     take-over, which is never the last record.
   - The handoff passes through, so the next attempt receives the handoff the interrupted one
     received.
   - Its continuation is always `owner-action`.
   - Step, gates, scope, Task status and Specification are unchanged. Nothing counts as done or
     reviewed.
   - It applies to agent attempts of every work step, Specification steps included.
2. **Who may interrupt.** Only the owner: HTTP `POST …/workflow/agent-execution/interrupt`, the CLI
   `workflow interrupt`. The broker refuses it for agents.
   - The policy key `interruption: { work: { delegated: [commit] } }` on a work step is reserved
     for a later non-owner actor (#381). Nothing loads or honours it yet.
3. **When it is refused.** The interrupt is allowed only on positive evidence that the attempt is
   settled. It is refused, with the reason and the next action, when:
   - another attempt's commit waits;
   - the checkout or the attempt's Turn has an unsettled claim (working, stopping, unknown);
   - a Turn write is still open;
   - the attempt's suspension is held or being confirmed;
   - its proposal is pending;
   - a return waits to apply;
   - another interruption of it is in progress;
   - the facts cannot be read in full;
   - the work differs from what the owner was shown;
   - the work cannot be attributed to the attempt (changed since it stopped, mixed with another
     author's change, too large to verify, partially staged, an unregistered or hand-edited
     SpecFlow file, a nested repository).
4. **The work.** The attempt's work is computed from records:
   - its ledger entries;
   - the dirty set recorded when its last Turn settled;
   - the checkout, which must still match both.

   It has `work: none` only when the attempt left nothing but SpecFlow's own records; otherwise
   `work: commit`. The owner names the digest of the work as shown (`interruptsDigest`).

5. **The commit.** It is the attempt commit with:
   - the attempt's ledger author and model trailer;
   - `Nevo-Action: attempt-commit`, `Nevo-Outcome: interrupted`, `Nevo-Work: commit` (absent when
     only records are committed);
   - the subject "work in progress, interrupted".

   The owner authorizes it but is not its author.

6. **Journal and recovery.**
   - The attempt journal records `interruption`: `interrupting`, then `interrupted` with the commit
     pending. From the first record, the attempt's paths are held as for a pending attempt commit.
   - While an interruption is recorded, the attempt refuses a new Turn, Continue, Take over, Return
     and owner messages.
   - Startup recovery completes an interruption that a crash left behind, after checking that the
     attempt's last Turn is the one judged. Otherwise the state is corrupt and nothing is committed.
   - The same request replays; another request is a mismatch.
7. **A failed commit holds the checkout.** No attempt starts until the commit succeeds. Retry
   commit comes first.
   - The owner's own commit of the files (ADR 0029) is an explicit recovery exception to the
     attribution rule, never an automatic fallback. It carries no agent trailers and never reads
     as completed.
   - History and the brief state that the owner committed the interrupted work and name the commit.
8. **The successor.** The next attempt of the step is an ordinary start, with every readiness,
   gate, scope, policy and admission rule judged again.
   - In this decision it always starts in a new Session.
   - Its link to the interrupted attempt is derived from the run records (the record just before
     it), never from client input.
   - If its start fails, the interrupted work stays committed and the start can be retried.
   - The owner may secure the work without starting an agent.
9. **Continuation brief.** A deterministic section built from records only:
   - the interrupted attempt and its end cause;
   - its commit or the absence of work;
   - notes it resolved, marked;
   - owner messages not confirmed as read, as context only;
   - its claims, fenced as untrusted;
   - the uncertainties;
   - how to read more.

   It lists at most three consecutive interrupted predecessors and counts the rest. An agent may
   read a predecessor's conversation through the brokered `workflow previous`: only the Turns of
   that chain, bounded, with tool work as name and state only.

   `workflow previous` is a read only the Runtime can serve (the Session store is the Runtime's),
   so it is a brokered read (command placement `brokered-read`, operation `workflow.previous`) and
   the offline CLI refuses it outside a Turn. The Runtime derives the chain from the run records of
   the Turn's own attempt, never from the agent's arguments; `--attempt` only selects within it.
   It shows only entries of the Turns each predecessor's journal bound, newest first: SpecFlow's
   brief as one line, tool work as operation counts and failures, never a tool's input or output
   or a content reference. A page holds at most 40 entries or 32 KiB, and a Turn reads at most 10
   pages of each predecessor (then the Session view). What it shows is context, never
   authorization: the Turn's own scope still decides every write.

10. **Independent steps.** For an archetype whose `sessionPolicy` is `own` or `fresh` (Review),
    the successor gets no predecessor claims and no transcript. An interrupted Review produces no
    verdict, and the next Review judges independently. Independence is read from the definition,
    never from step names.
11. **Review sees the work in progress.** Prior work lists the commits of interrupted attempts of a
    step beside the attempt that finished it, marked unfinished, so a Review sees all of the work.
12. **Notes.** No note is reopened by the interrupt. A resolution or rejection by an interrupted
    attempt is marked where it is shown (Notes, history, the continuation brief and the Review
    brief), after the derived reopen and decision currency rules. Unsecured work never reads as a
    done resolution.
13. **Native resume.** A resume the provider refused on a structured signal ends its Turn
    `native-resume-refused` (Turn error reason, `turn.end.cause`).
    - Continue is then refused (`continue` reason `native-resume-refused`) while that Turn is the
      attempt's last, with Check again, which reads it anew. It never marks the Session, and the
      provider may honour a later resume. The refused resume is not retried automatically: the
      automatic continuation with queued messages stops at it (`continueRefusal`).
    - Switch agent is then the primary action; Resume agent stays in ⋯, disabled with the reason.
    - Unknown is never read as lost. Nothing is derived from error text.
    - Per provider (evidence recorded 2026-12-15 with the real CLIs, in the provider references):
      - Antigravity: the resumed `init` naming another conversation is the only refusal signal; the
        other conversation is never bound. A missing or deleted conversation (CLI 1.5.25) answers
        with a `result` of status `ERROR` before any `init`, whose only cause is English text: it
        stays a provider error.
      - Codex: a `thread/resume` of a missing thread or rollout (0.167.0-alpha.3.2) answers a
        generic JSON-RPC `-32600` with English text and no `data`, and the app-server schema
        defines no dedicated code or `data` for it: it stays a provider error. `CodexRpcError`
        keeps the structured `code` and bounded `data` for a future signal.
      - Claude: no structured signal; it stays a provider error or unknown.
    - A permanent "native context lost" mark on a Session (`native-session-unavailable`, defined in
      the contract) requires recorded real-CLI evidence of a structured signal per provider. The
      evidence above proves none, so no provider raises it.

## Consequences

- Codex stopped by a limit can be followed by Claude on the same step, with Codex's partial work
  committed under Codex's attribution. Review then sees both commits.
- On NOW, the Task page and the Session notice the owner sees one primary action per state:
  Resume agent, Switch agent, Check outcome, Retry commit, Confirm, and so on. The other legal
  actions are in ⋯. Switch agent is primary after a limit or a refused resume.
- The Specification NOW state formerly named `interrupted` (an open attempt whose Turn ended
  without a result) is renamed `stopped`.
- An agent attempt whose start crashed after it was bound to the run and before its journal was
  written has no journal to judge: it cannot be interrupted, and the owner takes it over instead.
- Stash, discard and restore of an interrupted attempt's work are not part of this decision. They
  come as further dispositions of the same operation (#328 S3b/S3c).

## Rejected

- **Actor epochs** (re-binding an active attempt to another provider). They break "one attempt,
  one actor", which the journal, the attribution, the commit trailers and replay rely on.
- **Take over plus a manual commit as the continuation route.** It puts the agent's code under
  the owner and hides it from the next agent's brief.
- **Interrupt as a way around the rules that end attempts.** It takes no transition, cannot
  discard, and cannot run while a decision or an execution is open.
- **A model-written summary of the previous attempt.** It is not deterministic, and it would
  launder claims into facts.
- **Reusing the interrupted attempt's Session for the successor** (in this decision).
