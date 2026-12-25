---
id: adr.0041-a-run-carries-its-workflow-definition
type: adr
title: 'A run carries the workflow definition it started with'
status: current
date: 2026-12-24
scope: specflow
areas: [workflow, runtime, cli]
tags: [definitions, pin, revision, history, data-version, agent-archetype, migration]
summary: >
  A run stores the compiled workflow definition it started with and is finished on it, whatever happens
  to the definitions of the project. How an agent works (model, permissions, instructions) stays
  current, and every agent attempt records what it used. A SpecFlow version that meets newer data
  refuses it with one general message.
related:
  - adr.0019-workflow-kernel-and-automatic-continuation
  - adr.0017-definitions-as-project-data
  - adr.0030-session-policy-and-session-groups
  - architecture.workflow.workflow-runs-and-handoffs
  - architecture.workflow.workflow-storage-and-recovery
---

# 0041 — A run carries the workflow definition it started with

## Status

Current. Owner decisions of 2026-12-23. It amends
[ADR 0019](0019-workflow-kernel-and-automatic-continuation.md): point 9 (a run is pinned to its
definition revision) and the consequence that a run pinned to an old revision fails closed until it is
re-pinned.

## Context

A run was pinned to the revision of its workflow, a hash of the compiled definition, but the definition
itself was stored nowhere. Editing a workflow, `definitions install --force`, a pull or a merge stopped
every open run of it. Restoring the old file did not always help: another SpecFlow version can compile
the same file to another revision, which stopped two runs whose files were unchanged.

## Decision

1. **A run carries the compiled definition it started with**, in its own history, written with its first
   start and verified against the pinned revision at every read. Changing, installing or merging
   definitions affects only runs that have not started. A run whose definition is missing or does not
   match stops; it is never continued on another one, and moving it to a newer definition is a separate,
   deliberate operation.

2. **The process is pinned, the execution configuration is current.**

   | Pinned to the run                                                                         | Current for the next attempt                              |
   | ----------------------------------------------------------------------------------------- | --------------------------------------------------------- |
   | steps, their instructions, transitions, results, verdicts                                 | the archetype's instructions, profile, model and effort   |
   | returns, gates, finding thresholds, session groups, the rule for open notes at completion | provider availability and limits                          |
   | the Task types a Specification may create                                                 | permissions and security limits                           |
   |                                                                                           | session policy                                            |
   |                                                                                           | title and instructions of a Task type and a document type |

   What is current must not change the contract of the pinned workflow. A changed session policy changes
   which Sessions are offered and whether the agent may read the conversation of the attempt it
   continues, never the step, the transition or the result.

3. **Every agent attempt records the configuration it used:** the archetype, its instructions, the text
   of its profile, the session policy, the tool rules and the work mode, beside the provider, model and
   effort it recorded before. The start records the values it uses, and they are never read again from
   the definitions. When a later Turn of the attempt is started with other settings (a Continue, another
   mode, or a first Turn completed after a crash), the attempt gets a dated entry with what differs; the
   first record stays. SpecFlow itself puts no secret and no environment value in the record.

   The record is committed with the run, so it holds the text of a profile or of an archetype's
   instructions only when that text is committed already: when the text given to the agent equals the one
   in the `HEAD` it belongs to. For a profile that is the checkout of the Specification, for instructions
   the definition file in the Project Home, which can be another checkout. The comparison ignores line
   ends only. That a file is tracked is not enough, and a text that is ignored, untracked, only staged or
   changed, or that Git cannot confirm, is left out: the record has its path (or the archetype), its hash
   and `textLeftOut`. Each Turn is judged alone, and a text confirmed later is not added to an earlier
   record. A text that is left out refuses and delays nothing.

   A configured model can be an alias that names another version over time. When the provider reports the
   model a Turn runs as, the attempt keeps it as `reportedModel` beside the configured one, written when
   the Turn ends; the latest report counts. The field is optional and changes no version of the data. A
   missing report, or a run SpecFlow refuses to interpret, delays nothing. Any other failure of that
   write stops the settlement of the Turn, as every write of the run's state does; recovery repeats it
   and completes a write a crash left half published.

   The history shows what the Turns were started with, not every edit of the project's definitions. A
   session policy changed while a Turn runs decides at once whether its agent may read an earlier
   conversation (`workflow previous`), but the history shows it with the next Turn, and not at all when
   no Turn follows.

4. **Incompatible data is a matter of its version.** A state file of a run with a definition has a new
   version. A file whose version is above the known one is refused with one message: it was written by a
   newer SpecFlow version, update SpecFlow, the file is not damaged. The same rule holds for the stored
   definition, a history entry and a stored profile.

5. **A new run starts on the current definition**, also a Task that is started for the first time in a
   Specification that started earlier.

6. **A run that started before this decision** takes its definition with its next change, while the
   loaded definition still is the pinned one. A script does it for all open runs at once. Nothing is
   reconstructed: a run without an exact match stops as before.

## Alternatives considered

- **One stored copy per revision, shared by the runs.** Runs live in the checkout of their
  Specification, definitions in the Project Home. The copy could not be written in one change with the
  run, could be missing in the checkout that needs it, and would need rules for its removal.
- **Reading the old file from Git history.** It fails without Git, in a shallow clone and after a
  rewritten history, and it depends on the current compiler giving the old revision.
- **The copy in the state file.** That file is written again at every step.
- **Pinning the archetypes too.** A run would keep a model that no longer exists, and a tightened
  permission would not reach it.
- **The profile text in every attempt.** A profile takes 2.5 to 38 kB and changes rarely. It is stored
  once per content in the history of the run, and the attempts name it by its hash.
- **Every text, with a warning about secrets.** A project that keeps a profile out of Git would have it
  published by the run. A setting to allow that is not needed yet.

## Known limitations

- The texts of Task types and document types an attempt worked with are not recorded.
- The history of an attempt is incomplete on purpose where a text was not committed: the hash shows
  whether two attempts had the same text, not what it said.
- A SpecFlow version from before this decision does not have the message of point 4. It refuses a
  Specification with a new run with `Unexpected file "workflow.yaml" in the run history`, so every
  installation is updated before the first run starts with the new version.

## Consequences

- A run is finished in another clone, in a worktree and by another person, also when a definition it
  names was deleted. Without its archetype a step can only be done by a person, until an archetype of
  that id exists again.
- The commit of a run's first start holds one more file, 2 to 6 kB for the shipped workflows.
- A definition field can only be added to the compiled model as an optional one whose absence means the
  previous behaviour. Any other change needs a new version of the stored definition and a reader of the
  old one. `openNotesAtCompletion` is an exception: without it the completion waits for every open note
  nobody accounted for, also in a run that started before that rule existed, and adding it to the project
  file does not change a started run. The owner resolves or rejects such a note, gives it to a Task that
  will still handle it, or postpones it outside the Specification (postponed for later, it still holds
  the completion).
- Moving a run to a newer definition stays possible as an operation that writes a new pin and a new
  definition together. It does not exist.
