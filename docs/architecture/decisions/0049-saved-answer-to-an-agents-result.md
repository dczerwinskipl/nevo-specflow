---
id: adr.0049-saved-answer-to-an-agents-result
type: adr
title: "The owner's answer to an agent's result is saved while an agent works"
status: current
date: 2026-12-28
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [agent, confirmation, attempt-journal, automation, recovery, concurrency]
summary: >
  Confirm and Reject of an agent's result are taken at any time. In a free checkout they apply at once.
  While an agent works there the answer is saved in the journal of the attempt it decides and applied
  after that Turn, before any other agent starts, with or without automation. An answer that cannot be
  applied goes back to the owner with its reason; it never disappears.
related:
  - adr.0026-agent-step-execution
  - adr.0034-decision-requests-are-escalated-agent-notes
  - adr.0035-held-suspension-of-an-agent-attempt
  - adr.0042-automation-of-a-specification
  - adr.0047-one-rule-for-an-unfinished-git-operation
---

# 0049 — The owner's answer to an agent's result is saved while an agent works

## Status

Current. Owner decision of 2026-12-28 (issue 547). It amends [ADR 0026](0026-agent-step-execution.md) D17.

## Context

A result with `confirmation: owner` waits for the owner while the next agent already works in the same
checkout. Confirm and Reject were ordinary owner writes, so they were refused until that Turn ended
(`WORKFLOW_SPECIFICATION_BUSY`), and with automation the next agent could start right after it.

They cannot simply be written beside the working agent, as a decision on a note is
([ADR 0034](0034-decision-requests-are-escalated-agent-notes.md)). A note decision is a new file of its own.
An answer changes a run, which rewrites files all subjects share, and the working agent's commit refuses a
file with two authors. It can also change the status of the Task that agent works on. Applying it earlier
gains nothing: the next agent in the checkout waits for the end of the Turn anyway.

## Decision

**Free checkout: applied at once. Checkout with an unsettled agent Turn: saved.** Which one is decided in the
control-lock section that also admits agent Turns, so there is nothing in between. An unknown outcome of a Turn
counts as unsettled.

**The answer lives in the journal of the attempt it decides**, beside `confirmation: pending`. There is no
queue and no other store. The journal fits because:

- it already holds an owner's decision made during a Turn and applied after it (`returnRequest`, D19);
- Confirm and Reject already need it: without the journal of the attempt there is nothing to decide;
- it is not settled, moved or cleaned while its result is pending, and it survives a restart;
- every write of it is made under the control lock, and no other attempt's Turn writes it;
- it lies outside the checkout, so the working agent's files and commit are not touched.

It is local state: until the answer is applied it exists on this computer only.

**What is saved:** Confirm or Reject, its request id, the owner, the time, the `confirmsDigest` or the feedback, and
its place in the order. The place is a number given under the lock, not a time: clocks step back. An answer is
judged when it is saved like one that is applied at once, so what would refuse it now is said now.

**When saved answers are applied.** After a Turn settled in the checkout: first the finalize and commit of that
attempt, then the decisions on notes, then the saved answers in their order, each by the same Confirm or Reject as
in a free checkout and with its own commit, or, with automatic commits, as the queue groups them: it may join an
answer with a save of a document. Also when the Runtime starts, and once what an answer waited for (a commit, a Git
operation) is over. Checkouts are independent: a run for all of them takes them side by side, each in its own order, so
a commit in the way of one, waited for about ten seconds, holds up no other, and a checkout that fails takes nothing
from the others. What is left stays saved and is tried again.

**No agent Turn starts before they were dealt with.** The admission of a Turn refuses (`WORKFLOW_ANSWER_SAVED`) while
an answer that could be applied is saved in the checkout, and the Runtime applies them first. It also refuses while
the journal of an attempt cannot be read, because that one may hold an answer, and names the file. The owner tries
again first: the read may have failed for a moment only, and without the record its result can no longer be decided.
This holds for every agent: started by hand, by automation, in a Session without a step, or continuing its own
attempt. The one exception is the agent that resolves SpecFlow's own branch update: the answers wait for the end of
that Git operation. Automation does not need to be on.

**An answer is dealt with** when it was applied or needs another look:

- What Confirm would apply is no longer what the owner saw (`confirmsDigest`), or a rule of the finish refuses it
  now: nothing is applied, the answer becomes `needs-review` with its reason, and the result waits for the owner
  again. A change of a Task the answer does not concern is not in the digest and changes nothing.
- An unexpected failure is treated the same way. The answer stays readable with its reason, and the others go on.
- While the commit of another attempt waits or a Git operation is unfinished, the answer stays saved and says so.
- Another SpecFlow operation in the way, such as a commit of documents, or Git holding the index is no verdict on the
  answer either: it stays saved with what refused it, and is tried again. Only what the owner has to clear (a document
  commit that needs recovery, a failed commit of a document of a Task it writes, too many that wait for a decision)
  gives it back. A leftover `index.lock` keeps it saved, with that reason where the works in progress are listed.
- While the run cannot be read, nothing tells whether the answer was applied already: it stays saved with that reason and
  is tried again, never given back or dropped as if it had not been applied. No agent starts meanwhile, and the refusal
  says why.
- A checkout that reads but does not have the Specification, the Task, its run or the attempt (another branch, for
  example) is not an unreadable run: the answer was not applied there. It becomes `needs-review` with that reason and
  holds no agent.
- An answer whose Specification was abandoned meanwhile becomes `needs-review` too. It holds no agent, and no screen
  asks for it, because the run ended.

**Withdrawal** takes the same lock and removes the saved answer. Applying reads the answer again in its own section,
so exactly one of them happens. It returns what was taken back once and keeps nothing, so a client that needs the
feedback takes it before. A withdrawal that came too late is refused, saying how the result was decided, and so is one
that names another answer than the saved one. A second, different answer is refused (`WORKFLOW_ANSWER_SAVED`) until
the first is withdrawn; the same request again is a replay. A withdrawal is also refused while the run cannot be read (a
merge with conflicts, for example): the answer may have been applied already, so nothing is removed, and the refusal says
what could not be read and what to do. Where the checkout has no such run, the journal says whether the answer was
applied: a `saved` or `needs-review` one is withdrawn, an `applied` one never is.

**A crash** between the change and the journal is repaired by the same request id: the run record says that the
answer was applied, and the change is made once. The answer then stays in the journal as `applied`, with a fixed id
for its commit, until that commit was made, so the commit is made once too. No agent starts before it was asked for.

**A decision without its commit is the owner's to know.** The decision stands, and its files are uncommitted. The answer
is kept as `applied` with the `reason`, and the Git state of the checkout names the decision (`uncommittedDecisions`).
It is looked at again about once a minute:

- **Git refuses the commit.** It is tried again. The first refusal is not reported, because it may pass by itself; the
  second one is.
- **The commit leaves files out**, because they hold other uncommitted changes too (`COMMIT_HELD`). Only the owner can
  commit those, so this is reported at once. Files left out that the answer did not write are not its own to report.
- **Automatic commits.** The queue commits the change and tries again as before. A commit it gives up on for good it
  reports itself. One that Git refused more than once, and that the queue still tries, is reported here like a refused
  commit, because nothing else tells the owner.
- **Asking for the commit fails in another way.** The answer is kept with that reason while files of it are uncommitted.

Outside automatic commits the files also ask for the owner's commit (`waits.runWithAgent`), as other files that keep an
agent from starting do. The state is derived from the uncommitted files each time: a commit made anywhere, in a terminal
too, ends it at once, and it survives a restart. Such an answer refuses no start by itself; the start judges the files. It
leaves the journal once nothing of it is uncommitted.

**An applied answer is never applied again.** When the run in the checkout does not record it any more (the owner stashed
or discarded the change, or changed to a branch where the result still waits), the answer leaves the journal and nothing
is written: the result waits for the owner there. A change that comes back later, by `git stash pop` for example, is an
uncommitted save of SpecFlow like any other, and the owner commits it.

**Four states, from one projection.** The position stays `awaiting-confirmation` until the answer is applied, so a
saved answer never counts as a finished step.

| State                          | Position                | `answer`       | Waits for the owner |
| ------------------------------ | ----------------------- | -------------- | ------------------- |
| waits for the owner's decision | `awaiting-confirmation` | absent         | yes                 |
| saved, waits to be applied     | `awaiting-confirmation` | `saved`        | no                  |
| applied                        | what follows            | in the history | as the next step    |
| needs another look             | `awaiting-confirmation` | `needs-review` | yes                 |

The attention items, the counts, automation and every screen take the state from it. While an answer is `saved`, it
says what it waits for (`waitsFor`) or what refused it last (`reason`), and the actions offer its withdrawal
(`withdrawAnswer`) instead of Confirm and Reject.

## Consequences

- The owner answers once and can leave; the run goes on from the answer.
- The start of an agent can take longer by the answers applied before it.
- A held suspension ([ADR 0035](0035-held-suspension-of-an-agent-attempt.md)) needs none of this: no agent starts in
  its checkout while it waits.

## Alternatives considered

- **Writing the answer beside the working agent:** mixes the authors of shared files, see Context.
- **A queue of owner operations:** a second source of truth for what an attempt waits for.
- **Only disabling the buttons:** the owner would still have to come back at the right moment.
