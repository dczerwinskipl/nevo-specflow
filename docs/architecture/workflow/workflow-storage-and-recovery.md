---
id: architecture.workflow.workflow-storage-and-recovery
type: architecture
title: Workflow storage, journal and recovery
status: current
scope: specflow
areas: [workflow, runtime]
read_when:
  - changing .execution persistence, workflow mutation journal or recovery
  - verifying Git commit and journal boundaries for workflow state
summary: >-
  Pinned execution store, Task-resource persistence, Engine operation journals, commit policy and crash replay guarantees.
related:
  - architecture.workflow.workflow-kernel
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.runtime.document-commit-policy
  - architecture.workflow.workflow-agent-attempts
  - engineering.shared.specflow-git-recovery
---

# Workflow storage and recovery

## State and storage

| What                                      | Where                                                   | Belongs to                  |
| ----------------------------------------- | ------------------------------------------------------- | --------------------------- |
| Specification run: state                  | `<specification>/.execution/specification.yaml`         | Git (committed, see below)  |
| Specification run: history                | `<spec>/.execution/history/specification/<n>.yaml`      | Git (committed, see below)  |
| Task runs: state (from the first start)   | `<specification>/.execution/tasks/<taskId>.yaml`        | Git (committed, see below)  |
| Task runs: history                        | `<spec>/.execution/history/tasks/<taskId>/<n>.yaml`     | Git (committed, see below)  |
| Task resources (index, manifests, docs)   | `<specification>/tasks/`                                | Git (committed, see below)  |
| Change journal                            | `<stateRoot>/engine/operations/workflow/<specId>.json`  | local                       |
| Agent attempt journal                     | `<stateRoot>/engine/operations/agent-attempt/<id>.json` | local                       |
| Workflow definition of a run (ADR 0041)   | `workflow.yaml` in the history folder of the run        | Git (committed, see below)  |
| Agent profile texts of a run (ADR 0041)   | `<sha256>.profile.yaml` in the same folder              | Git (committed, see below)  |
| Agent notes (create only, ADR 0031)       | `<spec>/.execution/notes/<id>.yaml`                     | committed (not in snapshot) |
| Agent note events (append only, ADR 0032) | `<spec>/.execution/notes/<id>.<event-id>.yaml`          | committed (not in snapshot) |

### Storage layout and revisions

- **Location.** `.execution/` starts with a dot, so the document tree never lists it. It moves with
  the Specification when the Specification is archived.
- **State and history of a run.** A run record is stored in several files (`state/run-history.ts`).
  - The state file holds whose run it is, the pinned workflow, the position, the attempt in progress, an
    abandonment, and `lastEntry`, the sequence of the last history entry. Its size does not depend on
    the length of the history.
  - Each ended attempt and each return is one file, named after its sequence padded with zeros to six
    digits (`000042.yaml`). It names the Specification (and Task) it belongs to and its `kind`
    (`attempt`, `return`).
  - The attempt in progress holds in `hostData` the binding of an agent's attempt, or the
    [answers to findings](workflow-findings.md#answers-a-person-saves-while-they-work) a person saved
    in theirs. The entry of the ended attempt keeps it.
  - An entry is written once, by the change that ends the attempt or returns the run. Only Confirm and
    Reject rewrite one: the attempt whose finish waited for the owner's confirmation has ended already,
    and they record the decision in it.
  - The owner's decision about a [finding](workflow-findings.md#the-owners-decision-outside-a-finish)
    outside a finish is one create-only file in the same folder (`F3.decision.yaml`). It is not an
    entry: it has no sequence and leaves the state file as it is, and it is
    [committed by itself](workflow-findings.md#the-owners-decision-outside-a-finish). A damaged one, and one about a finding
    the run never raised, fail the read with `WORKFLOW_STATE_CORRUPT`.
  - The definition the run started with is `workflow.yaml` in the same folder (`state/run-workflow.ts`):
    `{version, definition}`, the compiled definition. The change that creates the run writes it, and it is
    never written again. Every read checks it against the revision in the state file and against a closed
    schema. A missing, edited or mismatching one fails the read with `WORKFLOW_STATE_CORRUPT`, which names
    the file: restore it from Git.
  - The text of an agent profile that an attempt worked with is `<sha256>.profile.yaml` in the same folder
    (`state/run-profile.ts`), once per content, create-only, and only when the text was committed already
    ([ADR 0041](../decisions/0041-a-run-carries-its-workflow-definition.md)); otherwise the attempt says
    `textLeftOut` and there is no file. Nothing is decided with it: it is read only for the history on
    request, and a missing one fails no read.
  - The history must hold exactly the entries 1 to `lastEntry`. A missing, extra, misnamed or damaged
    entry, one of another run, and a history without its state file fail the read with
    `WORKFLOW_STATE_CORRUPT`.
  - Above the store a run is one value with all its attempts and returns, and one revision covers the
    state and the entries. A change publishes and commits them together.
- **Format version.** A state file of a run that carries its definition has version 5; one of a run from
  before that has version 4 and gets version 5 with its definition. A file of a higher version, also a
  definition, an entry or a profile, is refused as written by a newer SpecFlow version, with the advice to
  update SpecFlow. A run of version 3 (one file with
  the whole history) fails with an error that names the conversion,
  `node tools/migrations/split-run-history.mjs` ([converting a project](#converting-a-project-to-history-files)).
- **Revisions.** Every record is validated on read (`state/codec.ts`), and a hand-edited or truncated
  file fails closed. Writes are compare-and-swap on content revisions (`WORKFLOW_STATE_CONFLICT`).

### Journal, preconditions and CAS

- **Atomic change:** one `ExecutionChange` is validated, journaled, published to files, then its journal removed. Reads overlay a pending journal; the next change completes it.
- **Serialization:** callers must serialize the mutations of one Specification, each with the reads it is decided on. Operations use the cross-process project control lock; the store itself does not lock.
- **Reads without the lock:** a caller that only shows the state may read it without the lock. The store looks at the journal again after the files and repeats the read when a change was published meanwhile, a bounded number of times. It reports `WORKFLOW_STATE_CORRUPT` only when the same error comes back with the same journal. Accepted limit: a whole change that fits inside one successful read is not noticed, so that read can mix, for example, an old Task run with a new Specification. Decisions are judged again under the lock.
- **Validation:** apply the read codec before writing. Invalid state: `WORKFLOW_STATE_CORRUPT`; a change over a byte limit ([storage budgets](#storage-budgets)): `WORKFLOW_INPUT_INVALID`. Neither writes a journal.

### Identity and coherence

- Validate on every read and before publication: Specification/Task IDs match file identity; Task IDs are unique; dependencies reference registered Tasks without cycles; open attempt and attempt sequence are coherent.
- Definition-dependent position/history consistency is checked with the definition the run carries.
- Reject inconsistent state as `WORKFLOW_STATE_CORRUPT`.

### Filesystem safety

`.execution/`, Task records, history folders and journal directories must resolve to their expected physical locations and be plain directories/regular files. Symlinks, junctions and redirected paths fail as `WORKFLOW_STATE_CORRUPT` before any access.

### Storage budgets

- **History has no total limit.** A run holds any number of attempts and returns, a Specification any
  number of notes, and a note any number of changes. A valid Specification never stops working because
  of the size of its history. One entry is bounded (feedback, artifacts, a note's title, body and
  references).
- **Resources.** A Specification holds at most `TASKS_PER_SPECIFICATION_MAX` (200) Tasks. The Task
  index, a Task manifest, a new Task document, one note and one change of a note are at most
  `RESOURCE_BYTES_MAX` (256 KiB) each. A change over it is refused with `WORKFLOW_INPUT_INVALID`, and
  nothing is stored; a stored file over it fails the read with `WORKFLOW_STATE_CORRUPT`.
- **Corruption guards.** A state file or a history entry over `RUN_RECORD_GUARD_BYTES` (64 MiB) is a
  damaged or foreign file: it is not loaded and the read fails with `WORKFLOW_STATE_CORRUPT`. The guard
  applies to one file, never to the sum of a history; an entry takes about 3 KB. A change that would
  pass it is refused before anything is stored, because the file could not be read back. The
  commit queue, the manual commit and Close accept a file of that size too. The change journal holds
  the files of one change, not the history. It is bounded only by the longest text the JavaScript engine can hold (`JOURNAL_GUARD_BYTES`), so it adds
  no limit of its own. The size of a file is checked before it is read, and a read allocates the size
  of the file, never the guard.
- **Reading a long history.** A change writes the state file and the entry it ends. A read still loads
  every entry, because the position is checked against the whole history, so its time grows with the
  number of entries. Entries are read several at a time, and the parsed value of an unchanged text is
  reused within the process (`state/parsed-texts.ts`), so a repeated read parses only what changed. The
  files themselves are read every time: a decision never uses remembered state. A history over the
  budget of the reused texts (`REMEMBERED_CHARACTERS_MAX`) is parsed on every read.

### Replay and publish checks

- **Preconditions:** each journal target records its prior SHA-256 (or absence). Before any fresh/replayed write, require the expected old state or already-published new state; check again immediately before replacement.
- **Conflict:** external edits/branch changes yield `WORKFLOW_STATE_CONFLICT` and leave the journal pending; reads fail likewise. Operator may remove the named local journal to retain disk state.
- **Partial risk:** removing a journal after a mid-publish external race can preserve a partially applied change. Engine writers are kept out by the writer admission: no change is applied while an agent execution claim other than the caller's own is unsettled (F05, [workspace execution claims](../runtime/workspace-execution-claims.md#the-checkout-is-the-claim)); a writer outside the Engine (a hand edit, Git) is not.
- **Temp files:** readers ignore `.<record>.<uuid>.tmp`. Next mutation cleans only temp files for known record names; unrelated dot-files remain untouched.

### Foreign files and recovery

- **Other files among the Tasks.** In `.execution/tasks/`, only names that end in `.yaml` and do not
  start with a dot are Task records, and in a history folder history entries. Every other name
  (`.gitkeep`, `Thumbs.db`, `desktop.ini`, swap and `.orig` files) is ignored. A record whose name is
  not a valid Task id, and an entry whose name is not a padded sequence, fail closed with
  `WORKFLOW_STATE_CORRUPT`.

### Mutation serialization

- **Serialization.** All mutations, `inspectExecution` and `rememberArchetypeModel` run inside
  `withProjectControlLock`.
- **Per-Task files.** Each Task has its own state file and history folder. This reduces Git merge conflicts between Task changes; concurrent worktree merges are not guaranteed.
- **Merging two branches that advanced the same run.** Git reports a conflict in the state file, and for entries both branches wrote under the same sequence. Take the state file and the whole history folder of the run from the same branch. An entry left over from the other branch is an extra entry, and the read fails until it is removed.

### Converting a project to history files

`tools/migrations/split-run-history.mjs` in the SpecFlow repository converts a checkout from version 3 once.
It covers the active and archived Specifications of the checkout it is given, so run it in every
worktree that has its own branch:

```bash
pnpm turbo run build --filter=@nevo/specflow-runtime
node tools/migrations/split-run-history.mjs --check <project>
node tools/migrations/split-run-history.mjs --write <project>
```

- `--check` (the default) changes nothing and lists the runs, entries and format of each Specification.
  Both modes read every Specification through the execution store first, one to convert as a converted copy
  in a temporary folder. A missing, extra or unreadable history entry is reported as damaged with its file.
- While any Specification is damaged, `--write` changes nothing in the checkout.
- `--write` converts the files, reads them back through the execution store and compares them with the
  previous data. A Specification that differs is put back as it was, and the exit code is not zero.
- A conversion that was interrupted, also in the middle of a file or while it put files back, is finished by
  running it again: files are published atomically, the ones written already are accepted while they are
  unchanged, and a leftover temporary file (`.<file>.<uuid>.tmp`) is removed. A state file is written after its history, so until then the run is complete
  in the previous format. Any other file in the history folder of such a run is reported by name;
  remove the folder and run the conversion again.
- It refuses the whole checkout while other affected `.execution/` files are uncommitted, a workflow change
  journal of an affected Specification is pending, or a Runtime holds the project. A journal of the
  previous version is finished with the previous version of SpecFlow.
- An attempt in progress stays in the state file. An agent attempt that is open can be finished after the
  conversion. The script commits nothing. A converted project is
  left as it is.

### Adding the definition to open runs

A run that started before runs carried their definition stores it with its next change, while the loaded
definition still has the pinned revision. A run that does not change before the project's definitions do
would stop. `tools/migrations/pin-run-definitions.mjs` in the SpecFlow repository adds the definition to
all open runs of the active Specifications of a checkout. Run it after SpecFlow was updated and before the
definitions are, in every worktree that has its own branch:

```bash
pnpm turbo run build --filter=@nevo/specflow-runtime
node tools/migrations/pin-run-definitions.mjs --check <project>
node tools/migrations/pin-run-definitions.mjs --write <project>
```

- `--check` (the default) changes nothing and lists the open runs: with a definition, to add, without a
  match.
- `--write` adds a definition only when the loaded one has exactly the pinned revision. It lists the other
  runs and leaves them as they are.
- It refuses while other `.execution/` files of an affected Specification are uncommitted or a Runtime
  holds the project. It commits nothing, and a second run changes nothing.
- It refuses while a workflow change of an active Specification was interrupted, because SpecFlow has to
  record that change for its commit and it may belong to another worktree. Any workflow change of that
  Specification in its own checkout finishes it. The script finishes only its own interrupted write, in the
  same checkout.

### Commits of the execution state

The execution store commits under the document commit policy: the
store's writes (`.execution/**` and `tasks/**`: index, manifests, the initial `task.md`, run states and history
entries, removals) made by owner, UI or CLI operations are committed like a change of the Specification's
documents ([documents layer](../runtime/document-commit-policy.md#commits-of-workflow-state)).

- **Admission and record.** The filesystem store takes an `ExecutionStateCommits` port (`state/store.ts`; production `specs/documents/write/execution-state.ts`, wired in `composition.ts`).
  - Under the control lock it admits the change with its paths before the journal is written (a refusal of the commit policy writes nothing), then records the published files in the same lock section, before the journal is removed, as one document operation of action `workflow`.
  - The journal fixes the operation id, summary and each target's `pre` first, and the record is idempotent by that id, so a change finished after a stop is recorded exactly once with its original `pre`.
  - Every operation names its change (`ExecutionChange.summary`): `create task <id>`, `edit task <id>`, `remove task <id>`, `set task <id> <status>`, `start step <step>[ of task <id>] (attempt <n>)`, `finish step ...`, `return to step ...`, `abandon the specification`; a pending journal finished by a later change is `finish an interrupted workflow change`.
- **Auto-commit on.** The operation is queued and committed by the document queue with its batch
  policy, identity and trailers (`Nevo-Action: workflow`); its subject is
  `spec(workflow): <summary> in <slug>` (`<n> workflow changes` when a batch holds several), never
  cut (a form that fits is chosen whole, see
  [commits of workflow state](../runtime/document-commit-policy.md#commits-of-workflow-state)).
- **Auto-commit off.** The paths go to the uncommitted-changes ledger.
  - Finishing a step ("Next") runs the post action `commit-execution-state` (`operations/post-actions.ts`): a manual commit of only the ledger entries the finish's own store operations wrote (`StepFinishedEvent.operationIds`, closed under shared operation ids over the Specification's entries, documents included; #259) with the subject `spec(workflow): finish "<step title>"[ of task <id>] in <slug>`, reported in `FinishStepResult.postActions`, apart from the finish. Another subject's records and other operations' changes stay uncommitted for the owner to commit on the Branch page; the shared Task index and Specification run record go only without another uncommitted operation's change (else `held.shared`).
  - Execution state edited since the Engine wrote it is held out of that commit with its operations, never refusing it (`held`, see [commits of workflow state](../runtime/document-commit-policy.md#commits-of-workflow-state)).
  - A failed post action does not fail the finish. A repeated finish (and a repeated Confirm or Reject the attempt journal has no ids for) commits again only what its first publication left pending (`recovered`), and only when that pending change provably was its own: the store reports the recovered change's summary (`recoveredSummary`), which names the subject, step and attempt, and an attempt is finished or decided once. A change published before, or another operation's pending change, names no operation and commits nothing (`skipped`, `no-operation`): its files, if still uncommitted, are the owner's to commit on the Branch page.
- **Agent attempts.** A finalized agent attempt runs the post action `attempt-commit` instead of
  `commit-execution-state`, whatever `git.commits.auto.documents` says
  ([attempt commit](workflow-agent-attempts.md#attempt-commit)).
- **Close and Abandon.** Abandon is a workflow change like the others. A Specification Close takes
  whatever execution state of that Specification is still uncommitted (in the ledger, or dirty
  without a record, for example a hand edit) into its archive commit; anything else that is dirty still refuses
  it, naming the paths ([lifecycle](../runtime/specification-lifecycle.md)).
