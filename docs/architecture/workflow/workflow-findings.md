---
id: architecture.workflow.workflow-findings
type: architecture
title: Findings of a workflow run
status: current
scope: specflow
areas: [workflow, runtime, cli]
read_when:
  - changing how a finish raises, answers or closes findings
  - changing which results open findings hold back
  - changing the signals about findings that repeat
summary: >-
  Findings a judging step raises with its finish: entries, states computed from the history, who may
  change them, the owner's decisions, the refusal of a passing result and the repetition signals.
related:
  - adr.0040-findings-of-a-workflow-run
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.workflow.workflow-definitions-and-gates
  - architecture.workflow.workflow-continuation-and-attention
  - architecture.workflow.workflow-storage-and-recovery
  - architecture.runtime.agent-step-execution
---

# Findings of a workflow run

A step that judges work reports each problem as a finding. The finding stays open over the later
attempts of the run until somebody entitled to settles it. The decision and its reasons are in
[ADR 0040](../decisions/0040-findings-of-a-workflow-run.md). The code is `workflow/findings/`; the
stored decision is `workflow/state/finding-decision.ts` and its operation
`workflow/operations/decide-finding.ts`; a person's saved answers are `workflow/operations/answer-finding.ts`.

## Entries of a finish

`finishStep` and an agent's finish proposal take `findings`. An entry is either a new finding or one
change of a finding the run has:

```yaml
- place: src/export.ts:42 # one line, at most 300 characters
  severity: blocking # or minor
  text: The export ignores the filter. Apply it before the page is cut.
- id: F1
  verified: Read the change and ran the test.
```

| Change          | Who                                      | Effect                               |
| --------------- | ---------------------------------------- | ------------------------------------ |
| `addressed`     | a step other than the one that raised it | an answer; the finding stays open    |
| `disputed`      | a step other than the one that raised it | an answer; the finding stays open    |
| `still-open`    | the step that raised it                  | a remark on what is missing          |
| `verified`      | the step that raised it                  | closed                               |
| `rejected`      | the step that raised it, or a person     | closed: it is not a problem          |
| `risk-accepted` | a person (the owner)                     | closed: the problem stays, knowingly |

- Every change has a text of at most 4 000 characters. One finish says one thing about a finding.
- An entry that does not hold refuses the whole finish and the message names it. An agent's
  `risk-accepted` is `WORKFLOW_OWNER_DECISION_REQUIRED`, and the broker refuses it before the Engine
  (`AGENT_SCOPE_REFUSED`, reason `owner-decision`).
- A change of a finding that was closed before the attempt started is refused. When the owner decided
  it while the attempt was active, the entry is accepted without effect: the owner's decision stands.
- An entry of the wrong shape is refused with its position and the field, for example
  `Finding entry 2 (F3) is not valid: "severity" must be one of blocking, minor.`
- A run has no limit on its findings, and a finish none on the number of its entries. Together the
  entries of one finish take at most 512 KiB of JSON (`FINDINGS_PER_FINISH_MAX_BYTES`): several
  thousand with a remark of one sentence. Larger ones are `WORKFLOW_INPUT_INVALID`, and the message
  says to shorten the texts and keep every entry. The bounds around it leave room for that much: 1 MiB
  for the HTTP body of a finish, 2 MiB for a broker request, 8 MiB for `--findings-file` and 2.5 MiB for
  the attempt journal, whose indented JSON takes up to three times the size.

## State

`foldFindings(run, decisions)` computes every finding from the attempts and the owner's decisions; no
list is stored. The entries of an attempt count when its result is in effect: it ended with a
transition that did not wait for the owner, or that the owner confirmed. A result that waits is shown
as `pending`, in the projection and in the list alike, until the run ends. A suspension held for the
owner shows what its Confirm would change as `heldSuspension.findings`. A rejected result and an
attempt that was returned, taken over, interrupted or abandoned change nothing. The
[answers a person saved](#answers-a-person-saves-while-they-work) in an attempt count from the moment
they are saved and whatever the attempt's outcome.

The history is replayed in order. Once the owner decided a finding outside a finish, a result that takes
effect later changes nothing about it: neither its state nor its answers and remarks. That holds for
the attempt that was in progress and for a result that waited for confirmation when the owner decided.

What a rejected result said about findings stays in its attempt. The step's next attempt gets it as
`previousAttempt.rejectedFindings` of the step context, marked as not in effect, and says again what
still holds. When the owner rejects a held suspension the same attempt continues and nothing was
recorded; the message to the agent says that the entries of that finish are not in effect.

An agent's attempt may end without a result (interrupted, taken over or returned) after its finish was
refused: the owner rejected its suspension, the attempt ended while the finish waited, or the Engine did
not accept it at the finalize. The step's next attempt gets those entries as `unconfirmedFindings` of the
step context, with the attempt, how it ended and why its finish never took effect. They are
observations to check, not findings of the run: no fold reads them. Their only source is the local
journal of the attempt (`agent/context/attempt-commits.ts`); a missing or unreadable one gives nothing
and refuses nothing. All attempts since the step's last ordinary finish count, each entry once. Left out
is what a later suspension recorded and a change of a finding that is closed by now.

Ids are assigned in the order findings are raised. A raise in a rejected result uses up its id, so the
ids of a run may have gaps and are never reused.

An open finding carries its answers and remarks. Every answer has its author (`actor`) and time (`at`):
when it was saved, or when the attempt whose finish holds it ended. A finding without an answer is shown as such; the
author is not forced to answer or to fix it.

## Answers a person saves while they work

`answerFinding` saves a person's answer to an open finding of another step in the attempt they work on:
`workflow findings mark-fixed|dispute|clear-answer`, or `POST .../workflow/findings/answer`. It is stored
in the attempt's `hostData` as `{kind: finding-progress, marks: [{finding, kind, text?, at, actor}]}`,
the field that holds the binding in an agent's attempt. The attempt keeps it however it ends.

- `addressed` takes an optional text, `disputed` needs one. The answer closes nothing, and neither the
  gate of a passing result nor the owner's decisions read it.
- A person has one answer per finding and attempt. The same answer again is `replayed`, another one
  replaces it, and `answer: null` removes it. Another person's answer is not removed
  (`WORKFLOW_EXECUTOR_NOT_ALLOWED`); one's own is added after it. Two owners count as one person when
  they have the same id, or both come from local trust and one is the app without a login
  (`runtime:trusted-local`), because the CLI and the app of one installation have different ids. Two
  named local users are two people.
- When the attempt's finish answers the same finding for the same person, that entry replaces the saved
  answer. One that closes the finding leaves the saved answer in its history.
- A step answers nothing it raised itself (`WORKFLOW_INPUT_INVALID`), and a closed finding takes no answer
  (`WORKFLOW_FINDING_STATE_INVALID`).
- An attempt has to be in progress and a person's. Before the step is started, while a result waits for
  confirmation and after the run ended the answer is `WORKFLOW_POSITION_INVALID`, and the message says
  what to do first. In an agent's attempt it is `WORKFLOW_EXECUTOR_NOT_ALLOWED`; take the step over to
  answer.
- Over HTTP the request names `step` and `attempt`; an attempt that has ended is
  `WORKFLOW_ATTEMPT_MISMATCH`. It also names `expectedAt`, the `at` of the last answer to that finding in
  this attempt as the client shows it, or `null` for none. Another one is `WORKFLOW_STATE_CONFLICT` and nothing is
  written: the answer was saved on another device since. Answers to different findings never conflict.
  The CLI does not check it, because it reads and writes under one lock.
- An answer gets no commit of its own. Like the start of the step it is in the run record, which the
  next owner's commit of the run takes (the finish, a return, the start of an agent), or the document
  queue with automatic document commits. The number of answers does not matter to that commit
  ([ledger](../runtime/document-commit-policy.md)).
- An agent answers with its finish only; the commands are refused in a Turn. It reads the saved answers
  in its brief, may dispute a fix with a reason, and cannot change or remove it.

## The owner's decision outside a finish

`decideFinding` rejects an open finding or accepts its risk, with a reason, while the run has not
ended: `workflow findings accept-risk|reject`, or `POST .../workflow/findings/decision`. It writes one
create-only file next to the history entries
([storage](workflow-storage-and-recovery.md#storage-layout-and-revisions)).

- Repeating the same decision is `replayed`. Any other decision about a closed finding is
  `WORKFLOW_FINDING_STATE_INVALID`.
- The file is committed by itself, as the owner's commit, also while an agent's attempt is open: it
  changes no other file, and every earlier history entry is committed when an agent's attempt starts.
  With automatic document commits the document queue commits it. The commit of the attempt never holds
  it. While another history entry of the run is uncommitted, the decision goes with that entry's
  commit, since the entry may be the one that raised the finding.
- When Git refuses that commit, the decision stays recorded and the post action reports Git's reason.
  The next owner's commit of the Specification takes it, the commit before an agent's start on any Task
  included, so it never blocks a start.
- A decision file SpecFlow did not write is refused like any other file changed past it
  (`WORKFLOW_ENGINE_FILE_EDITED` for an agent's finish) and no commit of the workflow takes it.
- `after` is the last settled history entry when the owner decided; `during: true` says that the attempt
  after it was in progress, or that its result waited for confirmation.
- A finding that is only in a result waiting for confirmation cannot be decided yet.
- While an agent Turn holds the checkout the decision is refused (`WORKFLOW_SPECIFICATION_BUSY`), like
  every other workflow write.
- On an ended run it is `WORKFLOW_POSITION_INVALID`.

## Results that open findings hold back

A finish that passes the judged work is refused with `WORKFLOW_FINDINGS_OPEN` while a blocking finding
the step raised is open, one raised in the same finish included. The message names each finding and
what settles it. The projection shows the result as `unavailable: findings-open` with `openFindings`.

`judgingResults` (`definitions/finish-result.ts`) tells which results pass, for the Engine and the
agent brief alike: the ones that declare `verdict: passes`. Where the step declares no verdict they are
read from the feedback the results need, and nothing is refused when that does not tell
([results that judge work](workflow-definitions-and-gates.md#results-that-judge-work)).

Nothing else is held back: no start, no result that sends the work back or escalates, no return and no
other Task. Closing every finding does not pass the work either. No code finishes, preselects or
recommends a result because no finding is open; the step gives its own verdict on the whole result, and
may raise new findings and send the work back when every earlier one is closed.

## Signals about findings that repeat

`findingSignals` (`findings/signals.ts`) computes three patterns per step that raised findings, and
`repeatedReturns` a fourth one from the results alone. A round
is an attempt of that step whose result is in effect and does not escalate. An interrupted, failed or
rejected attempt is not a round.

| Signal                   | When                                                                                                                                     | Field and default          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `still-open-after-fixes` | A finding is open after this many rounds that each followed an `addressed` answer.                                                       | `addressedRounds: 2`       |
| `same-place`             | Blocking findings were raised at one place (without its line) in this many rounds, and one of them is open. Rejected ones are left out.  | `samePlaceRounds: 3`       |
| `no-progress`            | In this many latest rounds no blocking finding that was open before the round was closed or answered `addressed`, and one is still open. | `roundsWithoutProgress: 1` |
| `returned-repeatedly`    | One step sent the work back this many times, see [below](#work-sent-back-too-often). It needs no finding.                                | `returnsToOwner: 3`        |

A workflow may set the thresholds:

```yaml
findingSignals:
  samePlaceRounds: 4
```

New problems in other places give no signal. A round that raises new findings is not a round without
progress because of them: nobody could answer them yet. An owner decision made during a round counts for
that round, not for the next one. An `addressed` answer or an owner decision about a blocking finding
after the latest round ends `no-progress`.

A dispute alone is not progress, so a step and an author who only disagree reach the owner. What is said
about minor findings is not progress either. When a person finished an attempt of another step between two rounds, or after the
latest one, and neither its result nor an answer saved in it says anything about findings, what they corrected is unknown: the count of rounds
without progress ends there. It does not end there when a blocking finding of the step was disputed in
the same interval.

### Work sent back too often

`returned-repeatedly` counts the results in effect with the verdict `returns`
([results that judge work](workflow-definitions-and-gates.md#results-that-judge-work)) of each step by
itself, since the last of these: a result of the same step that passed the work, a return by the owner,
an owner decision about a finding. A pass of one step does not end the count of another. In a workflow
with two reviews, where the first passes the work in every round and the second returns it, the count of
the second goes on. The counts are not added up: two returns by each of two steps are below a limit of
three. An escalation and a rejected result do not count.

The signal appears when one step reached the limit and names that step; of several, the one that returned
last. It is there only while the run waits for its next
start right after a return. The owner can therefore start one more round by hand; the signal is over
with the result of that start and comes back when the work is sent back again.

`returnsToOwner` (1 to 100) sets the number. The default is applied when the signal is computed and is
not written anywhere, so a definition without the field keeps its revision, and a run that carries such a
definition reads as 3. A changed value applies to runs started afterwards. A SpecFlow version from before
the field rejects a workflow that declares it.

The signal names the open findings a fix was reported for before the last return. It does not raise the
effort of the next start.

The projection carries the signals in `findings.signals`, for a run that has findings. The attention item reads them for every run (`runFindingSignals`). The run gets one attention item for all of
them, `findings-repeat`
([attention](workflow-continuation-and-attention.md#continuation-and-attention)). They inform the
owner and hold nothing back. The next start of the step that corrects the work proposes a new
Session with more effort ([ADR 0030](../decisions/0030-session-policy-and-session-groups.md)
decision 9); the owner may choose otherwise.

A fix that was reported and then disputed, for example by an agent, still counts as a reported fix.

## Where findings are shown

- **Projection:** `findings` of a subject whose run has any: `open` (blocking first), the `closed`
  counts, `pending` and `signals`.
- **List:** `GET .../workflow/findings` (`listFindings`) returns every finding, the closed ones
  included, and `pending`.
- **CLI:** `workflow findings list` prints every finding with its answers and how it was closed;
  `workflow actions` prints a summary. An agent's `workflow findings list` is a local read, not a broker
  request, so the 1 MiB bound of a broker answer does not apply to it.
- **Agent brief:** the section `findings` of an attempt
  ([agent step execution](../runtime/agent-step-execution.md)).
- **UI:** Now has one row once the run has a finding, open or closed; it opens the Review findings screen, which lists
  every finding of the run and takes the owner's decisions. The Finish dialog asks for the outcome of
  each finding that holds the chosen result back, and the attention item opens the same screen. See
  [workflow-execution](../../product/specflow/ui/workflow-execution.md#review-findings).
