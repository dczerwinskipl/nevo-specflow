---
id: adr.0038-specification-branch-update
type: adr
title: 'A Specification branch is updated from its integration branch by a merge the Engine journals and concludes'
status: current
date: 2026-12-16
scope: specflow
areas: [workflow, runtime, cli, ui]
tags: [branch-update, merge, conflicts, resolver, start-point, bridge-commit, recovery, journal]
summary: >
  Update branch merges the local integration branch into the branch of a Specification's checkout
  with `git merge --no-ff --no-commit` and the Engine commits the result; SHAs are preserved and
  nothing is rebased, fetched or pushed. A durable journal (reserved, merge-initiated,
  merged-clean, conflicts, staging, commit-initiated, abort-initiated, completed, aborted,
  recovery-required) is written before every Git effect and recovered only from positive evidence.
  With conflicts the checkout stays in Git's own mid-merge state; Continue stages only the pinned
  conflict set, the paths the owner includes and the conflicts the owner accepts as Git left them,
  under one readiness semantics shared by the Engine, the CLI and the UI. An agent resolves
  conflicts in an ordinary Session Turn bound to the operation, the only Turn the update's claim
  admits. Update from start point merges through a bridge commit the owner consents to.
related:
  - adr.0013-engine-owned-commits-and-protected-branches
  - adr.0026-agent-step-execution
  - adr.0027-locks-released-only-on-positive-evidence
  - adr.0028-agent-executions-scoped-to-their-checkout
  - adr.0037-discarded-work-snapshot
  - adr.0044-git-remote
  - adr.0048-what-the-git-host-merges
  - adr.0051-repository-of-the-project
  - reference.cli.specflow-specification-commands
  - product.specflow.ui.specification-repository
---

# 0038 — A Specification branch is updated from its integration branch by a merge the Engine journals and concludes

## Status

Current. Owner decisions of issue #264 (Q0–Q6 and rounds 2 and 3, 2026-12-16), implemented in
PR #401.

It **amends** ADR 0026: the sentence that SpecFlow has no action that updates a branch no longer
holds; a Specification branch older than the project's definitions is brought up to date with
Update branch.

It is **amended by** [ADR 0044](0044-git-remote.md): the integration branch is the remote's when there is
one, SpecFlow fetches and pushes, and a diverged branch is merged with its own remote counterpart by
this operation. It is also **amended by** [ADR 0048](0048-what-the-git-host-merges.md): an update takes
into account which pull requests of the branch the Git host merged, and a Specification's own records
that came from them do not block it. It is **extended by**
[ADR 0051](0051-repository-of-the-project.md): a branch by its name is updated too, only when the merge is
clean.

## Context

A Specification's branch falls behind its integration branch while the work runs. Until now the
owner merged by hand, outside SpecFlow's claims: an agent could be working in the checkout, a
document commit could be queued, and a conflict left the checkout mid-merge with no way out
through SpecFlow (every Engine commit refuses `MERGE_HEAD` and unmerged paths). When the
integration branch squash-merged the work a Specification started from, Git's merge base offered
hundreds of spurious conflicts, and nothing recorded which commit the branch started from.

SpecFlow's history refers to commit SHAs in many places: attempt commits found by ancestry
(`findByOperation`), snapshot bases of set-aside and discarded work (ADR 0037), Create and Close
evidence and ledger heads. Any update has to keep those SHAs valid.

## Decision

1. **Merge, never rebase.** The Engine runs `git merge --no-ff --no-commit <T>` in the
   Specification's checkout, where T is the **local** integration branch ref, resolved as Close
   resolves it (a pinned destination, else `git.integrationTargetBranch`, else a refusal with the
   local candidates). The merge runs with the user's Git configuration (merge drivers, `autocrlf`)
   and with hooks off. The Engine then commits it under its commit policy (ADR 0013): the owner's
   Git identity as author, the Engine as committer, no hooks or signing, the protected-branch
   guard. Every earlier commit keeps its SHA and the first parent is the old HEAD. Nothing is
   fetched or pushed; the result says to push the branch to update its pull request.
2. **Preconditions are explained before the action.** The preview (a read) and the reservation
   check the same list, each refusal with what, why and what to do: Git on, a registered and
   available checkout on an attached branch that is not the integration branch, no Git operation
   or `index.lock` in progress, a clean checkout, no unsettled execution claim, no open agent
   attempt or held suspension or pending attempt commit, no other unsettled Create, Close,
   document change, manual commit or update of the checkout or branch, an unprotected branch, no
   change of an occupant's own records (`specs/active/<slug>/`, and `specs/archive/<slug>/` of one
   archived in its worktree and not merged) on the incoming side, and HEAD and
   T equal to what the owner saw (`BRANCH_UPDATE_STALE`). The checkout's queued document changes
   are committed first. The preview names the consequences that need confirmation: other
   Specifications sharing the checkout, Project Home changes under `.nevo/` and the workflow runs
   that stop because their definition changed (only runs that do not carry it,
   [ADR 0041](0041-a-run-carries-its-workflow-definition.md)), and stashes whose Restore the update would break.
3. **A durable journal before every Git effect.** One journal per operation
   (`engine/operations/branch-update/<operationId>.json`), its plan pinned at `reserved` (HEAD H,
   T, the base mode, occupants, workspace incarnation). Stages: `reserved`, `merge-initiated`,
   `merged-clean`, `conflicts`, `staging`, `commit-initiated`, `abort-initiated`, and the settled
   `completed` (outcomes `merged`, `concluded-outside`, `up-to-date`), `aborted` (`aborted`,
   `aborted-outside`, `not-started`) and `recovery-required`. Large payloads (the conflict set, the
   included and accepted paths, the kept acceptances) are separate files referenced by digest. The
   journal is a claim source: until it settles it holds the checkout, the branch and its
   Specifications exclusively. The Runtime resumes the Engine-owned stages at startup;
   `conflicts` waits for the owner.
4. **Conflicts stay in Git's own state.** A merge that stops leaves `MERGE_HEAD` and the unmerged
   index, so IDE merge tools work. The journal moves to `conflicts` and pins the conflict set C
   with each path's kind (`content`, `binary`, `delete-modify`, `rename` with its single source
   when Git names one) and a fingerprint of the index entries outside C. A file that Git resolved from
   memory and staged (`rerere.autoupdate`) is in C too: the owner reviews it like the others.
5. **One readiness semantics.** The Engine computes Continue's readiness once
   (`readContinueReadiness`) and the CLI and the UI show it as it is. Per conflict: `open`
   (markers left), `resolved`, `choice-required` (binary, delete/modify and rename conflicts, and
   text files Git wrote no markers into, such as `*.lock -merge` in `.gitattributes`, as Git left
   them: no marker can show them resolved) or `accepted`. Outside C: changes in the
   working tree or the index since the merge, each refusing until included or undone. Plus a
   running Turn, an `index.lock`, the invalid includes and acceptances, and the review
   fingerprint. `ready` means only that the merge can be concluded; whether it was resolved
   correctly is the owner's judgement, confirmed by the review fingerprint, which changes with any
   file or with the include set, and by what the owner was shown (point 6).
6. **Continue stages exactly what the owner chose.** It reconciles first (a merge committed or
   aborted with plain Git is recorded, not continued), checks the readiness, then claims the update
   exclusively by writing `staging` under the lock that admits Turns, before it stages anything.
   It stages C, the paths the owner included explicitly and the conflicts the owner accepted as Git
   left them, with literal pathspecs, never `git add -A`. It requires no unmerged entry, pins the
   tree, and refuses it (`index-changed`) when it differs from the merge's own index outside those
   paths: a file staged in an IDE meanwhile never rides along. Then it writes `commit-initiated`
   and commits. A refusal while staging, or a crash in `staging`,
   hands the update back to `conflicts` for another review; the owner's acceptances are kept
   across it, each with the working file's hash at acceptance, so an accepted file edited later is
   no longer accepted. A conflict without markers is settled either way: kept as Git left it (the
   Branch page's Keep this version or Keep deletion, the CLI's `--accept <path>`), or by staging
   the version to keep with Git.

   **It commits only the content the owner was shown** (owner decision, 2026-12-30). The owner
   confirms a particular version of the content, not the fact that the conflicts are solved, so every
   later change invalidates the confirmation, whoever made it: the owner, an agent, an IDE. The Engine
   enforces it, because a client can show an old diff beside a fresh fingerprint. Continue therefore
   carries `reviewed`: for every conflict and every included file the version named by the list of
   uncommitted files that was shown (the diff itself may be closed, or too large to show), `absent` for a deleted file, `not-shown`, or `unchanged` for a file that is as in the last
   commit, so that the list of the uncommitted files does not name it. The Engine compares each with the bytes in the
   checkout and refuses (`review-stale`, naming the files) one with another content, one that was left
   out and one that is not of the review. `not-shown` is accepted only for a file whose content the
   caller could not be shown: a hidden file, one renamed or copied from it, one behind a linked folder, a
   submodule, or any file for a caller without the rights of [ADR 0039](0039-branch-commits-readable-with-repository-view.md), point 8. The
   Runtime decides that with the function that leaves the content out of the readiness, never the client.
   The fingerprint is checked as well: it covers what `not-shown` cannot. A client confirms with the
   versions of the list it rendered, not with those of the readiness it reads before sending.

   **What is shown, what is confirmed and what is committed are the same.** The page shows the file on
   disk, so Continue stages what Git makes of that file, whatever the index already holds for it.
   `git add` alone does not do this: it keeps the entry of a file with the length and times it was staged
   with, and of one Git was told to overlook (`--assume-unchanged`). The Engine first writes the same
   entries again without their times, and `git add` then reads every file. An entry staged without
   its clean filter is therefore staged again with it. The patches on the page trust the index in the
   same way, so those of staged files are read with a copy of the index prepared like this.

   Before the owner confirms, the Engine runs the same commands on a copy of the index, with the objects
   in a temporary folder, and reads the mode and the object of every file of the review from it. Git
   itself answers, so filters, line ends, the executable bit, links and submodules need no rules here.
   The fingerprint holds the result, and the entries the index has now. After staging, the Engine
   compares the entries the merge commit takes with the confirmed ones and looks at the files once more.
   So a changed executable bit, a moved submodule, a changed filter or line-end setting and an entry
   somebody replaced after the review all refuse. `unchanged` means that the result is the entry of the
   last commit. The repository, its index and the checkout are not written before Continue. The
   configured clean filters run, as they do for `git status` and the diffs of these files; one that
   writes its own files (Git LFS) does so here too. Git is asked only once no marker is left and no agent
   works in the checkout, and for 30 seconds at most, the same as for staging. Without its answer the
   merge is not `ready` and Continue refuses (`staging-failed`). Abort asks nothing of this. A filter that
   gives another result each time can never be confirmed: such a merge is concluded with `git commit`.

   A file taken out of the index alone (`git rm --cached`) is deleted by the merge and stays on disk. It
   is confirmed as `absent`. The list of uncommitted files says the same: the file is a deletion without a
   content or, when the last commit does not have it, a file Git does not know (`untracked`).

   `specs branch status` has no `--include` or `--accept`, so the fingerprint it shows is not the one of
   a merge that needs them: from the CLI such a merge is concluded with `--confirm`.

7. **The merge commit** is `spec(update): merge <integration> into <branch>`, with a body that
   names the conflicts, who resolved them and each accepted conflict with its kind, and trailers
   `Nevo-Action: branch-update`, `Nevo-Spec` (each occupant), `Nevo-Integration`,
   `Nevo-Integration-Commit`, `Nevo-Base`, and when they apply `Nevo-Assumes-Integrated`,
   `Nevo-Conflicts`, `Nevo-Included`, `Nevo-Accepted-As-Is`, and per resolver Session
   `Nevo-Resolver-Session` with `Nevo-Provider` and `Nevo-Model`. History reads the update from
   these commits, so it outlives journal retention. It is made of the pinned tree and both parents,
   the branch moves to it only from H, and the merge then ends with `git merge --quit`: a file
   staged meanwhile stays staged, and a merge the owner finished first is recorded as
   `concluded-outside`. After a stop between the two steps, recovery ends the merge.
8. **Resolve with agent is a Turn bound to the operation.** It is an ordinary Session of the
   Specification (ADR 0026 D11b), with no workflow step, no attempt and no new Session kind. The
   owner chooses a new or existing Session and its agent configuration as everywhere else; the
   operation records that Session as its resolver, and the Runtime sends the resolution brief as
   the Turn's message. The Turn's intent carries `branchUpdateOperationId`. The update's claim
   admits a Turn only when it names this operation, the update waits in `conflicts` and its Session
   is the current resolver; a Session id alone grants nothing. The provider and model are recorded
   on the resolver when the Turn is admitted, never read from the Session's configuration later.
   Every resolver Session is attributed in the commit, not only the last. The agent may edit files
   and run the project's checks under its work mode; it cannot Continue, Abort or Recover: the
   agent broker refuses every `specs branch` command.
9. **Stop agent & abort is a composition.** While the agent works the owner has Stop agent and
   Stop agent & abort. The latter stops the Turn with the Session's own stop, waits for positive
   evidence that the Turn ended and released its claim (ADR 0027), and only then runs the update's
   Abort. Without that evidence it refuses and the merge stays open. While it stops, every other
   change of the update is refused.
10. **Abort** runs `git merge --abort` after `abort-initiated` and verifies HEAD = H and no
    `MERGE_HEAD`. Resolution edits and staged changes need explicit confirmation; untracked files
    are never deleted, and the report lists what was left.
11. **Update from start point is an advanced mode with consent.** SpecFlow does not detect
    squashes. The start commit F is the parent of the Specification's Create commit (found by its
    trailers on the first-parent history), offered only for the checkout the Create made
    (`createdFor`) and only while the branch has not merged the integration branch since it
    started. The preview names, for both bases, the files changed on both sides, and every file of
    F's work whose integration-branch version wins, split into dropped changes and replaced ones.
    The owner confirms that F's work is already in the integration branch, naming F
    (`--confirm-integrated <sha>`). The Engine then writes a bridge commit
    `X = commit-tree(tree(T), parents T, F)` with `Nevo-Assumes-Integrated: <F>`, holds it on the
    private ref `refs/nevo/branch-update/<operationId>` while the update is open, and runs the
    ordinary merge of X, whose merge base is F. After it, T is an ancestor of the branch and the
    next update is a normal one.
12. **Recovery fails closed.** Each stage settles only on the Git evidence it expects (for example,
    `commit-initiated` completes only on a commit on top of H with parents (H, T′) and the pinned
    tree). A merge concluded or aborted with plain Git is recorded as `concluded-outside` or
    `aborted-outside`. Anything else becomes `recovery-required` with the facts. In that state
    Abort is enabled only once Check again (`specs branch recover`) confirms the merge is this
    update's own; `--release` ends tracking without any Git effect once no Git operation is in
    progress, and `--confirmed-stopped` is the owner's confirmation where a stopped process cannot
    be proven.
13. **Access.** Reads need `spec.view`; every change needs `spec.update-branch` on every
    Specification of the checkout. Resolve with agent also needs what a write Turn needs, and Stop
    agent & abort needs `session.manage` on the Session whose Turn it stops.

### Alternatives not chosen

- **Rebase.** It rewrites every commit of the branch, so attempt commits are no longer found by
  ancestry, snapshot bases no longer match (Restore refuses), Create and Close evidence becomes
  unreachable and ledger heads go stale, and a pushed branch needs a force push. Supporting it
  would need a rewrite map applied atomically to journals, refs and manifests, with its own
  recovery: a separate design of its own size and risk.
- **A synthetic workflow step for the resolution.** It would mix the update into every
  configurable workflow and its attempts, holds and results, while the update is an operation on
  the checkout, not a step of the Specification's work.
- **A new Session kind for the resolver.** An ordinary Session with a Turn bound to the operation
  gives isolation and attribution with the existing admission, stop and recovery.
- **A heuristic merge base** (from squash commit messages, PR numbers or content similarity).
  SpecFlow uses recorded facts only; the start point is the one fact it has, and the owner asserts
  the rest.
- **Automatic resolution** of conflicts, including taking one side by rule. The resolution is
  always the owner's or an agent's edit, reviewed by the owner before Continue.

## Consequences

- A Specification branch can be brought up to date without leaving SpecFlow, and every stored SHA
  stays valid.
- The checkout cannot be changed under an update: Turns, attempts, document changes, Close, Create
  and manual commits are refused until it settles, with the resolver's Turn as the only exemption.
- Conflict resolution works the same locally and with an agent; the operation does not change with
  who edits the files.
- Abort, Continue and recovery each settle on positive evidence; nothing is forced from a guess.

### Known limitations

- An agent can still run raw `git` (commit, abort, reset) in the checkout. Reconciliation detects
  the resulting state; it does not prevent it. The brief forbids it, and sandboxing is out of
  scope.
- There is no diff viewer for a conflicted or skipped file. The start-point dialog shows the
  `git diff` command for its skipped files; a viewer is tracked in #418.
- The Repository screen shows no remote pull request state; that is #419.
- A linked worktree registered before `createdFor` was recorded is offered the start point only
  while a completed Create journal (kept 7 days) proves which Specification made it.
- The branch history names the Task and step id recorded for a commit, not the step's title, which
  the commit trailers do not carry.
