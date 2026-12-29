---
id: adr.0029-owner-commit-of-checkout-files
type: adr
title: The owner commits chosen files of a checkout, an agent's failed or taken-over work included
status: current
date: 2026-11-30
scope: specflow
areas: [workflow, runtime, ui]
tags: [manual-commit, git, uncommitted, attempt-commit, take-over]
summary: >
  The owner reads the Git state of a Specification's checkout (branch, base, every uncommitted file
  by kind: saved in SpecFlow, changed outside SpecFlow, a failed or taken-over agent attempt's work,
  and which actions wait) and commits chosen files of it. The commit is the manual commit of ADR
  0018 with what the owner chose, not only ledger paths: the same lease, claims, journal,
  verification and queue rule, a revision precondition, and files saved together committed
  together. A failed attempt commit's hold does not refuse it; the attempt records the commit and is
  released only when none of its work stays uncommitted. Supersedes "a manual commit takes ledger
  paths only" for this commit.
related:
  - adr.0018-engine-commit-policy-and-manual-commit
  - adr.0016-engine-owned-document-commits
  - adr.0026-agent-step-execution
  - adr.0027-locks-released-only-on-positive-evidence
  - reference.api.specification-documents
---

# 0029 — The owner commits chosen files of a checkout

## Status

Current. Owner decisions of PR #169 (dogfood 4b blocker B2, owner review 2026-11-30). It
**extends** ADR 0018 decision 8 and **supersedes**, for the owner's commit of checkout files only,
its rule that a manual commit takes ledger paths only. The ledger commit (`POST .../commit`, the
CLI's `nevo-specflow commit`) is unchanged.

## Context

- Dogfood 4b (B2): work an owner took over from an agent, edits made on disk and a failed attempt
  commit's files could not be committed from the UI. The manual commit took only ledger paths
  (`MANUAL_COMMIT_UNAVAILABLE` `ledger-empty`, `MANUAL_COMMIT_SUBSET_INVALID`), and a failed attempt
  commit held its paths against every commit but its own, so Confirm and Reject waited for a Retry
  that could not succeed while the owner's edit stayed in the file.
- The Engine already knows every fact needed: Git's status and which dirty paths hold its own
  uncommitted writes (the attribution of B3), the holds of waiting attempt commits (D15) and the
  ledger with its operation ids.

## Decision

1. **Git state read** (`GET /api/specs/:specId/git`, spec.view). The Engine reads the
   Specification's checkout: branch, the project's integration target as base, and each uncommitted
   file with its status letter and kind, from the existing facts only (no second status reader):
   - `saved`: the file holds the post-image of SpecFlow's latest uncommitted write;
   - `outside`: anything else dirty;
   - `attempt`: a path a waiting attempt commit (pending or failed) holds, or the uncommitted work
     of a taken-over attempt or of an **open** one (an agent attempt with no outcome yet one of
     whose Turns settled: stopped, its result waits, or a later Turn never started). An attempt's
     uncommitted work has one definition, the one every view shows (`attemptWorkPaths`, amended for
     issue #253): what its Turns wrote (its ledger entries by author, alone or mixed), the dirty set
     recorded when a Turn last settled and the paths its proposal declared, as far as they are dirty
     now, never SpecFlow's own records. Those are named by file (owner decision, PR #271): the
     manifest `specification.yaml`, `.execution/**`, `tasks/index.yaml` and each Task manifest
     `tasks/<id>/task.yaml`; everything else under `tasks/<id>/` (a Task's content and documents,
     those of the Tasks a planning attempt created included) is the agent's work. The same rule
     groups an attempt's changes. A record keeps its own kind (`saved` or `outside`). A held
     attempt's paths come first; an open or taken-over attempt holds nothing.
     `waits` derives what is blocked from the kinds, by the shipped rules: Run with agent waits for a
     file that is not `saved` or for a waiting attempt commit (SpecFlow's own saves never hold it, except
     those of a Confirm or Reject whose commit failed again or left them out, named in `uncommittedDecisions`,
     [ADR 0049](0049-saved-answer-to-an-agents-result.md)),
     Close for any file, Confirm and Reject for a waiting attempt commit of the Specification itself. An
     agent at work does not hold Confirm and Reject: the answer is saved
     ([ADR 0049](0049-saved-answer-to-an-agents-result.md)).
     It also names who has the files (amended for issue #506), in this order: an agent at work or of
     unknown outcome, an attempt commit that failed or is pending, a held suspension, a document commit
     that failed or is pending, the work of an open attempt, files another Specification commits, and
     only then uncommitted files. The agent, the attempt commits and the files are read in that order
     for one answer, so files never show up without the one who takes them. Only a failed attempt
     commit and uncommitted files ask the owner to commit (`OWNER_COMMIT_WAIT_REASONS`).
     Specifications can share the checkout. An agent at work, a held suspension and an attempt commit
     are read for all of it: the files another Specification's attempt holds are its agent's work and
     locked here (`other-owner`). While only they, or files another Specification saved, are in the way,
     the reason is its pending commit, or `other-specification`, which the owner ends there. What a
     **stopped** agent of another Specification left is not told apart: nothing holds it, it reads as
     `outside` and may be committed from here. Files that share an
     operation are one group. `git: off` while Git is disabled. The `revision` identifies the state
     of the files. `head` (the commit of HEAD) and `holder` (an operation of SpecFlow or an agent that
     works in the checkout, by the rule that refuses a push) tell a screen that something changed.
     The agent is the one `waits` names, from the same read. Neither is in the `revision`, so neither
     makes a commit stale.
2. **Owner's commit** (`POST /api/specs/:specId/git/commit`, spec.manage, the capability of the
   ledger commit). The request names checkout paths and the revision. Refusals before anything is
   reserved: another revision (`MANUAL_COMMIT_STALE`), a path that is not uncommitted or is locked
   (another owner's saved file or what another Specification's attempt holds, oversize, a nested
   repository, a pending attempt commit's work, that of a held suspension, a save whose commit failed),
   a split group (`MANUAL_COMMIT_SUBSET_INVALID`), a save still in the queue
   (`MANUAL_COMMIT_UNAVAILABLE`).
   Then it is the manual commit: a saved file goes as its ledger entry, every other file as a
   declared path with its content now (an edit after the read is `MANUAL_COMMIT_CONFLICT` at
   admission or at verification). A saved file edited on disk since is **adopted**: committed as it
   is now, its closure still checked, its stale entry pruned against HEAD after the commit. The
   commit runs under the configured Git identity, the lease, the claims (a Close, a Create or an
   agent Turn refuses it) and the queue rule of ADR 0018; its journal and recovery are the manual
   commit's (ADR 0027).
3. **Linking to a failed attempt.** An in-process proof minted by the owner's commit exempts it
   from the holds of the **failed** attempt commits whose paths it takes (never a pending one, which
   is about to run). Before the commit, each such attempt records the intent (`ownerCommits`,
   `pending`, its paths); after it, the intent is resolved against the manual commit's journal
   (completed: recorded with its sha; failed or never reserved: dropped). When no path the attempt
   commit would take (its ledger entries by author, its dirty declared files) is uncommitted any
   more, its attempt commit is `done` by the owner: the hold is released, Confirm and Reject
   continue, and the history says "Committed by you". A partial commit releases nothing. The same
   settle runs at Runtime startup, so a crash between the commit and the record never loses it. The
   Retry commit and the owner's commit of an attempt never interleave in one process.
4. **UI.** The Repository block (Overview, Task page) is compact whatever the number of files:
   status, Branch, Base, the count, one line only when an action is really blocked, Commit, the pull
   request when known. The line and Commit follow the reason in `waits` alone: no screen decides for
   itself whether a commit is asked for. Commit opens an overlay side panel from the right (full screen below a wide
   screen) with the shared document tree, Select all with "N of M", Find files, the message and
   Commit N files. Finish warns, never refuses, when a chosen artifact is uncommitted, with
   "Commit first". Under the count, one line says whose the files are, only the kinds there are
   ("15 by the agent · 2 saved by SpecFlow"). The take-over dialog lists the attempt's work from this
   Git state (the same files the block counts as the agent's), never from the attempt's own record,
   so it never lists SpecFlow's own records as the agent's work.

## Consequences

- The ledger commit stays the CLI's and the API's way to commit SpecFlow's saves by scope; the
  owner's commit is the UI's way to commit anything uncommitted in a Specification's checkout.
- Discarding an agent's work is not part of this decision (a follow-up with its own safety rules).
- A taken-over or open attempt holds nothing, so its history gains no commit line; its files are
  grouped under it in the Git state only, and the owner commits them once their saves settled. A
  file whose save still waits in the queue is refused (`MANUAL_COMMIT_UNAVAILABLE`,
  `queue-not-empty`) whatever its kind, `saved`, `attempt` or `outside` (amended for issue #259:
  an `attempt` file used to be taken as a declared path while its save still waited). Agent notes
  (`.execution/notes/**`) do not block a start and are taken by owner commits of execution state
  once their Turn holds no attempt commit ([ADR 0031](0031-agent-notes.md)).
