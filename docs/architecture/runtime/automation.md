---
id: architecture.runtime.automation
type: architecture
title: Automation of a Specification
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - changing when or for whom automation starts an agent
  - adding a cause automation stops for, or a notification about it
summary: >-
  When automation looks, what it decides, how a start is made at most once, and what is stored and shown.
related:
  - adr.0042-automation-of-a-specification
  - architecture.workflow.workflow-continuation-and-attention
  - architecture.runtime.agent-step-execution
  - architecture.runtime.events
---

# Automation of a Specification

Automation starts the recommended agent for the next steps of the chosen Tasks, one at a time, and an agent
for a decision of the owner that no step carries out. The
decisions behind it are in [ADR 0042](../decisions/0042-automation-of-a-specification.md).

| Part                              | Where                                              |
| --------------------------------- | -------------------------------------------------- |
| What is next and what holds it    | Engine, `workflow/automation` (`decideAutomation`) |
| The loop, its file and its routes | Runtime, `features/automation`                     |
| What follows an event             | Runtime, `features/automation/handlers`            |
| States, standings and causes      | `@nevo/specflow-contracts/automation`              |
| Check of a start and the start    | [Agent step execution](agent-step-execution.md)    |
| Agents that carry out decisions   | Runtime, `features/decision-sessions`              |

## A look

A look reads the Specification once, decides, and makes at most one start. There is one look at a time per
Specification; what happens during it causes one more. Automation looks:

- when Sessions say that a Turn started, asks the owner or ended ([events](events.md)), also when a Turn whose
  outcome was unknown is settled later
  ([native-stop evidence](../ai/session-storage-and-lifecycle.md#positive-evidence-and-operator-recovery));
- after a successful request over HTTP that may change something;
- once at startup, after the recovery of Sessions and the first check of the providers, also when that
  check failed (each start asks its provider itself);
- about once a minute while something holds it or its last look failed, because a change by the CLI, by Git
  in a terminal or of a provider's sign-in announces nothing. Not while an agent works, and not while it is
  paused or off. For uncommitted changes that look runs one `git status` and checks the start again only
  when the commit or the listed paths changed.

The end of a Turn decides what comes next (`handlers/turn-ended.ts`): the look reads the state again and
starts the next step or says why nothing starts. The Specification of that Turn is looked at first, so its next
step gets the place its agent left. Every other Specification with automation is looked at after it, because it
may wait for that place.

The hook after a change over HTTP is the next to become an event. The timer stays: it finds changes made
outside this process.

A failed look is logged. After three in a row the standing is `stopped` with `look-failed`, until a look
succeeds. Only the Runtime that has the Session store of the project looks. It stops before its Sessions
close.

During an unfinished Git operation in the checkout ([ADR 0047](../decisions/0047-one-rule-for-an-unfinished-git-operation.md))
the working tree can hold older records of the Specification, records with conflict markers or none, for
example in a rebase that stopped before the commit that created the Tasks. A look judges nothing then. The
standing says `waiting` with `git-operation-in-progress`, and nothing else in the file changes: automation does
not switch itself off or pause, a missing Specification does not count, and no failed look is counted. The
checkout comes from the workspace registry, never from the records. The operation is looked for before and after
the reading, so one that begins or ends meanwhile counts as well. The timer looks again, and the first look
after the operation decides as usual.

## The decision

`decideAutomation` is a pure function of one reading of the workflow, the choice, the starts made so far
and the state of each open agent Turn. In this order:

1. **Finished** when every chosen Task is closed, whatever else is open in the Specification.
2. **Everything holds** while an agent works, the commit of an attempt waits or failed, a held suspension
   waits, an open agent attempt asks, ended or cannot be read, a decision request concerns more than one
   Task, notes do not read back, or a result of the Specification awaits confirmation. A decision that waits
   for an agent of its own comes before the rest (`carryOut`), also while another request waits for the owner.
3. **One Task and its dependants hold** for the causes of that Task. It is listed in `needsYou`.
   A Task whose result the owner answered while another agent worked
   ([saved answers](agent-step-execution.md#saved-answers)) holds too, without being in `needsYou`; when nothing
   else can start, the standing is `waiting` with `answer-saved`. An answer to a result of the Specification
   holds everything with the same cause. A start that a saved answer refuses waits with it as well.
4. **The next automatic step** of a started Task is the next start, then the first start of a chosen Task
   whose dependencies are completed and whose gates hold, in the order of the Tasks page.
5. **Nothing to start:** `waiting` while Tasks are left to the owner, `cannot-go-on` when the rest needs
   Tasks that were not chosen (`missing`), otherwise `waiting` for a document another Task writes.

A decision request belongs to the subject of the attempt that wrote its newest `escalate` event. It
concerns one Task when that is a Task and the request recommends no return of the Specification.

A request the owner decided in place (`route: in-place`) and a step carries out holds nothing any more, although its note stays open
until an agent carries the decision out: the step that does it may be one of the Specification that waits
for the Tasks. The Specification still cannot complete before that. A request decided with a return holds
until it is settled, and one that an agent gave back waits for the owner and holds again.

When no step carries it out, `state.decision.carrier` says who does
([ADR 0034](../decisions/0034-decision-requests-are-escalated-agent-notes.md)). `automation` is the next start,
`session` holds everything while its agent works or asks, and `owner` with `not-carried-out` or `no-agent`
holds what the request held before the decision (`decision-not-carried-out`).
The note needs the owner for `owner` (except while the step the run is at waits for confirmation or for a person,
which asks by itself) and while the agent of `session` asks (`state.attention`), and `counts.attention` counts it then.

`findings-repeat` holds a Task right after the return that raised a
[signal](../workflow/workflow-findings.md#signals-about-findings-that-repeat). When the owner starts one
more round themselves, its review follows. `started-repeatedly` holds a Task whose step automation started
as often as the workflow allows returns, counted since the last judged return or the last action of
somebody else.

## A start

The start check of agent step execution gives the recommended agent and Session. What it says becomes the
standing: `waiting` when it passes by itself (another agent in the checkout, an unfinished Git operation
there, no free place, a provider still being checked), `stopped` when something has to be repaired (uncommitted changes, a provider that refuses,
an agent whose outcome nobody knows) or every recommended agent has used its limit (`provider-limit`; it goes
on after the reset), or the Task is left to the owner when no agent or Session can be
chosen without them. It is also `provider-limit`, and no choice for the owner, when only the author of the
work to judge could run and another agent of the role has merely used its limit (`suitableAfterLimit` of the
recommendation, which no client reads). Who switched automation on without the right to see limits has none to
go by: that Task is left to the owner.

A Task whose own agent cannot start (`provider-limit`, `agent-unavailable`) is passed over in that look, with
the Tasks that depend on it, whether its check or its start said so. The next possible start is tried
instead. Only when there is none does the standing say `stopped` with the cause of the first Task passed
over; that Task stays in `queued`, since automation starts it itself later.

An unfinished Git operation (`git-operation-in-progress`) is waited for, however long it takes. It is no try,
it is not listed in `needsYou` and it sends no notification. Every look asks for it before it reads anything
([above](#a-look)), and the look after it ended makes the start. An operation that starts
between the check and the admission of a start ends that start with `start-refused`.

The commit of a finished step also waits for the operation, and automation waits for that commit: the standing
is `attempt-commit-pending` until it is made. A commit that is no longer safe to make becomes `stopped` with
`attempt-commit-failed`, like any failed one.

A sign-in or a repaired provider announces nothing, and nobody may have a page open. A look that meets a Task
waiting for a provider (`provider-limit`, `agent-unavailable`, `provider-checking`, or no agent to choose)
therefore has the providers read again in the background, also while another Task goes on. That happens at
most every five minutes for all Specifications together, and the next look uses the answer. The providers'
own rules still decide how much of a reading runs: a ready answer is kept for 30 seconds (Claude: 15 minutes,
with its installation and sign-in read every 30 seconds), and one that is not ready is checked each time. The
reset of a limit needs no reading: the first look after it starts the Task.

Automation makes one start at a time in the whole Runtime (`start-queue.ts`), because Specifications can share
a checkout and all share the limit of agents. A start has its turn from its check until its Turn holds the
checkout or ended without it, which is later than the answer of the start. The next one is checked only then,
so it says `checkout-busy` or `agent-limit` and goes on by itself later, instead of leaving an attempt whose
Turn is refused. A start that takes longer than a minute lets the next one go. A pause or another choice
does not wait for a turn. A start made by hand takes none: the Engine still admits one Turn in a checkout, so
of two made at the same moment the later one can end as `agent-failed` with its attempt recorded.

A start is made at most once:

1. The decision is made again from a new reading. When it names another start, the look begins again. An
   attempt opened meanwhile holds everything in it, whatever its agent does.
2. The entry `pending` is written: request id, subject, step, the newest history entry of the run (`after`)
   and the accepted agent and Session. It is not written when the owner paused or changed the choice
   meanwhile. Then the right of the person is asked once more; without it the entry is taken back.
3. The ordinary start is called with `expected: { step, after }` and `asRecommended`. The Engine refuses it
   when the history of the run went on. The start takes seconds, so the state, the choice and the right are
   asked again inside it, right before the attempt is recorded (`stillWanted`). When one of them changed, no
   attempt is written, the entry is removed, and it does not count as a failed start. From the record of the
   attempt on the start goes on: a pause lets an agent finish its step.
4. The next look settles the entry from the run. The start happened when the first attempt of that step
   newer than `after` is its own: the journal of the attempt names the Turn of this request (`startedBy`).
   Only then it counts as a start automation made. An attempt a person started at the same moment, by hand
   or for an agent, is theirs, and so is one without a journal here: it is not counted and gets no request
   of automation, and `after` keeps the start from being made a second time. Without an attempt nothing was
   started, and the decision is made again.
5. A recorded attempt whose Turn was never sent is completed by the same request, which finds the bound
   Turn. The attempt is read again once the start has its turn: the owner may have continued it while the
   start waited behind others, and then nothing is sent. While the checkout is busy or no place is free the entry stays. After any other error the entry is
   removed, the error goes to the log, and the next look says what the attempt is in: `running` when the
   Turn was sent before the error, otherwise `stopped` with the cause `start-refused`, because no agent ran.

The agents of the open attempts are read after the run. An answer about another attempt means that the run
went on in between, so the look begins again instead of deciding from it.

An open attempt without a Turn may also be a start somebody makes by hand at that moment. While this Runtime
makes it, it counts as working, and the timer goes on because it may still fail. Any other becomes a stop
only when a later look by the timer still sees it.

## An agent for a decision

`features/decision-sessions` starts a Session of the Specification whose agent carries out a decision. There is
one way to start it, for automation and for the owner (`POST /api/specs/:specId/notes/:noteId/carry-out`), and it
names the note and the `decide` event the caller saw.

- **The agent** is the one that wrote the request, or the one the owner chose. Its mode is the one a new Session
  of a step gets (`workModeFor`), never the mode of the Session that asked.
- **Its Turn** may write what an [ad-hoc Turn](agent-step-execution.md#scope) may: documents of the
  Specification, draft Tasks and notes. It gets the command list of a step Turn
  ([provider permissions](agent-step-execution.md#provider-permissions-d20)). While another agent has the
  checkout the start is refused; it never falls back to read-only (`mustWrite`).
- **Checks** are those of a step start that need no step: Sessions, the provider and its limit, the checkout,
  the limit of agents. The caller needs `spec.manage`, `spec.start-session`, `session.create` and
  `session.execute-write`.
- **One try.** The start is written to `runtime/decision-sessions/<specId>.json` in the local state before it is
  made. Automation starts nothing for a decision an agent may have worked on: an unknown outcome, a Turn the
  owner stopped and a Session deleted since all count.
- **A start no agent ran for is no try.** The Session store proves it: the Session has no such Turn, or the Turn
  ended `neverDispatched`. Automation starts again in the same Session, at least a minute later. Until then the
  standing says why it waits (`checkout-busy`, `agent-limit`, `agent-unavailable`). After three such starts the
  carrier is the owner with `no-agent`. A start of the owner that never ran leaves the carrier as it was.
- **Waiting commits** of the checkout are made before a Session is opened, for up to 15 seconds. When one failed,
  nothing is started and automation stops with `uncommitted-changes` until it is repaired.
- **A busy project.** The admission of any Turn asks for a held control lock, and for a checkout with waiting
  commits, again for up to 15 seconds in all, before the provider starts. After that the Turn ends as never
  started (`project-busy`): for a decision that is no try (above), but a step's attempt stays open and automation
  stops with `agent-failed` until the owner continues it.
- **The decision in force** is checked again in the section that admits the Turn (`assertDecisionInForce`). A
  decision that was replaced, given back or settled since the start was asked for ends that Turn as never
  started.
- **What it leaves.** Documents, drafts and notes are SpecFlow's own writes. They are committed when its Turn
  ends, also without automatic commits ([commit policy](document-commit-policy.md#commits-of-workflow-state)),
  so the next start finds nothing of them. A refused commit (files shared with somebody else or edited since)
  and code it changed against its instructions stop the next start with `uncommitted-changes`, and the check
  names the files.

## State

One file per Specification, `runtime/automation/<specId>.json` in the local state of the Project Home. It
holds the state (`on`, `paused`, `off`), who switched it on last, the choice, the starts made, the pending
entry, the last known return of the Specification and what the last look found.

Only a missing file means that automation was never switched on. A file that does not say what the owner chose
reads `unreadable`, with the reason, and nothing starts from it:

- **`damaged`**: no JSON, or no record of this version and Specification. A look leaves it as it is, and no
  timer runs for it. `on` and `off` replace it, based on revision 0. Its content is first copied to
  `<specId>.json.damaged` for diagnosis, over the copy of an earlier damage. Nothing reads the copy, and one
  that cannot be made is logged and does not stop the change. The new revision is the current time in
  milliseconds: a page may still show a number of the lost record, which must never name the new one.
- **`read-failed`**: the file could not be opened, for example because another program has it locked (Windows
  tries that for about three seconds first) or the right to read it is missing. It may hold a good record, so every
  change fails and writes nothing. Each look fails too and the timer looks again, so automation goes on by
  itself once the file can be read.

Both are logged. The route, `state.decision.carrier` (`owner` with `automation-unreadable`) and the brief of the
CLI all give this answer.

- `revision` rises with every change of the state or the choice. A change names the revision it is based on.
- `standing.number` rises when the kind, the cause, its source or the Tasks left to the owner change. It is
  what a later notification compares.
- A change to `on` leaves the standing out until the first look after it, so `on` without a standing means
  that automation has not looked yet. `lastNumber` keeps the count meanwhile. When that first look fails,
  the standing says `look-failed` at once; later only after three failed looks in a row.
- `queued`, `missing` and `progress` are written also before the check of a next start, so a reader sees the
  end of a step while that check runs. The answer of the routes has `starts`, the number of the starts made.
  Two steps can differ in nothing else: a client reads the workflow again when any of these changed.
- `starting` is there while this Runtime makes a start, from the entry `pending` until the agent works or
  the start failed or was taken back. It is not stored. A pause does not end it, because an agent may still
  begin to work, and it needs no Continue to end. An entry a stopped Runtime left behind is no start being
  made: while automation is paused it is neither sent again nor shown, and Continue settles it. A start is
  made only from a clean checkout, so `starting` also tells a client that the work of the step before is
  committed, seconds before the agent has its Session.
- `progress` is counted again whenever the choice changes. A pause or `off` with the same choice does not
  read the workflow.
- A change that reads the workflow (`on`, or another choice) is refused while a Git operation in the checkout is
  unfinished. It would store the return and the progress of older records, and a later look would then pause
  automation for a return that is not new. A pause and `off` with the same choice are always accepted.
- A return of the Specification newer than the known one pauses automation (`specification-returned`).
- Automation switches itself off when no chosen Task is open, when the run of the Specification ended and
  when the Specification no longer exists, but never during a Git operation. A folder that is only missing in the current checkout, such as
  after a switch to another branch, counts as that too; the owner switches automation on again.

## Routes

| Route                                       | Needs         |                                                     |
| ------------------------------------------- | ------------- | --------------------------------------------------- |
| `GET /api/specs/:specId/automation`         | `spec.view`   | State, standing and progress                        |
| `GET /api/specs/:specId/automation/options` | `spec.view`   | The Tasks that can be chosen, and why others cannot |
| `PUT /api/specs/:specId/automation`         | `spec.manage` | Switches on or off, pauses, changes the choice      |

The caller of `on` becomes the person agents are started for. Their `spec.manage` is checked at each look
that could start something and again just before the start (`not-allowed`). The work of somebody whose right
was taken away is not started, and `on` by another person continues it.

`capabilities.manage` in the answer of `GET` and `PUT` says whether the caller has `spec.manage` for this
Specification, judged in the same scope as the guard of `PUT`, which checks it again. A client needs no
project id to know whether to offer the switches.

A reader who may not see usage limits gets `agent-unavailable` instead of `provider-limit`. The time of the
reset is never part of the state.

`PUT` answers 409 for an old revision and, with `WORKFLOW_GIT_OPERATION_IN_PROGRESS`, for a change that would read
the workflow during a Git operation, 422 for a Task that cannot be chosen, 404 for an unknown
Specification and 503 in a Runtime without the Session store. Both `GET` routes answer 404 for an unknown
Specification. The state looks for the Specification only when it has no readable record, so a Specification that was
removed while automation was on still has its last state, which the next look switches off.

## Limits

Besides the [limitations of the decision](../decisions/0042-automation-of-a-specification.md#known-limitations):
when the owner wrote to a working agent and it ends without a result, automation shows `stopped` for the
moment before the Turn that answers the message starts, and the number of the standing rises.
