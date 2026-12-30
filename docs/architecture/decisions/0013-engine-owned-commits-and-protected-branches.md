---
id: adr.0013-engine-owned-commits-and-protected-branches
type: adr
title: Engine-owned scoped commits and protected branches
status: current
date: 2026-10-22
summary: >
  When Git is enabled, Specification Create commits its scaffold through one path-limited Engine
  commit capability that never commits on branches the project protects. Protection comes only from
  committed project configuration (git.commits); with Git disabled none of this applies.
related:
  - architecture.runtime.specflow-lifecycle
  - reference.configuration.specflow-git-worktrees
  - reference.api.specflow-specification-operations
  - engineering.shared.specflow-git-recovery
  - adr.0016-engine-owned-document-commits
  - adr.0018-engine-commit-policy-and-manual-commit
---

# 0013 — Engine-owned scoped commits and protected branches

## Status

Current. It is **amended by** [ADR 0050](0050-close-through-a-pull-request.md): where the archive commit of a Close is made.

## Context

Create wrote the Specification scaffold (`specs/active/<slug>/specification.yaml` and
`overview.md`) and left it untracked. The checkout was dirty because of Nevo itself, and Close,
which requires a clean checkout and already commits its archive with an Engine-owned scoped
commit, refused to proceed until a human committed the scaffold. Teams also need a way to say that
the Engine must never commit on some branches (for example `main` or `release/**`).

## Decision

1. **One commit capability.** The Engine commits its own file changes only through
   `VersionControl.commits` (Engine-internal, not exported), over explicit literal paths, so the
   user's other staged hunks, unstaged edits and untracked files stay exactly as they were.
   **The commit holds the contents that were checked** (owner decision 2026-12-27, point 9). Hooks are disabled (the Engine's empty hooks directory) and signing is off, like the
   archive commit. The commit message carries an operation trailer (`Nevo-Operation: <uuid>`,
   `Nevo-Kind`, `Nevo-Spec`). Callers never stage or commit themselves.
2. **Identity.** The commit author is the user's configured Git identity (`user.name`/`user.email`
   of the repository or global configuration); the committer is the Engine identity
   `Nevo SpecFlow Engine <engine@nevo.invalid>`. When the user's identity is not configured the Engine
   identity is also the author: a missing identity never fails Create. _Revisitable:_ organisations that
   require signed commits or commit-message hooks are bypassed by Engine commits, and a different
   author/committer split, hook execution or signing could be made configurable later.
3. **Create commits its scaffold when `git.enabled` is true.** A journalled `commit-writing` /
   `commit-written` step sits between the manifest and the registry binding, so "the Specification
   exists" always implies a committed scaffold. It commits on the current branch for the current
   folder and existing-workspace targets and on the new branch for a new worktree (one commit on top
   of the base commit). With Git disabled there is no commit, no branch check, no Git process, no
   `commits` field in create-options and no committing progress step.
4. **Protected branches are configuration, not a default.** Nothing is protected unless the committed
   project config says so: `git.commits.protectedBranches` and optionally `git.commits.allowedBranches`
   (glob on the short branch name; `*` does not cross `/`, `**` does, `?`, `[...]`). Protected always
   wins over allowed. The local, machine-specific config cannot set them, and a linked checkout's own
   copy of the config is never consulted. `integrationTargetBranch` is not implicitly protected.
5. **Where the guard runs.** Inside the commit capability (it blocks every Engine commit by
   construction), at Create admission before anything is written, and as advisory information in
   create-options (`selectable:false` with reason `branch-protected` / `branch-not-allowed`, plus
   `newWorktree.branchProtected`). A generated or typed new-worktree branch name that matches a
   protected pattern is refused with `BRANCH_PROTECTED` and never silently renamed.
6. **Failure after files were written.** If the commit cannot be made after the scaffold exists
   (a branch that became protected, a merge started meanwhile, a Git failure), the journal stays at
   `commit-writing` and the operation is recovery-required (`COMMIT_FAILED`); there is no rolled-back
   stage. The operator resumes the same operation (`resumeInterruptedOperation`) after fixing the cause,
   or commits the two scaffold files manually, which resume accepts when they are byte-identical and
   clean. A normal re-submit of the same `operationId` answers `CREATE_RECOVERY_REQUIRED`.
7. **Scope.** The archive commit of a Close is built in the same way (point 9) from the hashes its
   journal pinned, but outside the capability, so the branch guard does not apply to it. Integration
   into a protected target branch is not forbidden. Where the project integrates through pull requests,
   the archive commit is made on the integration branch of the remote, without a checkout, and goes
   there as a pull request ([ADR 0050](0050-close-through-a-pull-request.md)). Previously created untracked
   specifications are not adopted automatically. Specification document operations reuse this
   mechanism and are decided in [ADR 0016](0016-engine-owned-document-commits.md), with the commit policy
   of [ADR 0018](0018-engine-commit-policy-and-manual-commit.md).
8. **Line endings and attributes.** The commit port stores and compares files with `-c core.autocrlf=false -c core.safecrlf=false`, so the user's own conversion
   setting never changes what is committed. `.gitattributes` still apply, exactly as they do for a
   hand `git add`: a `text`/`eol` rule stores LF (or the rule's form) in the blob while the disk keeps
   the pinned bytes. "Pinned bytes" therefore means the working-tree bytes the journal recorded; the
   committed blob is what Git's attributes store for them. The archive commit keeps the user's own
   `core.autocrlf`, like the commits that made the archived files. A scaffold committed by hand
   is accepted when the full file list is committed, `git status` for those paths is clean under
   the same flags, and fresh attribute-aware working-file hashes equal the committed blobs. Status alone
   MUST NOT prove byte identity: Git may reuse index stat data recorded under a different clean-filter policy.
   A hand commit made under the user's `core.autocrlf` that differs from the disk
   under `autocrlf=false` is not byte-identical and stays a recovery. Concretely: CRLF content committed by
   hand under `core.autocrlf=true` WITHOUT a normalising `.gitattributes` rule stores LF, the Engine treats
   the working bytes as authoritative, and resume is refused with `CREATE_RECOVERY_REQUIRED`; with a
   normalising rule (for example `* text=auto eol=lf`) the same hand commit is accepted. Operator remedy: commit the scaffold files again on top with
   `git -c core.autocrlf=false add --renormalize specs` (force re-hashing despite the cached index stat data;
   a follow-up commit, so the working bytes become the committed
   bytes) and finish with `specs recover <operation-id> --confirmed-stopped`; or abandon the operation.
   Do not rewrite the hand commit away once a resume was attempted: the journal then pins that HEAD as
   the commit parent and a reset ends in a permanent `CREATE_RECOVERY_REQUIRED` (history changed).
9. **A commit is made of the checked contents** (`version-control/commits/exact-commit.ts`). Every
   caller names the sha256 of each file, or its deletion. The port:
   - reads each file once and refuses one that differs (`content-changed`). It stores the bytes as Git
     objects and proves each object from them: Git's answer is accepted only when it is the ID of
     those bytes, or of them with CRLF turned into LF. Anything else (a filter, an edit in between) is
     stored again from the checked bytes themselves;
   - builds the tree through a temporary index and makes the commit object. The executable bit comes
     from the file with `core.fileMode`, else from the index, then `HEAD`;
   - checks branch, `HEAD` and unfinished Git operations again, and lets the caller record the ID of
     the commit;
   - puts the committed files in the user's index, then moves the branch with `git update-ref`, only
     from the parent it checked. A commit somebody made meanwhile refuses (`head-changed`), and the
     caller checks everything again on top of it. The port then takes back an index entry only while
     it still holds what the port put there and `HEAD` still has the parent's version of the path.

   A file edited meanwhile is never written: it is an ordinary uncommitted change after the commit.
   The recorded ID has one use: after a stop it tells whether that commit is on the branch of the
   operation. If it is, the operation is complete, whatever the files hold by now. If not, the
   operation starts again from the files with every check, so nothing a person discarded in between
   is committed. The trailers describe a commit in the history; they prove nothing on replay.
   The merge commit of a branch update is made of the reviewed tree and both parents and moves the
   branch in the same way ([ADR 0038](0038-specification-branch-update.md)).

## Known gap: no product path to resume or abandon a stuck Create

The journal-first design (stage `commit-writing`, no rolled-back stage) leaves a crashed Create non terminal. There
is no HTTP or UI action to resume or abandon it; the operator uses `nevo-specflow specs recover <operation-id>
--confirmed-stopped` (Engine `resumeInterruptedCreateOperation`) or removes a journal without effects by hand. The
journal holds slug, branch and workspace capacity until then. See
[Recovering a stuck Create](../../engineering/shared/specification-create-recovery.md#recovering-a-stuck-create-operator-procedure-and-known-gap).

## Consequences

- A Specification cannot be created on a protected branch; "New workspace" remains the way forward
  unless the generated branch name is protected too, in which case the user types another name.
- Scaffold commits appear in history with the user as author and the Engine as committer.
- A checkout is clean after Create, so Close's clean-checkout admission is satisfiable immediately. (Document operations relax this for a bounded, journaled window: [ADR 0016](0016-engine-owned-document-commits.md).)
- The Create journal gains two stages and an optional `commit` block (pinned at reservation when Git is
  enabled; an in-flight journal reserved earlier keeps the old stage graph). The public progress
  vocabulary gains `committing-specification` for Git-enabled projects.
- Hooks and signing policies of a repository do not apply to Engine commits; this is an explicit
  trade-off.
- Close integration publish and archive are not yet covered by the guard.

## Rejected

- **The user commits the scaffold.** The status quo; the checkout stays dirty because of Nevo itself
  and Close refuses to start until someone commits two files Nevo wrote.
- **`git add` plus a plain `git commit`.** It would sweep up whatever else the user has staged; a
  commit of explicit paths leaves the rest of the index and working tree alone.
- **`git commit --only` over the paths.** Git reads the files again, after the Engine checked them: a
  write in between is committed, however short the window is.
- **Finishing from the recorded commit after a stop.** It would commit what a person discarded meanwhile.
- **Protecting `main` (or the integration target) by default.** A silent default would block Create in
  projects that commit straight to `main`; protection is an explicit, committed project decision.
- **Reading protection from local or per-checkout configuration.** A linked checkout or a
  machine-local file could loosen the project's policy; only the committed Project Home config counts.
- **Running repository hooks and signing on Engine commits.** Hooks can fail or mutate the scaffold and
  make replay non-deterministic; the trade-off is stated in the consequences and can be revisited.
- **Renaming a protected generated branch automatically.** The owner would not know where the work
  lives; the Engine refuses with `BRANCH_PROTECTED` and the owner types a name.
- **Rolling the files back when the commit fails.** It would add a stage that can itself fail; the
  journal stays recoverable at `commit-writing` and the same operation is resumed.
