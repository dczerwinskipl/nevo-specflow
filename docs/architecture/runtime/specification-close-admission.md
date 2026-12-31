---
id: architecture.runtime.specification-close-admission
type: architecture
title: Specification and workspace Close admission and refusal semantics
status: current
scope: specflow
areas: [runtime, cli, security]
tags: [specification, close, worktree, workspace, authorization, recovery]
read_when:
  - reviewing Specification Close versus Worktree and Workspace Close
  - explaining Close preview blockers or external merge outcomes
  - changing Git-off Close, local config protection or Session occupancy
summary: >-
  Scope-specific Close admission, Git-off archive-only mode, preview and refusal semantics,
  integration branch candidates, Session occupancy and externally merged worktree disposal.
related:
  - architecture.runtime.specflow-lifecycle
  - reference.api.specflow-specification-operations
  - architecture.runtime.specification-close-through-pull-request
  - architecture.runtime.specification-documents
  - reference.api.sessions
  - reference.configuration.specflow-git-worktrees
---

# Close admission, previews and refusals

The Engine's [Specification lifecycle](specification-lifecycle.md) owns durable journal claims,
proof of integration, compare-and-swap rebind and physical worktree disposal. The HTTP schemas
and errors are generated in [OpenAPI](../../reference/api/openapi.md) from
`@nevo/specflow-contracts/specs`.

## Three distinct intents

1. **Specification Close** archives one Specification; it may integrate a linked branch into
   the target if requested and allowed. An optional `integrateToTargetBranch:false` means
   archive-only, not disposal. It never accepts `finishAfterExternalMerge`. Where the project
   integrates through pull requests it merges nothing here and proposes the archive in
   [a pull request of its own](specification-close-through-pull-request.md).
2. **Worktree Close** closes a linked worktree associated with the Specification. It is
   exclusive when required. `finishAfterExternalMerge:true` is an explicit owner assertion
   that the destination already contains the entire branch's changes. Preview reports the
   selected mode; **only the mutation** proves content equivalence before disposal.
3. **Workspace Close** retires one registered whole linked workspace containing potentially
   **multiple** Specifications. Preview shows **every canonical occupant**; the mutation
   integrates the whole branch and rebinds the group atomically. It requires project-wide
   Git `close-workspace` **and** `integrate` before exposing occupants or journals.
   Spec-scoped integration of a shared checkout is rejected with
   `409 CLOSE_SHARED_WORKTREE`.

Mutating Close requests carry an `operationId` (UUID). A Close that is `completed` or
`cleanup-pending` (merged and bound, with its worktree still on disk) answers 200, and so do
`main-pending` and `cancelled` of a Close through a pull request; an unsettled operation answers 202.
Retry the **same** id and unchanged request; changing the requested mode under that id answers `409 CLOSE_CONFLICT`. An operation inspection is a read-only projection,
never a request to repeat uncertain Git side effects.

A refused Close that had no effect leaves nothing behind: its record is deleted, so its id reads as
`404 CLOSE_NOT_FOUND` and can be used again.

## Continuing a Close

- `GET /api/specs/{specId}/close/pending` names the Close of the Specification that is to be
  finished: one that stopped on its way, one that waits for its pull request, one whose archive is not
  merged, or a closed one whose worktree is still on disk.
- `POST .../close/operations/{operationId}/resume` (and the same below `worktree/close` and
  `workspaces/{workspaceId}/close`) continues it from where it stopped, with the mode it was
  reserved with. Only the decision about the files of the worktree (`files`) can be replaced, until
  the deletion of the folder has begun. After the rebind it does not depend on later commits of the
  target branch.
- A Close through a pull request is [continued by the Runtime](specification-close-through-pull-request.md#who-goes-on-with-it).
  The points below about the archive commit, `mergeState` and `unfinishedMerge` are of a local merge.
- A Specification Close that is refused between its archive commit and the merge ends as
  `requires-resolution` with `reason: "archived-not-merged"`. `resume` answers the same again. A
  Worktree Close with a new operation ID merges the archive, and `pending` names the Close until then.
- When that merge conflicts, the branch of the archived Specification is updated first
  (`/api/specs/{specId}/branch-update`, with the permissions of any branch update). This is possible
  from the archive until the merge, and only in the worktree in which the Close archived it, also when
  that Close was archive-only; any other archived Specification is refused
  `422 BRANCH_UPDATE_UNAVAILABLE`. An update that waits for its conflicts refuses the Worktree Close
  with `git-operation-in-progress`. When the target changed the folder of this Specification, the
  update is refused (`spec-records-changed`), and the person merges the target with Git by hand.
- `mergeState` says whether the local target branch has the commit the Close merges: `pending` or
  `done`, also when it was merged outside SpecFlow and pulled. A squash merge brings another commit, so
  it stays `pending`. The field is absent when the Close merges nothing (archive-only, a primary
  checkout, or Git off) and when Git could not tell. With `done`, what is left is to bind the
  Specifications and remove the worktree.
- `resume` of a Close that stopped around its merge never merges again. It proves that the checkout of
  the target is clean and on the recorded commit, and goes on. Without that proof it is refused
  `503 CLOSE_RECOVERY_REQUIRED`, the Close keeps its claims, and `unfinishedMerge` names the `branch`
  and the `commit`. The person finishes the merge in Git and resumes. A target that already has later
  commits is refused too, although its `mergeState` is `done`. `unfinishedMerge.laterCommits` says so:
  the person keeps those commits on another branch before moving the target back to `commit`.
- Before the merge, any change of the workspace registry, or of the project configuration that names the
  target, refuses the Close. From the merge on, a Close compares only what it uses: the registrations
  of its two checkouts, the bindings of its Specifications, `git.enabled` and the target branch.
- An operation that is read with `files-need-decision` does not have the list of files. A `resume`
  without a decision answers it.
- Both need the permissions of the Close they are about. `pending` also needs the permission to
  close the Specification.
- A new Close of a Specification with one to be finished is refused `409 CLOSE_OPERATION_PENDING`,
  and `heldBy` names the operation. A merged Worktree Close that only has its worktree left does not
  stop a Specification Close.

## Refusals

Every refusal has a `code`, a `reason` and a `message`. `reason` groups the codes by what the person
can do (`repository`, `workflow`, `agent-working`, `changed-meanwhile`, `held-by-operation`,
`operation-pending`, `shared-worktree`, `files-need-decision`, `set-aside-work`,
`documents-pending`, `not-merged`, `not-applicable`, `git-unavailable`, `unavailable`, `recovery`).
`message` is for that person and holds no absolute path; the diagnostic text of an error goes to the
Runtime log, and to the last line of the CLI. The API and the CLI take both from
`describeCloseRefusal` in the Engine, where every code has its text.

## Git off: archive only

- With `git.enabled:false` or no project `git:` block, Specification Close moves
  `specs/active/<slug>` into `specs/archive/<slug>` in its own checkout (primary or linked),
  without Git commit, integration, branch checking or requiring a clean repository.
- An omitted or false `integrateToTargetBranch` archives; `true` is rejected with
  `400 CLOSE_INVALID` **before** the workflow gate. Preview reports
  `integrationRequired:false` and
  `merge:{status:"not-integrated",reason:"git-off",checkout}`; result is
  `outcome:"archived-without-git"`. The archive remains uncommitted.
- The workflow exit gate, active Session Turns, document commits and conflicts still apply.
  Worktree/Workspace Close requires integration via Git and refuses `400 CLOSE_INVALID`
  while Git is off, including previews; archive the Specification instead or turn Git on.
- The mode is pinned in the reserved operation. A changed Git mode/config revision before
  reservation produces `409 CLOSE_CONFLICT`; an unreadable policy is never treated as Git
  off and instead fails closed with `503 GIT_POLICY_INVALID`.
- A stopped archive intent can still be `recovery-required` and retain claims until
  [operator recovery](../../engineering/shared/specflow-git-recovery.md).
  A later Git-enabled Worktree Close can refuse the previously uncommitted archive.

## Previews, document commits and running Sessions

- Previews are read-only; they do not flush the document commit queue. Close mutations first
  flush relevant checkouts, then refuse `409 DOCUMENT_COMMITS_PENDING` if commits still
  need attention, with a typed cause (`commit-pending`, `commit-failed` or
  `commit-uncommitted`). A preview that would otherwise report a dirty checkout due to
  files owned by pending document commits reports that same pending-documents blocker instead
  of instructing a manual Git commit.
- A workflow exit gate that blocks completion returns `409 CLOSE_BLOCKED` with grouped
  blockers (`kind`, `subjectIds`, display-only `message`). Close never silently finishes
  Tasks, invents Session state or retries unknown Git effects.
- A live Session Turn in a linked checkout scheduled for disposal is another
  `CLOSE_BLOCKED` `session-turn-running` blocker. An occupancy read
  exposes this independently of Close planning so the UI can show workflow and Session
  blockers together. No worktree disposal occurs while a Turn owns it; new write Turns are
  refused while Close holds the workspace.
- Every refusal with the reason `agent-working` has that blocker, also a `409 CLOSE_CONFLICT` for a
  Turn that works in the target checkout, which the preview refuses as the Close does. Its
  `subjectIds` are the Sessions the caller may view (`session.view`). The list is empty when only other
  Sessions work there, or when SpecFlow cannot tell which one does or cannot read the Sessions.
- Cross-process and CLI Close must also honor live or unsettled Turn occupancy even if the
  executing process does not own that Session store. A primary checkout does not yield an
  eviction blocker for a Spec-scoped Close that does not remove it.

## Repository preflight and branch discovery

- Ordinary Git preconditions answer `422 CLOSE_PREFLIGHT` with a bounded array of
  `repository` blockers: `uncommitted-changes`, `integration-target-missing`,
  `integration-target-branch`, `git-operation-in-progress`, `branch-detached`, and those of
  [what the branch brings to the target](#what-the-branch-brings-to-the-target).
  The preview and mutation report the same known blockers, never the first one alone.
- For `uncommitted-changes`, the response identifies the **registered workspaceId** holding
  dirty files, the total `count`, the `specificationCount` and up to **10** checkout-relative
  paths with `scope:"specification"|"other"`. Specification paths are under its own active
  folder and are listed first; a destination checkout's paths are always `other`. The
  absolute path is **not** in the refusal and is obtained only via separately authorized
  `GET /api/workspaces`. Specification Close may include its own Task/`.execution` changes
  in the archive commit, but will not absorb/stash/discard foreign repository changes.
- If `git.integrationTargetBranch` is unset, no default such as `main` is guessed. The
  `integration-target-missing` blocker includes at most **50** branch candidates and
  **200** other branches (plus `otherBranchCount`). Candidates represent local refs and
  are ordered by first matching fact: `remote-default` from local
  `refs/remotes/<remote>/HEAD` (no network fetch); `started-from` recorded by Create; or
  `primary-checkout`. A candidate may carry more than one fact. The linked source branch
  and branches matching the Specification branch pattern are excluded from other branches.
  Nothing is written to project config by preview.
- Untracked files outside the Specification's folder do not refuse a Close that removes the
  worktree: they are [decided about](#files-of-the-worktree).
- Merge previews distinguish `integrates` (source, target, commitsAhead) from
  `not-integrated`: `archive-only`, `primary-checkout`,
  `already-merged-externally` or `git-off`. `commitsAhead:0` means nothing to merge;
  Specification Close may still add its archive commit.

## What the branch brings to the target

A Close that merges into the local target compares the branch with it by commits, before it reserves
anything. A Specification Close through a pull request is judged against the remote instead, and names
what is missing in [`notIntegrated`](specification-close-through-pull-request.md#start). The local
comparison refuses for:

- `other-specification-changes`: the branch changes files of a Specification that is not being
  closed. A file the target already has with the same content does not count.
- `project-config-changed`: the branch changes `.nevo/config.yaml`, which has to be merged first.
- `merge-conflict`: the files that conflict. A conflict is found before the archive commit, so
  nothing is archived and no scratch checkout is left.
- `several-merge-bases`: the branch and the target were merged into each other; the target has to be
  merged into the branch again.
- `specification-folder`: the Specification folder cannot be archived, with the `reason` and `path`.
- `target-behind-upstream`: the upstream of the target, as last fetched, already has the changes of
  the branch and the local target does not. Pull the local target: in the Close dialog, with
  `specs branch pull --integration`, or with `git pull` when the Specification is pinned to another
  branch than the project's.
- `ignored-file-in-the-way`: the merge would overwrite files in the checkout of the target that Git
  ignores or was told not to compare. The preview does not look for them: Git refuses the merge, which
  changes nothing, and the Close ends as after any other refusal before its merge.
- `already-merged` (Worktree Close): the target has the changes and not the commits;
  `finishAfterExternalMerge` closes it. A Specification Close is allowed, and its preview says that
  only the archive is new (`contentOnTarget`).
- `merged-through-request` (Worktree and Workspace Close, always alone): the project brings branches
  into the target through pull requests (`git.integration`), so SpecFlow never merges one into the
  local target. The branch is merged at the Git host; once the target has its content, the Close only
  removes the worktree. A Close that was in the middle of its local merge finishes it.

The Engine does not fetch for a Close that merges here. The Close dialog and the CLI do it before the
check, and go on without an answer from the remote after 10 seconds. When the remote was not fetched after an external
merge, or the target later changed the same files, the Close cannot tell that the branch was merged,
and it is an ordinary merge.

## Files of the worktree

A Close that removes a worktree lists what is in it besides unchanged tracked files (`worktree` in
the preview, and with `409 CLOSE_FILES_NEED_DECISION`):

| Group    | Files                                                                                                                                                                    | What happens                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `remove` | Ignored build output (`git.worktrees.buildOutput`), build output in `.nevo/local/scratch/`, the local cache, SpecFlow's own state, an unchanged copy of the local config | Deleted with the worktree                                   |
| `copy`   | The rest of `.nevo/local/`, such as the other scratch files of agents                                                                                                    | Copied to `.nevo/local/closed/<key>/` of the Project Home   |
| `ask`    | Untracked and other ignored files, links, a local config that was changed, tracked files Git is told not to compare                                                      | The person decides: copied below `files/` there, or deleted |

- Git ignores all of `.nevo/local/scratch/`, so build output in it is recognised by its name alone, at any
  depth: a folder `dist` that somebody made by hand is deleted too. It is not copied and does not count
  towards the limits below. A link with such a name is not build output: it is noted like every link. Nor is anything
  below a `.git/` folder, such as a branch `dist` of a clone. The
  list has these paths first. More than 10 are listed by the folder at the top of the scratch folder, with
  their number and the names they match in `buildOutput`; the rest of that folder is copied.
- Build output that appears after the list was shown is deleted without another question, in the scratch
  folder as elsewhere. Only `ask` is compared with what was shown.
- `files` of the Close request holds the decision: `{worktree:"remove", delete, seen}` or
  `{worktree:"keep"}`. Every asked file that `delete` does not name is copied. `seen` is the digest of
  the list that was shown; when the files changed since, the Close asks again. The CLI takes it from
  the person (`--seen`) for every file it deletes.
- A changed tracked file refuses with `uncommitted-changes`.
- A worktree can only be kept (`keepOnly`) when it has more than 200 asked files, when the `copy` group has
  more than 10,000 files (both `too-many-files`) or more than 1 GiB (`too-large`), with another Git
  repository in it, or locked in Git. With `too-many-files`, `mostFilesIn` names the folder with the most of
  these files.
- Copies are proven by their hash and never replace a file: other content gets the start of the
  operation ID in its name. A link is not followed; its target is written to `<name>.link.txt`.
- Sizes are "at least" when they are `partial`: counting stops at 10,000 files.
- `keep` leaves the worktree on disk and ends its registration, so SpecFlow stops managing it.

[Removal of the worktree](specification-worktree-integration.md#removal-of-the-worktree) describes
the steps and `cleanup-pending`.

## Externally merged branches

- `finishAfterExternalMerge:true` is accepted **only** by Worktree Close and its preview
  (query value is literal string `true`, unlike the JSON boolean in the mutation). It
  means the caller asserts the branch was externally merged (for example, a GitHub squash),
  not that a preview already verified it. Mutation compares the complete source branch
  merge-base diff **by content**, including every affected path, with the destination.
  On failure return `409 CLOSE_EXTERNAL_MERGE_MISMATCH` and up to **10** divergent paths;
  on success retire the bound worktree without creating a second merge commit.
- Specification Close refuses the flag at the HTTP schema boundary with 400. The Engine
  additionally refuses bypassing callers with
  `400 CLOSE_EXTERNAL_MERGE_UNSUPPORTED`: this mode cannot prove that the canonical
  Specification ended archived on the destination, so reporting Specification Close success
  would be false.
