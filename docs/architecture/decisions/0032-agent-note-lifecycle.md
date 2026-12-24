---
id: adr.0032-agent-note-lifecycle
type: adr
title: Agent notes have a lifecycle of append-only events
status: current
date: 2026-12-10
scope: specflow
areas: [workflow, runtime, cli]
tags: [agent-notes, broker, scope, execution-state, owner-commit, ledger, lifecycle]
summary: >
  An agent note (ADR 0031) is resolved, rejected, reopened or retargeted by an append-only event file
  `.execution/notes/<noteId>.<eventId>.yaml`, never by editing the note. A pure fold of the events
  gives the stored status and the effective status: a note resolved with a Task reads open again
  when that Task is removed or cancelled, and a fork of the history (merged checkouts) is shown,
  never decided by timestamp. Agents change notes through the broker (`notes.resolve`,
  `notes.reject`, `notes.reopen`, `notes.retarget`) within their scope; the owner through HTTP and
  the CLI. Event files are committed exactly like note files, so an `implemented` resolution is
  trustworthy only when it was committed by its attempt's commit together with the fix. An agent
  attempt's brief carries the notes in its scope and the owner's handling instructions (S3); an
  ad-hoc Session gets them from `notes --help`. Amended 2026-12-23: the owner gives notes to Tasks or
  postpones them (`plan`, `postpone`), only a recorded statement closes a note, and every open note
  nobody accounted for holds the Specification's completion unless its workflow allows it.
related:
  - adr.0031-agent-notes
  - adr.0026-agent-step-execution
  - adr.0029-owner-commit-of-checkout-files
  - architecture.runtime.agent-step-execution
  - architecture.workflow.workflow-agent-attempts
  - architecture.workflow.workflow-storage-and-recovery
  - architecture.runtime.document-commit-policy
---

# 0032 — Agent notes have a lifecycle of append-only events

## Status

Current, amended by [ADR 0034](0034-decision-requests-are-escalated-agent-notes.md) (`escalate` and
`decide` events, a resolution naming the decision it carries out). Owner decisions of the agent notes management initiative (#350), slice S1, 2026-12-10
(D1–D7, P1–P5). It **amends** [ADR 0031](0031-agent-notes.md): a note is no longer only "create
only, no status"; the note file itself stays immutable and readable unchanged, and its lifecycle is
recorded beside it. It also amends ADR 0026's attempt scope and D11b ad-hoc scope (four more
operations each). How the owner handles notes in the UI (S2) is not part of this decision; how
notes reach agents (S3, same day) is recorded under "Delivery to agents" below. The amendment of
2026-12-14 (issue 374, S1) adds the effective target fallback, the `notes` gate, the Task origin
context and the planner's moves in the work under review; it is recorded under "Amendment: notes
accountability" below. The amendment of 2026-12-23 (owner decisions on the agent execution package,
Rounds 9 and 15) adds planning and postponing, the accounting at the end of a Task and the completion
guard; it is recorded under "Amendment: planned and postponed notes, accounting" below and replaces
what Decision 2 says about a `task-*` resolution, and the "no attention item" of the delivery section.

## Context

ADR 0031 made agent notes durable, but a note could only pile up: nobody could say it was fixed,
covered by a Task, not worth doing, or about another Task. The next agent and the owner could not
tell open observations from handled ones.

## Decision

1. **Events, not edits.** A change of a note is one create-only YAML file
   `<spec>/.execution/notes/<noteId>.<eventId>.yaml` (`AgentNoteEvent`, schema version 1, in
   `@nevo/specflow-contracts/documents` `agent-note-files.ts`): `id`, `noteId`, `previous` (the head
   the change saw, `null` for the first), optional `supersedes` (the other heads it joins, see 4),
   `at`, `author` (`owner {actorId, trust}`, `attempt {step, attempt, attemptId, sessionId, taskId?}`
   or `session {sessionId}`), the agent's `actor` and `change`, one of:
   - `resolve {resolution, reason, taskId?, refs?}`, `resolution` one of `implemented` (fixed in
     code), `task-created` (a Task was created to address it), `task-updated` (the Task's scope was
     actually updated to cover it), `already-addressed`; `task-*` name the Task, the others none.
     A `task-*` resolution also stores the Task's title then (`taskTitle`, filled by the Engine,
     never by the request): a snapshot of the history, so a Task removed since is still named.
     Optional when read: events stored before it read unchanged;
   - `reject {reason, refs?}`; `reopen {reason}`;
   - `retarget {targetTaskId, reason?}` (`null`: the whole Specification).

   A reason is required for resolve, reject and reopen and optional for retarget (D7). The note
   file is never rewritten, so every stored note reads unchanged, with no migration: a note without
   events is open about its own target. A note takes any number of
   events. (Amended 2026-12-23: the first version refused a change past 50 events.)

2. **Stored and effective status (P2).** A pure fold (`workflow/state/note-fold.ts`) gives a note's
   state: the target (the latest retarget, else the note's), the **stored** status (`resolve` →
   `done`, `reject` → `rejected`, `reopen` → `open`; a retarget keeps it) and the **effective**
   status. A note whose stored resolution is `task-created`/`task-updated` reads `open` while its
   Task is no longer registered or is cancelled, with the reason (`reopened {reason: task-removed |
task-cancelled, taskId, taskTitle?}`, the title the Task has now while it is registered, else the
   one the resolution stored): a derived reopen, computed at read time, never written. The state keeps
   the event that decided the status, so the owner sees the note as handled once and open again,
   never as if it was never handled. Filters, counts, validation and brief selection use the
   effective status. The Specification snapshot is read for this only when a note has a Task
   resolution.
3. **Retarget does not close (P1).** Moving a note to a Task (`notes edit --target-task`) keeps its
   status: an open note stays open and is that Task's to handle. Only a resolution says how it was
   handled.
4. **Forks are shown (P5).** Checkouts merged in parallel can hold two events with the same
   `previous`. The heads (events no other event names) are kept: with more than one head the state
   carries `diverged.heads` (each head's status and target). Heads agree only when their status,
   resolution and its Task are all equal (two `task-created` resolutions with different Tasks
   conflict): then that outcome holds, decided by one of their events (the lowest id), so a derived
   reopen still works; otherwise the note reads `open`, decided by no event. No timestamp decides.
   The next change names one head as `previous` and the others in `supersedes`, which joins them by
   the same rule: a retarget keeps the joined outcome and its deciding event, so it never restores
   `done`/`rejected` from a conflict (the note stays plain `open`, the earlier outcomes in the
   history) and never loses what a derived reopen needs. A cycle is corrupt state.
5. **Transitions on the effective status.** Resolve and reject only an open note, so a derived
   reopen is resolved again directly, without an artificial reopen (P2); reopen only a resolved or
   rejected note; retarget any note to another registered Task that is not cancelled (a note can still be moved
   away from a cancelled Task) or to the whole
   Specification. Otherwise `WORKFLOW_NOTE_STATE_INVALID`. A `task-*` resolution names a registered
   Task that is not cancelled; a Task draft counts, including one the same attempt drafted. A
   Specification whose workflow ended refuses every change (`WORKFLOW_SPECIFICATION_ENDED`).
6. **Who changes what (D1–D3).** Agents through the broker, in the same scopes as `notes.add`:
   `notes.resolve`, `notes.reject`, `notes.reopen` and `notes.retarget` are in every attempt scope and
   in the ad-hoc scope of a Specification's Session. An attempt of a Task subject changes only notes
   whose effective target is its Task (it may retarget them away); others are
   `WORKFLOW_NOTE_OUT_OF_SCOPE`. A Specification-subject attempt and an ad-hoc Turn change any note
   of their Specification. The author comes from the broker's binding (as for `notes.add`), never
   from the request; an attempt's Turn changes notes only while its attempt is active. The owner
   changes any note: `POST /api/specs/:specId/notes/:noteId/{resolve,reject,reopen,retarget}`
   (`spec.manage`, a `requestId`) and the CLI outside an agent Turn. A change grants nothing else:
   no Task status, approval or document write comes with it.
7. **Idempotent by event id.** The event id is the broker operation id of an agent's request, a
   uuid derived from the note id and `requestId` for the owner's HTTP request, and a new uuid per
   CLI command outside a Turn. The same request again returns `replayed` (first finishing a pending
   store journal, as `notes.add` does); an id used by another change or note is
   `WORKFLOW_NOTE_EXISTS`. The workflow store journal is version 4 (target `note-event`); a pending
   version 3 journal still reads, and one naming a note event is corrupt.
8. **Reads.** `GET /api/specs/:specId/notes` returns entries `{note, state, events}` (oldest first,
   every matching note; amended 2026-12-23: the list was cut at 500), filtered by effective `status` (default all), `targetTaskId` or
   `scope=specification` (effective target), with `counts` of every note by effective status;
   `GET .../notes/:noteId` returns one entry. CLI: `notes list [--status] [--target-task |
--specification]`, `notes read` (status with its reason, history, a fork), `notes resolve --as …
(--reason | --reason-file) [--task] [--ref]`, `notes reject`, `notes reopen`, `notes edit
--target-task | --specification`.
9. **Commits.** An event file is a note file for every commit rule of ADR 0031 (the paths match
   `.execution/notes/`): an attempt's event goes with its attempt commit, an ad-hoc Turn's event by
   the commit policy like its `notes add`, the owner's event by the commit policy and, with automatic
   commits off, the owner's commit right after the change (`afterOwnerChange`). An event never
   blocks a start; an event of a Turn whose attempt ended without its commit is an orphan note
   operation the owner's next commit of execution state takes (its operation wrote that event
   only). A change never writes the note file or another author's event, so it never takes over
   another attempt's uncommitted work.

### When an `implemented` resolution is trustworthy (P3)

No new infrastructure (no Git analysis) checks that a fix exists; the guarantees come from the
existing commit paths:

- **Finished attempt.** The attempt commit takes the attempt's ledger entries, so the fix the agent
  declared and the resolve event land in **one commit**. While that commit waits or failed, the
  event is held with it (an owner commit never takes it) and Retry commit takes both. This is the
  trustworthy case.
- **Reject of a result, Retry (rework).** The attempt commit already ran; nothing is undone. The
  resolution stays committed with the code it was made with. If the owner finds the fix
  insufficient, the note is reopened (owner or a later agent, with the reason), never silently.
- **Error or Stop, then Continue.** Stop only cancels the Turn: the attempt stays active, and when
  the owner continues it, its events go with its attempt commit (the trustworthy case above).
- **Take over or Return** (also after a Stop). The attempt ends without its commit. Its events are orphan note
  operations: the owner's next commit of execution state takes them, **without** the agent's code,
  which stays uncommitted in the checkout (the owner decides about it by hand; SpecFlow has no
  discard). Such an `implemented` resolution is **not trustworthy**: it may be committed without
  its fix. The history names its author (step, attempt), so the owner (and a later review) can tell
  it from a finished attempt's and reopen it.
- **Ad-hoc Turn and owner.** The event is committed alone, by the commit policy (the queue with
  automatic commits on, the owner's commit right after an owner change with them off). SpecFlow
  never commits a Session's code, so such an `implemented` resolution says the author considers it
  done, not that a fix was committed with it: the same caveat as after a take-over. The history's
  author (`session` / `owner`) tells it apart from an attempt's.
- **Manual discard.** A `git restore`/`git clean` or a manual worktree removal can lose an
  uncommitted event, as ADR 0031 accepts for notes; the note then reads as before the change.

## Delivery to agents (S3)

Owner decisions D5 and P4 of #350 (2026-12-10). Notes reach an agent as data the Engine compiles,
never through archetype prompts, and notes stay non-blocking: no gate, no attention item (until the
2026-12-14 amendment below: a workflow may now declare a `notes` gate; still no attention item).

1. **Step context.** `StepContext.notes` (the contract in `workflow/operations/step-notes.ts`,
   selected by `selectStepNotes` in `workflow/notes/step-notes.ts`) is compiled with the step context
   (`stepContextInSection`), so a Turn's brief, `workflow brief` and `workflow context` agree. The
   start of an attempt and a Continue read the same selection once the attempt is active
   (`stepNotesInSection`; amended 2026-12-23: until then only a retry and `workflow brief` had
   them). Notes are no part of the Task context digest, so a note change refuses no retry.
   Selection is structural and only what is relevant (owner review of S3, design §4): the _open_
   group holds the notes about the subject, a Task step those whose effective target is its Task, a
   Specification step those about the whole Specification (no target). What the scope may change is
   not the criterion: the agent still reads and changes any note of the Specification through the
   CLI, and its permissions and the `notes-handling` forms do not depend on this. Open notes include
   a derived reopen and an unresolved conflict, each with why it is open again. The _resolved in the
   work under review_ group holds a `done` or `rejected` note, **whatever its target**, whose
   deciding event an agent attempt of **this run before the current attempt** recorded: that
   decision is part of the work under review (a breakdown review checks the planner's
   `task-created` resolutions, also of a note about a Task), so the run window, not the target, makes
   it relevant. The window is the run's whole history before the attempt, so a review run again after
   requested changes still sees what the first implementation attempt resolved (P4); the owner's and
   ad-hoc Turns' changes are not work under review. A deciding attempt that ended without its commit
   (taken over, returned, abandoned) stays in the window, marked: its resolution may have been
   committed without its fix (P3 above), and the brief warns to verify it before relying on it. Open
   notes are kept oldest first, resolved ones newest decided first (by the deciding attempt's place
   in the run), so a cut drops the earliest rounds, never the latest. Each group keeps 20 entries and
   counts the rest; the ids of the resolved notes past the cap are kept.
2. **Brief sections.** `notes` (after `tasks`): each entry with its id, kind, title, target, source,
   recording date, why it is open again, refs and its observation cut at 1000 characters (resolved
   ones with the resolution, its Task, its refs, the attempt and the reason, then the note's refs and
   its original observation cut at 500 characters, so a reviewer compares the problem with the
   resolution), in a fence; every cut names its sha256 and the exact `notes read`; 8000 + 4000
   characters; open notes left out are counted with the exact
   `notes list --status open (--target-task <id> | --specification)` read,
   resolved ones left out are named by id (up to 10, then counted) with the `notes read` form. `notes-handling`: the owner's
   instructions verbatim (`AGENT_NOTES_HANDLING_INSTRUCTIONS`) and the forms of `notes list|read`
   and of the changes the scope admits; only when the scope may resolve and reject notes and the
   `notes` section is present. `finishing` gets one line counting the open notes of the open group. Both are
   ordinary incremental sections: resent with the updated mark when a note changes, withdrawn by
   name when none is left. The bound context digest is unchanged, so a note change never refuses a
   Turn retry.
3. **Ad-hoc Sessions** get no brief (a Session's ad-hoc Turn carries the owner's text only). Their
   guidance is the CLI itself: `nevo-specflow notes --help` prints the same owner instructions and
   every note command form, the `notes` group's description and `specs documents add` say an
   observation is a note, not a document, and `notes list <spec> --status open` lists the open ones.
   No new delivery mechanism is added for them.

## Amendment: notes accountability (2026-12-14)

Owner decisions D1–D5 of issue 374, slice S1. A note must not be left unhandled because nobody
reaches it, and a workflow may require the notes to be settled before a step finishes.

1. **Effective target fallback.** An _open_ note whose target Task was removed, was cancelled, or has
   a finished run (run position `terminal`) is about the whole Specification for every reader: the
   step context, the brief, the list filters and counts, the `notes` gate and the change-scope rules.
   The stored target is unchanged (the fold derives it, nothing is written): the state's `target` is
   the effective one (`{}`), and `fallback` (`reason`: `task-removed`, `task-cancelled`,
   `task-finished`; `taskId`; `taskTitle` when known) names the Task it was recorded about. Removed
   wins over cancelled over finished. Only an open note falls back: a closed one keeps its target, and
   falls back as soon as it is open again (a derived reopen or a reopen event); an unresolved conflict
   is open, so it falls back too. A Task that is only planned or on hold does not cause a fallback. A
   move compares with the recorded target, so `notes edit --specification` on a fallen-back note is a
   real change (it records the Specification as its target); moving it back to its recorded Task is
   refused with the reason. A Task subject's agent may not change a note that fell back from its
   Task: the refusal says the note is about the whole Specification now and why. HTTP, the CLI (`about` text) and the UI
   (a banner on the note and the row's "Specification (recorded about …)") show the reason.
2. **`notes` gate.** A gate type beside `document`: `scope: specification` (default) or `all`, as an
   entry or exit gate, with `when` for exit gates. It is judged on the full note state (every note,
   folded), and on a `produces: tasks` finish on the state the planned change leaves, refused
   atomically (`docs/architecture/workflow/workflow-definitions-and-gates.md`, "Notes gates"). The
   refusal lists the open notes and names the fixes (resolve, reject, and move to a Task for
   `specification`). `specification-standard` declares one on `breakdown` (`specification`) and one on
   `acceptance` (`all`). One predicate (`countsForNotesGates`) decides whether an open note counts, so
   a later kind of note the gate must not wait for can be excluded there.
3. **The gate guarantees settlement, not its quality.** A Specification attempt that reviews an earlier
   attempt of its run (the breakdown review) sees how that attempt settled each note: the _work under
   review_ group also holds a note whose latest change is a move (`retarget`) by such an attempt, with
   its new target and reason (a move keeps the status, so before this it was missing), beside the
   reject reasons and the resolutions with their Task. A note already in the open group is not
   repeated. No new review process is added.
   A Task's own Notes (UI) also list the open notes that fell back from it, their row saying so.
4. **Task origin context.** A Task attempt's step context carries the notes whose deciding event
   resolved them `task-created` or `task-updated` naming its Task and that still hold (effective status
   `done`), by anyone, oldest first, at most 10 (counted beyond): `StepNotes.origin`. The brief shows
   them in their own section, `task-origin-notes` ("Why this Task exists", 4000 characters), with the
   resolution's reason and the observation, and says they are not open work and that `task.md` holds
   where they differ. It is an ordinary incremental section.
5. **A note is never added or moved to a Task that will not handle it.** `notes add --target-task`
   and `notes edit --target-task` refuse a Task the Specification does not register, a cancelled one
   and one whose run finished (`notHandledBy`), so a note never starts out, or is moved into, a
   fallback. A Task must exist before a note is moved to it or resolved `task-created` with it: a
   draft that only a finish's Task list would create cannot be named, and the brief says so.

## Amendment: planned and postponed notes, accounting (2026-12-23)

A note given to a Task used to read `done` as soon as it was linked, so nobody had to say whether the
problem was handled. Now only a recorded statement closes a note, never the end of a Task.

1. **Two events, the owner's only.** `plan {taskIds, reason?}` gives an open note to 1 to 10 Tasks.
   `postpone {until, reason?}` puts it off: `until: later` keeps it open and it comes back once every
   Task of the Specification but drafts ended, or while open notes hold the completion (item 6), and it is
   refused when the note would come back at once; `until: outside` gives it the status `outside`, needs a
   reason, and nothing waits for the note any more. An agent is refused both
   (`WORKFLOW_OWNER_DECISION_REQUIRED`). Until a postponed note comes back, an agent neither resolves it
   into a Task nor escalates it. A batch command (HTTP and CLI) changes up to 100 notes with one commit
   and refuses each note that cannot be changed on its own.
2. **A Task resolution is a plan.** A note resolved `task-created` or `task-updated` reads `open` and
   planned in that Task, whatever event version stored it, until its outcome is recorded. This replaces
   the reading as `done` in Decision 2. The Task origin context (item 4 of the previous amendment)
   carries such a note while it works in that Task. An open note recorded about a Task that still works
   counts as planned in it too, since its agents read it.
3. **Statements.** An agent of the Task says "done" with `resolve` or "rejected" with `reject`, or "not
   done" with a move to the whole Specification (`retarget` with a reason; `reopen` for a note resolved
   into the Task). Each needs a text: how it was done (for a delegated question the decision and its
   reason), why it is rejected, or why it was not done; a blank one is refused. "Done" closes the part
   of that Task, and the last part closes the note. While other Tasks have a part left, an agent cannot
   reject the note or move it to another Task, and it never resolves a note into its own Task. "Not done" sends the whole note back to the owner
   with the Task and its reason (`declined`).
4. **Taking a statement back.** A later attempt of the same Task, its review for example, may reopen what
   an agent of that Task stated. The note is that Task's work again; the parts of other Tasks stay
   handled. The exception is a decision request
   ([ADR 0034](0034-decision-requests-are-escalated-agent-notes.md)): it goes to the owner, not to the
   Task. What the owner resolved or rejected stays the owner's.
5. **The end of a Task.** An agent's result that completes its Task is refused
   `WORKFLOW_NOTES_UNACCOUNTED` while a note given to the Task before the attempt started has no
   statement. The check runs at submission only: a replay, a confirmation or a finalization is not
   refused. A note given while the attempt runs never holds its finish; the answer names it. A person who
   finishes a Task is asked nothing. A note whose Task ends without a statement, is cancelled or is
   removed needs the owner again (`reopened`, with the reason).
6. **The completion of the Specification.** Unless the workflow allows open notes
   (`openNotesAtCompletion: allow`, below), an open note nobody accounted for, one postponed for later
   too, holds every transition to `terminal completed`: the finish of the owner or an agent and Confirm are refused `WORKFLOW_NOTES_OPEN` with the notes, and a wait that would
   complete stays in place. A note planned in a Task that still works is covered by that open Task.
   Abandon is never held. A Specification workflow may allow open notes with
   `openNotesAtCompletion: allow`; they then stay open and readable, and the finish says how many are
   left. The setting never covers decision requests. The `notes` gate keeps its meaning: at which step,
   and for which scope.
7. **Attention.** The state carries two derived facts for every reader: `plan` (each Task, whether its
   part is done, whether an agent started on it) and `attention` (why the note needs the owner). While
   the step the Specification is at can complete it and no open Task holds that, the unaccounted notes
   are one attention item, `notes-open`, beside the workflow item. Every note it counts needs the owner's
   attention, so a note postponed for later counts as due exactly while the item is raised; in every
   other state it stays put off. Nothing is asked for a Specification that ended.
8. **Taking a plan back.** `reopen` (with a reason) or a move to the whole Specification ends a plan or a
   postponement for later; a note `outside` needs `reopen`. The note is open and needs the owner again.
   Only the owner takes back a plan or postponement of theirs; an agent of a planned Task says "not done"
   instead.
9. **Versions.** `plan`, `postpone` and every Task resolution are written with event `schemaVersion: 3`,
   so an older program refuses them instead of misreading them. Task resolutions stored with version 1 or
   2 stay readable, are not rewritten and have no reading of their own: there is no migration. An old
   note whose Task completed without a statement is therefore open again, with that reason.
10. **A note file that cannot be read.** It is never skipped silently and never stops work that does not
    depend on it. The note is left out with its whole history, since a part of a history says something
    else, and every read names each file (`unreadable`: the note, the path in the repository, why), also
    a change whose note file is missing, a change that names a missing earlier change (`previous` or
    `supersedes`; the reason names that file and the repair: restore it from Git or from the checkout where it was
    made, as when the owner's commit holds a change that follows the uncommitted one of a running attempt; if it
    cannot be recovered, the history of the note needs a manual repair), and every change of a note whose changes
    follow each other in a circle. A note with a missing change is damaged as a whole: its state is never
    reconstructed from an incomplete history, and no message advises removing the change that names the missing
    one, since later changes or parallel branches can depend on it. It holds the completion, not unrelated Tasks,
    and once the file is back the state is recalculated by itself. A lost last change, which no other names, cannot be
    detected. An agent's brief names the files and leaves the repair to the owner. The other notes stay usable. While such a file exists, whatever
    the step, the Specification has one attention item, `notes-unreadable`. What the note says is
    unknown, so any such file, of a closed note too, holds the completion (`WORKFLOW_STATE_CORRUPT`, a
    wait that would complete stays in place) and leaves a `notes` gate unsatisfied; `openNotesAtCompletion`
    does not lift that. A Task's finish or status change is not refused; an agent's answer names the file.
    Work on that note itself is refused with the file named. The program does not repair files.

## Consequences

- An older program cannot read a Specification's notes once one is planned, postponed or resolved into a
  Task.
- A Specification in progress may be asked for statements about notes that used to read `done`. Several
  are closed at once with the batch command (`already-addressed`).
- Stored notes read unchanged; a list read costs one file per note and per event. Measured on a
  Windows host (filesystem store, sequential reads): 500 notes without events about 0.25 s, with 2
  events each about 0.8 s, with 4 about 1.2 s; the fold and the snapshot read stay under 20 ms even
  at 2000 notes × 2 events. Reading the files in parallel roughly halves it; not done until needed.
- An identical change repeated by the CLI in the same agent Turn (the same content, so the same
  request id) replays the earlier event; after a reopen, the reason must differ to resolve again.
- Delivery to agents (S3) is built on this state; the owner's handling in the UI (S2) too.
- A Turn reads the notes once per brief (one file per note and event); `workflow finish` checks them
  only through a declared `notes` gate (one read of every note, at most once per check).
