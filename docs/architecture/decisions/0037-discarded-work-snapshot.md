---
id: adr.0037-discarded-work-snapshot
type: adr
title: "An agent attempt's uncommitted work is committed or discarded through one snapshot operation"
status: current
date: 2026-12-15
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [agent, attempt-commit, discard, restore, snapshot, refs]
summary: >
  When the owner confirms a held suspension or interrupts an agent attempt, the agent's uncommitted
  work is either committed as work in progress (as before) or discarded. A discard secures the
  agent's files in a snapshot commit on a private ref (`refs/nevo/discarded/...`), sets the files
  back to HEAD, and then commits only SpecFlow's records and documents. The snapshot is a post
  action (`work-snapshot`) ordered before the attempt commit, so holds, recovery and Retry commit
  apply to it unchanged. Discarded work stays recoverable: the owner's Restore brings it back at the
  next start of its step, before the agent runs, only when nothing has to be merged; Drop deletes
  it; a successful Specification Close deletes what is left.
related:
  - adr.0026-agent-step-execution
  - adr.0029-owner-commit-of-checkout-files
  - adr.0035-held-suspension-of-an-agent-attempt
  - adr.0036-interrupted-agent-attempt
  - architecture.workflow.workflow-agent-attempts
---

# 0037 — An agent attempt's uncommitted work is committed or discarded through one snapshot operation

## Status

Current. Owner decisions of issue #328 (O1–O4, 2026-12-15). This is the first of two steps: it
delivers discard, restore and drop of discarded work. Setting work aside (a second disposition
that blocks Close until it is restored or dropped) follows in the second step and amends this
decision.

It **supersedes** the sentence of ADR 0026 D16 that the product has no discard operation (Close
still never discards uncommitted changes by itself). It **amends**:

- ADR 0035: Confirm of a held suspension takes the work's disposition, `commit` (the default) or
  `discard`;
- ADR 0036: the interrupt's `work` gains `discard`.

## Context

When an agent's attempt ends unfinished, its files are either committed as work in progress or
left for the owner to clean up by hand. Committing work the owner judges wrong puts it into the
branch history; a manual `git checkout` bypasses SpecFlow's claims and attribution, so the next
agent start can refuse or adopt the wrong baseline. The owner needs a recorded discard that can be
undone.

## Decision

1. **Vocabulary.** The Task's or Specification's execution state (for example Suspended) is not
   changed by this decision. _Commit_ and _Discard_ are dispositions of the agent's work. _Restore_
   and _Drop_ are operations on discarded work.
2. **Who and where.** Only the owner discards: in the Confirm of a held suspension (HTTP
   `confirmation/confirm` with `work: discard`, CLI `workflow confirm --work discard --yes`) and in
   the interrupt (HTTP `agent-execution/interrupt` with `work: discard`, CLI
   `workflow interrupt --work discard --yes`). A discard needs the explicit confirmation
   (`confirmDestructive`), otherwise `WORKFLOW_INPUT_INVALID`. Without `work`, Confirm commits as
   before. Agents have no discard.
3. **What is discarded.** The agent's declared files (W). SpecFlow's records and the documents
   SpecFlow wrote for the attempt are always committed. With no agent file to discard the discard
   is refused, and so it is with Git off.
4. **Admission, before anything is recorded** (`WORKFLOW_WORK_UNSUPPORTED`, naming the paths): a
   file larger than the snapshot limit, a symlink, a submodule, an unmerged path, a file whose
   index entry differs from both HEAD and the file (partially staged), a path under a clean or
   smudge filter, or a file changed since the attempt's work was judged. The dialogs read the same
   check before the click.
5. **One snapshot operation.** A discard records two post actions: `work-snapshot`, then the
   existing `attempt-commit`. Only the first one that is not done runs; a failure stops the list.
   Holds, startup recovery, the checkout-wide start block and Retry commit read the first
   undone action, so a failed snapshot is retried like a failed commit, never skipped.
6. **The snapshot commit S.** Parents: HEAD (B) and a commit of the files' index entries. Tree: B
   with the files' raw bytes (no filters). Its message carries a manifest and trailers naming the
   Specification, subject, step, attempt and disposition; identity and date are fixed by the
   decision, so a retry builds the same commit. It is published create-only on
   `refs/nevo/discarded/<specId>/<task/<taskId>|specification>/<attemptId>`. Only then are the
   files cleaned: each must still hold its secured bytes or already be clean, and HEAD's entries
   for them must still be B's (else the snapshot fails and nothing is touched). Index entries are
   set from B, tracked files checked out, new files removed, and the result verified clean. Each
   blob is written from the same bytes whose hash was checked against the judged content, so S
   holds exactly what its manifest names. The executable bit is recorded only where Git reads it
   (`core.fileMode`, never on Windows). Ignored files are neither secured nor cleaned: only the
   agent's declared files are touched.
   The work counts as discarded only once this action is `done`: a ref published by a snapshot
   whose clean has not finished (a crash, or a failed clean waiting for Retry) is not listed, and
   Restore and Drop do not act on it.
7. **The commit that follows** is the attempt commit of the records only, labelled
   ` <outcome>, work discarded`, with `Nevo-Work: discard` and `Nevo-Snapshot: <S>`.
8. **Restore.** The owner's Restore moves the ref to `refs/nevo/restore-requested/...`; nothing in
   the checkout changes then. The files come back at the next fresh agent start of that step,
   inside the start's lock and checkout lease, before the agent runs, and the new attempt journal
   records them as `inherited`, so the clean-baseline check accepts them and the new attempt owns
   them at finish. Its attempt commit carries `Nevo-Inherited: <attempt id>`, and its brief names
   the restored files and the tier and says they are unfinished and unverified (a prior attempt's
   discarded work then reads as restored, never as simply discarded). Every refusal of the start
   runs before the files are written: the restore plan, the baseline (judged with the files as
   they come back), the owner's workflow state, the agent context and the store's write admission.
   Restore applies only when it needs no merge:
   - tier A: HEAD is B;
   - tier B: HEAD moved, but no discarded file changed between B and HEAD.

   Both restore the files and their staged state. Otherwise it refuses
   (`WORKFLOW_WORK_RESTORE_REFUSED`, naming the paths) and keeps the ref. A target path that is
   dirty or collides by case also refuses. A Restore is refused while the run is not ready at that
   step, or while another Restore of the subject waits.

   **Residual window.** The files are written last in the start, but before the start's own store
   write and the new attempt's journal. A crash (or a store write that fails) in between leaves the
   files restored while the ref still says `restore-requested`. Nothing is lost: the ref keeps the
   snapshot, and a later fresh start of the step counts files that already hold their restored
   bytes as clean. When the store write did happen, the attempt is active without `inherited`; its
   start's Session continues it and the restored files are refused as an unattributed baseline
   until the owner commits or reverts them. There is no hold or recovery command for this
   applied-but-unbound restore (an accepted limitation of #328's first step). A crash after the
   journal recorded the restore and before the ref was deleted is settled by the next fresh start,
   which finds the attempt that inherited the snapshot and only deletes the ref.

9. **Drop** deletes the ref (`--yes` / `confirmDestructive` required); asked on a Task, only that
   Task's work is found. **Close** deletes the Specification's discarded refs (restore requested
   included) after a successful Close only, and the Engine guarantees that what it deletes is
   exactly what the owner confirmed. The Close preview names the work (`discardedWork`: each ref
   with its sha; a listing that cannot be read refuses the preview,
   `CLOSE_DISCARDED_WORK_UNREADABLE`). The Close request (HTTP body `discardedWork`, CLI
   `--discarded-work <ref>=<sha>`) carries that confirmed set. Inside the Close's serialized
   admission, under the project control lock, the Engine reads the work again: any difference (a
   ref added by a new discard, one dropped, one moved by a restore request, a changed sha), or work
   present with no confirmed set, refuses `CLOSE_DISCARDED_WORK_CHANGED`, naming what changed, and
   nothing is deleted. An empty set is accepted when there is no work. The admitted set is recorded
   in the Close journal. While the Close is in progress (its journal not completed), Drop and
   Restore of the Specification's discarded work are refused (`WORKFLOW_SPECIFICATION_BUSY`, cause
   `close`), so the recorded set cannot change before the Close deletes it. The deletion is the
   Close's last step before its `completed` stage is published, in the Close and in the recovery
   that completes it alike: exactly the recorded set, never a new listing, in one `update-ref
--stdin` transaction with the expected old shas. It is idempotent for a replay or recovery after
   a crash: a recorded ref already gone counts as deleted, one still at its recorded sha is deleted.
   A recorded ref at another sha, or a deletion Git refuses, fails the step loudly
   (`CLOSE_DISCARDED_WORK_DELETION_FAILED`): the Close stays in progress and is not reported
   completed, so it never deletes less than was confirmed silently. A failed Close keeps them.
   Cancel and abandon have no Git effect on them. Refs whose attempt journal cannot be read are
   never listed, dropped or deleted by the product; they stay until removed manually.
10. **Refs.** Every move and deletion is one `git update-ref --stdin` transaction with the expected
    old value. Objects reachable from the refs are never pruned. SpecFlow never pushes them; a
    `--mirror` push would carry `refs/nevo/*`.

## Consequences

- The owner can throw away an agent's unfinished work without losing it, and without bypassing
  SpecFlow's claims.
- Interrupt and Confirm share one crash-safe path; there is no second journal or recovery command.
- The ref is the record of discarded work: listing reads the refs and the snapshot's own message.
- Restore never merges. A file changed on the branch since the discard keeps the work discarded;
  the owner drops it or undoes the change.
- Setting work aside (and the Close blocker it needs) is the next step of #328.
