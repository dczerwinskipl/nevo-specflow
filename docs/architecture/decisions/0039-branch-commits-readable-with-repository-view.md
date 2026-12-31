---
id: adr.0039-branch-commits-readable-with-repository-view
type: adr
title: "A Specification's branch commits are readable with project-wide repository.view"
status: current
date: 2026-12-18
scope: specflow
areas: [runtime, workflow, ui]
tags: [authorization, repository-view, commit-changes, changes-viewer, provenance, branch]
summary: >
  The changes reads of a Specification open its agent attempt commits under spec.view, as before,
  and, for a caller with the new capability repository.view at the project scope, every commit in the
  history of the HEAD of the Specification's checkout, of its integration branch or of its counterpart
  on the remote, and every range inside these. Every other commit, whether it exists
  elsewhere or the caller lacks the capability, is the same 404 COMMIT_NOT_FOUND as an unknown sha.
  The content of the uncommitted files of the checkout needs a capability of its own,
  repository.view-worktree, and spec.view on every Specification of the checkout.
related:
  - adr.0029-owner-commit-of-checkout-files
  - adr.0038-specification-branch-update
  - adr.0044-git-remote
  - adr.0051-repository-of-the-project
  - architecture.runtime.authorization
  - reference.configuration.authorization
  - reference.api.specification-documents
  - product.specflow.ui.changes-viewer
  - product.specflow.ui.specification-repository
---

# 0039 — A Specification's branch commits are readable with project-wide repository.view

## Status

Current. Owner decisions of issue #428, step B3 (2026-12-18). It extends the commit changes reads
of #418, which serve only the agent attempt commits a Specification's attempts recorded. It is **extended
by** [ADR 0051](0051-repository-of-the-project.md): the capability also opens the list of all branches
and pull requests of the project, and each branch by its name.

## Context

The Repository screen lists the commits of a Specification's branch (`main..HEAD`), but only an
agent attempt commit could be opened in the Changes viewer: the reads checked the commit's
provenance in the attempts' journals so that a viewer of one Specification could not read other
commits by id. The owner wants every commit of the branch openable, without widening what a
Specification-scoped grant or a viewer can read, and without rebuilding the authorization model.

## Decision

1. **Capability.** A new feature-owned resource `repository` with one capability,
   `repository.view`: may read the project's repository content and history. It is declared in
   `@nevo/specflow-contracts` (`RepositoryCapabilities`), registered by the Runtime's Git feature
   and granted to the built-in `developer` and `admin` roles, never to `viewer`.
2. **Project scope only.** It is checked at the Runtime's project scope `{projectId}`. A
   `{projectId, specId}`, `{specId}` or `{sessionId}` assignment does not cover it (scope coverage
   is directional); a global or `{projectId}` assignment does.
3. **Readability.** A commit is readable through a Specification's changes reads when either:
   - (a) an agent attempt of the Specification or one of its Tasks recorded it (unchanged); or
   - (b) the caller holds `repository.view` at `{projectId}` and the commit is in the history of the
     HEAD of the Specification's checkout (`git merge-base --is-ancestor <sha> HEAD`), of its
     integration branch, or of the branch of the same name on the project's remote, the last two as
     of the last fetch (extended 2026-12-30: the commits a pull or an update brings are opened before
     they are merged).

   For a caller with `repository.view` the Engine checks (b) first, one Git process, and the
   attempts' journals only when it fails. Both routes still require `spec.view` on the
   Specification; `repository.view` alone admits neither.

   The same history is readable through a branch by its name, under `/api/repository/branch`
   (extended 2026-12-31), and there `repository.view` at `{projectId}` is enough. The records of a
   Specification in those commits are files as any other. So a role with project-wide `repository.view`
   and without `spec.view` on a Specification reads the records committed on its branch, also before
   it is merged. A project that grants the two separately has to know this; the built-in roles with
   `repository.view` have both.

4. **No probing.** Every other commit, whether it exists on another branch, is unknown, or the
   caller lacks the capability, is the same `404 COMMIT_NOT_FOUND` with the same body.
5. **First parent.** A merge commit is compared with its first parent, as every commit already is.
6. **Exclusions.** The sensitive file rules and `.nevoignore` of the checkout root hide files of
   these commits exactly as of attempt commits: the same read path, no second one. For a branch by its
   name both the rules of the main folder and those of the branch hold: the ones in its folder, or in
   its last commit when it is checked out nowhere.
7. **UI.** The commit list answers `canViewChanges`, computed by the Runtime (true with
   `repository.view` at `{projectId}`); each entry then offers the shared
   View changes action, and the viewer names the commit by its subject and its Task.
8. **Uncommitted files** (owner decision, 2026-12-30; it replaces the one of 2026-12-29, which put
   them under `repository.view`). What the uncommitted files of a checkout hold is another kind of data
   than the repository: local configuration, test data, secrets, the unfinished work of other people.
   Nobody chose to publish it with a commit. So it has a capability of its own,
   `repository.view-worktree`, granted to the built-in `developer` and `admin`, never to `viewer`.
   - The reads (`/git/worktree/changes` and `/patches`) need `repository.view` and
     `repository.view-worktree`, both at `{projectId}`, and `spec.view` on **every** Specification of the
     checkout. No capability implies another. Without them the reads are a 403: they name no commit, so
     there is nothing to probe.
   - **Shared checkouts.** Several Specifications can work in one checkout, and Git does not say whose a
     changed file is. Whoever may see only one of them must not read the work of the others through it.
     The rule is the one branch changes already have (ADR 0038, point 13): the capability on every
     Specification of the checkout, here `spec.view`. Filtering the files by Specification was not
     chosen, because only some of them have a known owner.
   - **A branch by its name.** The reads under `/api/repository/branch/worktree` follow the same rule. Every
     Specification bound to the folder counts, also when its files or the identity of the checkout were
     deleted there, because the deletion itself shows what the files held. A Specification that was never
     bound here is known only by its files in the folder. When it cannot be read whose
     work is there, the contents are refused and `canViewWorktree` is false.
   - The Git state keeps naming the files and their kinds under `spec.view` alone, as before, and tells
     the client with `canViewWorktree` whether the caller may read what they hold. The rule is in one
     place in the Runtime, which the reads, this flag and the branch update share.
   - The rules of point 6 hide the same files. A hidden file is listed without its patch, as in a
     commit.
   - The reads never write to the repository: no index refresh, no `git add`, no temporary index.
     They use `git status` and `git diff-index` without optional locks; `git diff HEAD` is not
     used, because it rewrites the index.
   - A symbolic link is shown as a link, by its own target. Nothing opens what it points at, inside
     the checkout or outside. The same holds for a linked folder on the way to a file: Git for Windows
     goes through a junction, so such a file is named without its content and line counts.
   - The digest of a file's content in the readiness of a branch update follows the same rules: only
     for a caller these reads admit, and never for a hidden file or one
     that Git pairs with it as renamed or copied, by the rule the list of files uses. When the rules for hidden files cannot be
     read, no file has it, and the readiness is still answered.
   - Two values that everybody with `spec.view` gets cover the content of these files, hidden ones too:
     the `revision` of the Git state and the `reviewFingerprint` of the readiness. A plain hash would let
     them test guesses of a short content, such as a PIN in `.env`. So `revision` is keyed with a random
     value of the server process, and the fingerprint with one in the journal of the update. A restart
     only makes the client read the state again.
   - What is left: both still tell that something changed. An update that was open before the journal had
     that value has a plain fingerprint until it ends.

## Consequences

- Developers and admins open any commit of a Specification's branch; viewers and
  Specification-scoped grants keep the attempt-only rule, so no existing access widens.
- The capability is the hook for later repository reads, which need their own decision on what
  they open. [ADR 0044](0044-git-remote.md) adds `repository.fetch` to the resource, and lists the
  commits to push and to pull under `repository.view`.
- **Branch comparison (#428 B4)** follows the same rule. The range reads
  (`/git/compare/:base/:head/changes` and `/patches`) need `spec.view` and `repository.view` at
  `{projectId}`, with no attempt route; `head` must be a commit that point 3 (b) opens and `base` in
  its history. The reader can then open every commit of the range one by one, so the range shows
  nothing more. A range pinned to a merge base stays readable while either branch moves forward, and
  one inside the branch reads too: after a squash the integration branch does not have the last commit
  of the pull request, and what came after it starts there. Every other range is the same
  `404 COMMIT_NOT_FOUND`, and the same exclusions hide its files. The branch update status answers
  `canCompare` for the Branch status actions.
- A pull request names its range only when both of its commits are here and readable. A read never
  fetches them: without a range the client links to the host.
- The list's flag is page-wide: a viewer sees no View changes in the Branch page's commit list, even
  for an attempt commit it could open from the workflow histories.
