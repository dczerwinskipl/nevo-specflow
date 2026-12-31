---
id: architecture.runtime.specflow-project-home
type: architecture
title: SpecFlow Project Home and workspace identities
status: current
scope: specflow
areas: [runtime, cli, security]
read_when:
  - resolving Project Home from primary and linked worktrees
  - changing registry, canonical discovery or managed workspace capacity
summary: >
  Project Home identity, local registry authority and canonical Specification binding.
related:
  - architecture.runtime.specflow-engine
  - architecture.runtime.specflow-lifecycle
---

# SpecFlow Project Home and workspace identities

## One local authority

Project Home is the designated primary Git checkout, identified by independent bootstrap
evidence and the verified Git common directory/instance. `.nevo/config.yaml` is committed
project policy; ignored `.nevo/local/` holds workstation-local registry, journals and locks.
A linked checkout MUST resolve the same verified Project Home. A missing, moved, mismatched or
ambiguous home does not authorize silent reinitialization or a substitute registry.

The revisioned local registry contains stable project and primary IDs, explicitly registered
linked checkout identities and `specId -> workspaceId` bindings with generations. Physical root,
Git membership and linked checkout incarnation are independently verified. A similar remote URL,
reused path or branch name is not an equivalent workspace. Primary is not a managed worktree.

## Verification trust model: Git on mutations, disk on reads

Read verification must be fast and must not spawn Git. Verification is split by what an operation does.

| Moment                                                                                                                                   | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                    | Git |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| Engine open (`openSpecFlowEngine`, once per process)                                                                                     | Full resolution: `rev-parse`, `worktree list`, ignore audit of the local namespace, competing-home scan, Git instance sentinel, current workspace membership. Produces the cached `ResolvedProjectHome`.                                                                                                                                                                                                                                    | yes |
| Each read request (overview, workspace, documents, tasks, create-options, registry)                                                      | Cached identity plus disk checks: home marker still carries the same project/instance/common-dir identity, the Git instance sentinel is intact, `realpath(root) === root`, the checkout's `.git` link resolves to the verified common directory (a linked `.git` file must be mirrored by the admin directory's `gitdir` back-link), the linked identity marker matches the registered incarnation, registry revision and primary identity. | no  |
| Each mutation (create with a new-worktree target or with Git enabled, close/integrate, archive, registry writes, control-lock admission) | Full resolution again, ignore-rule audit of the linked identity marker, and the REGISTRY_CONFLICT revision checks.                                                                                                                                                                                                                                                                                                                          | yes |
| Create into an existing workspace of a project with `git.enabled: false`                                                                 | The disk checks of a read, re-run at every admission step (not memoised); no Git is involved in the operation.                                                                                                                                                                                                                                                                                                                              | no  |

Git-enabled reads whose result includes Git facts may run the bounded queries inherent in those
facts, without repeating identity or ignore-rule verification. The workspace list reads one
`worktree list` and one `status` per attached, available checkout. Create options also read one
`for-each-ref`, resolve each offered base and the configured default with `rev-parse`, and inspect
committed `.nevo/config.yaml` with `ls-tree` plus `show` for regular files. Configuration inspection
is shared by refs naming the same commit within one request; the next request inspects again.
For healthy attached workspaces and regular configuration files this is
`2 + workspace count + base-ref count + 1 + 2 × unique base/default commit count` processes, plus at
most three to find the integration branch on the remote when no `git.worktrees.baseRef` is set.
Registry-only, canonical overview, workspace and document reads still start no Git processes,
and Git-disabled reads never run these inherent fact queries either.
The stage of one branch update (`GET /api/specs/{specId}/branch-update/{operationId}/stage`) is read
from its journal alone: a dialog asks it while the update runs, instead of the status with its preview.
The stage of a creation of a pull request (`GET /api/specs/{specId}/change-requests/new/{operationId}/stage`)
is kept in memory only while its request runs; reading it uses neither Git nor the Git host.
The queries of a request [end with its client](ownership-and-lifecycle.md#a-read-ends-with-its-client-an-operation-does-not).

The reads of a branch (`branch-update`, `branch/commits`, `branch/remote`, `change-requests`, and the
Git state at `git`) are such reads. They ask much, so:

- **One read asks each question once** (`git/ask-once.ts`): the same command in the same checkout. What
  it answered is gone when the read ends, when the read itself runs a command that can change the
  repository, such as the fetch of merged commits, and after each wait for the Git host, as somebody can
  switch the branch meanwhile. Refs, HEAD, files and configuration are therefore asked again by every
  read, whoever changed them.
- **What only commit ids decide is kept for the life of the process** (`version-control/git/fixed-answers.ts`):
  whether one commit is an ancestor of another, their merge base, how many commits lie between them, the
  tree of a commit, and that the repository has it. It is kept by the identity of the shared Git
  directory and the full ids, at most 5000 answers, the ones not used for longest dropped first. Never
  kept is that a commit is missing, and that it is there only while its object file or the pack directory
  is the same, as Git removes unused commits. Nothing is kept in a shallow repository, with grafts, with
  `git replace`, or with refs in a reftable; these are files, so a read finds them without Git. A
  comparison of files (`diff`, `merge-tree`) is not kept: attributes and configuration can change it.
  While a fetch unpacks, a commit can be here before its history, and Git then answers from what is there.
  So an answer with an error on stderr is not kept, and one that leaves out the history of a commit
  (`rev-list A ^B`), where Git says nothing, only when that whole history was here before the question.

The same reads exist for a branch by its name, whoever made it, under `/api/repository/branch/…?branch=`.
They start from the commit of `refs/heads/<name>` and never from HEAD, because the branch can be checked
out nowhere, in a worktree SpecFlow does not know, or in the middle of a rebase. They need
`repository.view` at the project, and the uncommitted files `repository.view-worktree` too. They say
nothing of the Specifications of its checkout and never where its folder is.

Push, fast-forward pull, the update from the integration branch and the writes to its pull requests take a branch this way too. They are the
operations of a Specification's branch with another way to find it: the name is resolved again under the
control lock, with the commit the user saw, and a write to files only happens in the main folder or in a
worktree SpecFlow made. A branch that belongs to an active Specification is refused, because its own page
checks what the Specification needs. It belongs to one when SpecFlow has the Specification bound to it or
to its checkout, or when the branch itself added or changed a folder in `specs/active` that is neither
archived on the integration branch nor on another branch. The integration branch, a protected branch and
a name SpecFlow does not take are refused as well. A merge and the end of a draft happen at the host only,
so they are refused only where the page of an active Specification can do them, or while a Close has still
something to do ([ADR 0051](../decisions/0051-repository-of-the-project.md)).

An operation neither takes nor leaves a kept answer: it proves the checkout with Git and asks everything
itself, each time. A changed preview is refused whatever a read saw.

A workflow mutation (a step start, a whole agent start or Continue request from its first check to its Turn, finish, return or abandon, a Task change, together with the
post actions of a finish) proves the Project Home **once per operation**: its first control-lock
admission resolves it with Git, and the rest of the operation reuses those answers instead of
resolving the Project Home again for every Specification lookup. A later lock section of the same
operation (each stage of the finish's manual commit takes the lock) skips that Git check only when
the physical evidence it pins (`home/lock-proof.ts`) is exactly what the operation last proved; any
difference, including the stale proof of a lock retry, discards everything the operation verified
and proves the home with Git again. A checkout's verification (membership, linked identity marker
and its ignore rules) is reused only within one lock section: it is discarded when a section ends
and at every admission, because a checkout can change without changing the pinned home evidence.
Nothing an operation verified outlives it: a continuation it started that runs after the operation
settled (a timer, a stream handler) verifies in full, and a mutation it starts then has its own
scope. While the operation is still running, such work (an agent's claim admitted while its Turn
starts) joins the operation; every lock admission still compares the pinned evidence and verifies
the checkouts again. Work after an agent request's last lock section, such as rendering the brief,
reuses the request's Project Home answers and decides nothing under the lock.

Outside an operation (Create's reservation and planning, a mutation preflight), each Specification
lookup is one verification scope of its own: the registry read, every workspace inspection and the
final registry re-read prove each checkout once and share the Project Home answers, so another linked
checkout costs its own `rev-parse` and identity-marker ignore check, not a full resolution. The
registry file is read afresh each time, so a binding changed during the scan is still refused, and
the next lookup or admission verifies everything again.

Each step of Create's journal runs its checks (the planned Git effect, the target checkout's
membership and identity, the pinned integration destination, the scaffold bytes) as one such scope:
together they prove the repository once. The step's effect (the worktree, the identity marker, the
scaffold, the commit, the registry binding) and its journal transition stay outside the scope, so
every step verifies afresh after the previous step's effect, including on resume or recovery. A
lock admission inside a step's checks (the completed step's journal read) proves the home again. A
Create into an existing workspace with Git disabled keeps the disk checks of a read, not memoised.

Create's admission scans every bound linked checkout (slug and key uniqueness, an unavailable
source refuses). Its Git verification runs **before** the control lock, with the physical evidence
every answer depends on pinned (`specs/admission-evidence.ts`): the checkout's `.git` file and
worktree admin files (`gitdir`, `commondir`, `config.worktree`, `HEAD`, and the `index` by identity,
size and modification time, since a tracked path is never ignored), its `.nevo` directories,
identity marker and every `.gitignore` on the marker's path, the absence of a Project Home marker,
the repository `config` and `info/exclude`, every configuration file Git reports as a source,
include targets (absent ones too) and the global excludes file. Each checkout's own configuration is
listed and pinned unless the Project Home's listing proves it is every checkout's: no `includeIf`
(also from included files), no `extensions.worktreeConfig` or `core.worktree`, and a global excludes
file that is absent, absolute or home-relative (`HOME` as Git resolves it); a configuration path it
cannot resolve (`~user/`, `%(prefix)/`) is not pinned at all. Under the lock the evidence is read
again with filesystem calls and one `git config --list --show-origin` of the Project Home, which also
catches a system or global configuration file created meanwhile; the manifests are listed and the
uniqueness rules applied under the lock as before. Evidence that changed under the lock refuses the
pin before the admission decides anything, and the admission pins again; after two such attempts,
or when pinning itself fails, it verifies every checkout with Git under the lock. A checkout that
could not be pinned (unavailable, or an existing linked target) is verified with Git under the
lock. With every bound checkout pinned, the lock is held for a number of Git processes independent
of the number of Specifications. Not covered by the evidence, as for the Project Home proof: a
replaced Git executable, the Runtime process's own environment and file ownership (Git's
`safe.directory`).

A stale open-time identity can only cause the following on a read, never a write: a deleted or
moved workspace is reported `workspace_unavailable` by the filesystem check; a replaced or
foreign checkout fails the `.git` link or identity-marker check and its read is refused; a repository
re-initialised at the same path fails the Git instance sentinel. A rebound repository, a second
Project Home designation or a weakened ignore rule is NOT detected by reads; it is detected by the
next mutation or by reopening the Engine. Reads in a Git-disabled project answer from the registry
and the filesystem alone, report no branch or dirty state, and `create-options` reports
`newWorktree` as disabled with reason `git-disabled`. The Engine still needs Git once at open to
establish Project Home; a project that is not a Git repository is not supported.

## Project dependencies in a new worktree

A managed linked worktree starts from the tracked Git base. It does not copy ignored directories
such as `node_modules` from another checkout. Create does not run a package installer or a project's
setup/build scripts. Before running tests there, run that project's documented dependency and build
setup inside the new checkout. Automatic environment provisioning is a separate workspace-lifecycle
capability, not an implicit effect of creating a Specification or starting a Session.

## Canonical discovery

A bound Specification is read from the registered verified checkout's
`specs/active/<slug>/specification.yaml` or `specs/archive/<slug>/specification.yaml`.
There is one canonical `specId` per binding. Unsupported legacy manifests, duplicate identities
and redirected source paths fail closed. A bound unavailable checkout stays unavailable rather
than falling back to primary or to an index: its content is not read and every change of it is
refused. It does not take the others with it. The Specs list and the archive answer with every other
Specification and keep the affected one as a row, `unreadable: worktree-missing` (the folder is gone),
`worktree-mismatch` (the folder there is not the registered checkout), `worktree-unreadable` (the
system does not let SpecFlow read it), `manifest-missing` (neither the manifest nor its folder is in the checkout) or
`manifest-invalid` (a `specification.yaml` in it is not valid, a Specification folder has none, or two have the same id). A
checkout is read as a whole, so an invalid manifest holds for every Specification bound to it. In the
primary checkout, where nothing else names an unbound Specification, it fails the whole list. Only a
failure about that one checkout becomes a row: an unreadable registry or a replaced repository fails the
whole list. The list of the Runtime checks the checkouts on disk, without Git. `nevo-specflow specs list`
checks them with Git, and fails when Git does not answer: that is never a mismatch.

Only for such a row the list asks Git, with two processes, for the title, the key and the active or
archived location in the last commit of the registered branch; without a commit, or with Git off, the
row has the branch or the id and stands in the current list. Nothing is repaired or pruned: the registry keeps the binding, also
after `git worktree remove`, until the folder is back.

What brings a checkout back:

- the previous folder in the same place, also instead of one made again with `git worktree add`; its
  `.nevo/local` alone when only that was removed (for example by `git clean -x`);
- after a move, `git worktree move` back, or `git worktree repair <folder>` when it was moved by hand;
- when Git has pruned the worktree meanwhile, `git worktree add` at that path first, then the previous
  folder in its place.

Read projections recheck registry authority and must not claim an atomic multi-file filesystem
snapshot.

A managed linked worktree may contain multiple Specifications, with a **1024 canonical binding**
admission limit. Create counts committed bindings and in-flight Create reservations under the
shared Project Home coordination lock. Finished operations or already bound Specs are not counted
twice. Close pins the complete occupant list with identity and generation evidence.

Only verified registered worktrees participate in this authority model. A list returned by Git
alone does not register a workspace or grant access.

See [Git configuration](../../reference/configuration/specflow-git-worktrees.md) and
[Specification lifecycle](specification-lifecycle.md). The Engine does not supply network-distributed
locks or automatic moved-home repair; managed agent processes are fenced by
[workspace execution claims](workspace-execution-claims.md). Read-only agent Turns hold no claim: a
Close that removes a worktree asks the Runtime that owns the Project Home's Session store
(`.nevo/local/state/sessions/sessions.sqlite`), and any other process reads that store's owner record
and refuses while a live Runtime owns it.
