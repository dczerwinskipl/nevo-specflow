---
id: reference.cli.specflow-specification-commands
type: reference
title: Offline Specification CLI commands
status: current
scope: specflow
areas: [cli, runtime]
read_when:
  - using nevo-specflow specs commands
  - checking CLI parity with Engine and HTTP operations
summary: >
  Implemented Engine-backed offline CLI for creation, discovery, Specification archive and
  workspace integration.
related:
  - reference.api.specification-documents
  - adr.0017-definitions-as-project-data
  - reference.cli.nevo-specflow-contract
  - reference.api.specflow-specification-operations
---

# Offline Specification CLI commands

## Available commands

```sh
nevo-specflow specs create --title "Payments" --archetype minimal --json
nevo-specflow specs create --title "Payments" --archetype feature --with behaviour --with ux
nevo-specflow specs create --title "Payments" --archetype minimal --worktree --base-ref HEAD
nevo-specflow specs create --title "Payments" --archetype minimal --worktree --integration-target-workspace-id <uuid>
nevo-specflow specs list --json
nevo-specflow specs validate [<checkout>...] [--json]
nevo-specflow specs resolve <spec-id> --json
nevo-specflow specs close <spec-id> --preview
nevo-specflow specs close <spec-id> --archive-only --yes
nevo-specflow specs close <spec-id> --secured-work <ref>=<sha> --yes
nevo-specflow specs close <spec-id> --resume
nevo-specflow specs worktree close <spec-id> --preview
nevo-specflow specs worktree close <spec-id> --yes
nevo-specflow specs worktree close <spec-id> --finish-after-external-merge --yes
nevo-specflow specs workspace close <workspace-id> --preview
nevo-specflow specs workspace close <workspace-id> --yes
nevo-specflow specs workspace inspect <workspace-id> <operation-id>
nevo-specflow specs close-inspect <operation-id>
nevo-specflow specs close-resume <operation-id> [--copy-files | --delete-file <path>... --seen <digest> | --keep-worktree]
nevo-specflow specs close-recover <operation-id> --preview
nevo-specflow specs close-recover <operation-id> --confirmed-stopped
nevo-specflow specs recover <operation-id> --confirmed-stopped [--confirmed-git-stopped]
nevo-specflow specs branch status <spec-id> [--upstream] [--json]
nevo-specflow specs branch fetch [--json]
nevo-specflow specs branch push <spec-id> [--publish] [--json]
nevo-specflow specs branch pull <spec-id> [--json]
nevo-specflow specs branch pull --integration [--json]
nevo-specflow specs branch update <spec-id> [--upstream | --start-point --confirm-integrated <sha>] [--fingerprint <hash>] [--confirm] [--operation-id <uuid>]
nevo-specflow specs branch continue <spec-id> [--include <path>]... [--accept <path>]... (--fingerprint <hash> | --confirm) [--operation-id <uuid>]
nevo-specflow specs branch abort <spec-id> [--confirm] [--operation-id <uuid>]
nevo-specflow specs branch recover <spec-id> [--release] [--confirmed-stopped] [--operation-id <uuid>]
```

`specs validate` reads the files of every Specification in `specs/active` and `specs/archive` of the
current checkout, or of the given ones, with the Engine's parsers. It changes nothing and uses no Git
for the check. An error is a file the Engine refuses: a damaged `specification.yaml`, Task manifest, run
record or note, or two Specifications with the same id or folder name. It names the file and exits 1.
A warning is something the Engine reads and shows, such as a registered document without a file or a
Task the index does not list; warnings alone exit 0. SpecFlow writes these folders, so a repository
that checks formatting with Prettier can ignore `specs/active/*/` and `specs/archive/*/` and run this
check in CI instead.

`specs branch` updates a Specification's branch from its integration branch (`readBranchUpdateStatus`,
`updateBranch`, `continueBranchUpdate`, `abortBranchUpdate`, `recoverBranchUpdate`). `status` is a
read: it shows the open update or the preview, with the checkout's queued document changes named
(`update` commits them first) and failed document commits as a blocker; blockers
(what, why, what to do), consequences (`--confirm` confirms the ones that need it, including the
workflow runs a Project Home update stops) and the fingerprint. `update` without `--fingerprint`
uses the preview as it is now; `--start-point --confirm-integrated <sha>` merges from the branch's
start point, confirming that the integration branch already contains that start commit. The command
asks no Git host, so it does not know of a squash-merged pull request; the Branch page does. A merge
with conflicts stops: resolve them, then `continue` (`--include` adds a changed path outside the
conflicts; `--confirm` takes the checkout as it is now, `--fingerprint` the reviewed state) or
`abort` (`--confirm` discards resolution edits). A binary, delete/modify or rename conflict, or a
text file Git does not merge (`-merge` in `.gitattributes`), has no markers to show it resolved: keep it as Git left it in the working tree with `--accept <path>`
(repeatable; recorded in the merge commit), or stage the version to keep with Git. `recover` checks the open update again from Git
evidence; `--release` ends a `recovery-required` update without any Git effect, and
`--confirmed-stopped` confirms that the process that ran it has stopped where that cannot be proven. Without `--operation-id` the commands act on the
Specification's open update. An agent never runs `specs branch`: the broker refuses every one.

`specs branch fetch` brings the remote-tracking branches of the project's Git remote up to date (the
remote the integration branch tracks, else `origin`, else the only one). It changes no local branch,
tag or file and never asks for credentials: sign in with Git first. A failed fetch prints its kind
(`unreachable`, `auth`, `timeout`, `other`) with Git's message and exits 1. `status` also shows the
branch and the local integration branch against that remote as of the last fetch, without using the
network (`remoteState` with `--json`). `status` and `update` compare with and merge the integration
branch of the remote as of the last fetch (`origin/main`), else the local one; run `fetch` first to
get the current one. See
[ADR 0044](../../architecture/decisions/0044-git-remote.md).

`specs branch push` sends the branch to the branch of the same name on that remote, never with force.
The first push needs `--publish`: it creates the branch there. It is refused (exit 1) on the
integration branch, on a protected branch, without `git.integrationTargetBranch`, while an agent, a
Close or a branch update holds the checkout, when the remote has commits the branch does not, and when
the remote's push URL names another repository than its fetch URL.
Your `pre-push` hook runs; when it fails, its output is printed and nothing is pushed. A push ends
after 5 minutes, the hook included, and then asks the remote whether it has the commit.

When the branch and the remote's have diverged, `specs branch update <spec-id> --upstream` merges the
remote's branch, as last fetched, into the branch. It is the same update as from the integration
branch, with `status --upstream` as its preview and the same `continue`, `abort` and `recover`. It is
refused when somebody else's commits there change this Specification's own records: merge those with
Git. Commits that a rebase replaced here do not count, and the branch keeps its own version.
Afterwards push the branch. For a diverged branch `status` counts the commits that are not on the
remote's branch of the same name, also when another branch of the remote has them.

`specs branch pull` moves the branch forward to the remote's, and `--integration` the local
integration branch, with the files of the checkout that has it. `--integration` moves only the
project's `git.integrationTargetBranch`, not a branch a Specification is pinned to. A push or pull is
refused (`PUSH_STALE`, `PULL_STALE`, exit 1) when the checkout switches to another branch or commit
while the command starts. A pull never merges: with commits of its
own, uncommitted files, or an agent or another operation in the checkout the branch stays as it is,
and the command says why and exits 0. An interrupted pull can leave `index.lock`, changed files and
new files. When no Git process runs in the checkout, delete the lock (`git rev-parse --git-path
index.lock` prints its path), run `git restore --staged --worktree .` and remove the new files. When the pull changes the Project Home's
`.nevo/`, the Git settings and definitions apply at once; what the Runtime reads at its start, such as
Sessions and authorization, applies after a restart.

`specs recover` resumes an interrupted Create with the intent it recorded.

`specs create` requires `--archetype <id>` (shipped: `minimal`, `feature`, `architecture`, `visual-identity`, `new-product`; there is no default, a missing
option is a usage error naming it). `--with <templateId>` is repeatable (each id once) and selects suggested
documents of the archetype; an unknown archetype or id is `ARCHETYPE_UNKNOWN`. The CLI uses the catalogue of the
installed Engine, so it is current by construction; the output (`--json` or human) lists the created document ids.
Re-running the same `--operation-id` after the catalogue changed may conflict: the archetype version is part of the
operation identity, so a retry after an owner bumped the archetype's `version` is `CREATE_CONFLICT` (known
behaviour, kept on purpose until the identity is reconsidered); finish such an operation with
`specs recover <operation-id>`. The archetypes the CLI can create from are the ones in
`.nevo/definitions` (see [Definitions commands](#definitions-commands)); a project without definitions answers
`DEFINITIONS_MISSING`.

`specs create` additionally accepts `--goal`, `--workspace-id`, `--branch`,
`--operation-id`, `--project-root`, and `--json`. New-worktree-only options require
`--worktree`. The CLI default uses its **verified current checkout** context, whereas an
omitted HTTP Create target means primary; do not conflate these defaults.

Use `--preview` before any destructive Close; mutation requires `--yes`.
Workspace Close takes `workspaceId`, not one of its Specs. Reuse the original
`--operation-id` on retries. Before `specs close`, `specs worktree close` and `specs workspace close`
check the integration branch they fetch from the project's Git remote, unless a fetch was tried in the
last 60 seconds. `specs close --archive-only` merges nothing and does not fetch. When it fails or takes
longer than 10 seconds, they say so and go on with the last fetched state. These commands work offline,
except `specs close` through a pull request, which is refused when it cannot reach the remote or the Git
host. The CLI does **not** call Runtime HTTP and its local OS-account trust is distinct from authenticated HTTP grants.

A Close that removes a worktree with files that are not in Git asks what to do with them
([files of the worktree](../../architecture/runtime/specification-close-admission.md#files-of-the-worktree)).
Without an answer it lists the files, says what is deleted with the worktree, prints the commands that
answer, and changes nothing. That line leaves out nothing in `.nevo/local/scratch/`; it counts much build
output there by folder. `specs close`,
`specs worktree close`, `specs workspace close` and `specs close-resume` take:

- `--copy-files`: copy all listed files to `.nevo/local/closed/` and remove the worktree;
- `--delete-file <path>` with `--seen <digest>`: delete this one and copy the others (repeat
  `--delete-file` for each). `--seen` is the list the decision is about; the printed command has it. When
  the files changed since, nothing is deleted and the new list is printed. A path that is not in the list
  is refused;
- `--keep-worktree`: leave the worktree on disk. SpecFlow stops managing it.

`specs close-resume <operation-id>` continues a Close that stopped. A Close whose worktree could not be
removed prints `Closed. The worktree <name> is still on disk.` with the reason and the commands to try
again or keep it, and exits 0 (`status: "cleanup-pending"` in `--json`).

In a project that merges its branches through pull requests, `specs close` needs the branch of the
Specification to be merged on the remote first, then opens a pull request with nothing but the archive.
The command makes one pass: it goes as far as the Git host allows now, prints the number and the address
of the pull request and what it waits for, and exits 0 (`status: "in-progress"` with `closing` in
`--json`). `specs close` does not start beside a running Runtime with Sessions (below). A Runtime started
after it goes on by itself. Without one, run `specs close <spec-id> --resume` again: it finds the
unfinished Close of the Specification, so it needs no operation ID. `main-pending` in
`--json` means that the Specification is closed and only the local integration branch does not have the
archive yet. A Runtime where people sign in does not go on for the CLI: a person with the right to close
continues it in the UI. The CLI cannot cancel such a Close; the UI and the HTTP API can. A choice about
the files of the worktree counts at the start of the Close and at the removal; in between the command
says that it was not used.
[Close through a pull request](../../architecture/runtime/specification-close-through-pull-request.md) lists
what it can wait for.

A Specification Close that archived the Specification and could not merge its branch prints
`Archived, not merged` and the Worktree Close that merges it (`reason: "archived-not-merged"` in `--json`).
`specs close-resume` does not merge it. When the merge conflicts, run `specs branch update` for the
archived Specification first.

A refused Close prints on stderr what stops it, the files or work it is about, the command to continue
with when there is one, and a last line `Details:` with the code. For a local integration branch that is
out of date the command is `specs branch pull --integration`, or `git pull` for a branch the
Specification is pinned to. `--json` also prints
`{error: {code, reason, message, ...}}` on stdout. The exit code is 1.

`--finish-after-external-merge` on `specs worktree close` (#157) finishes after the branch was
already merged externally (a GitHub squash merge, for example): person-initiated, never inferred, it
proves by content that the destination already has everything the source branch changed, then
finishes without merging again. A mismatch refuses with `CLOSE_EXTERNAL_MERGE_MISMATCH`, naming every
differing or missing path; a retry of the same `--operation-id` that flips the flag is
`CLOSE_CONFLICT`. `specs close` (Specification Close) does not offer this flag at all (owner decision
2026-11-20): Specification Close's contract requires the Specification to end up canonically archived
at the destination, which this mode never proves (it skips merge/integration entirely), so it refuses
the combination explicitly with `CLOSE_EXTERNAL_MERGE_UNSUPPORTED` rather than reporting a false
success. `specs worktree close --finish-after-external-merge` only removes the worktree. In a project that
merges through pull requests, `specs close` proves by itself that the branch was merged.

A Close that removes a linked worktree (Worktree and Workspace Close, `specs close` with integration)
refuses with `CLOSE_BLOCKED` while a running Runtime owns the Project's Session store, because an agent
Session Turn of that Runtime may work in the worktree and the CLI cannot see it. It also refuses when a
stopped Runtime left an unsettled native Turn in that worktree, or when the store's owner cannot be
read. `specs close --preview` and `specs worktree close --preview` ask the same check and refuse the
same way, listing the `session-turn-running` blocker next to any workflow blockers, so the preview
names everything Close would refuse on. Close from the SpecFlow UI instead, or stop the Runtime and run the command again. When the CLI
still reports a running SpecFlow after it was stopped, another program got its process number: start
SpecFlow and stop it again
([Specification lifecycle](../../architecture/runtime/specification-worktree-integration.md#safe-integration-rebind-and-disposal)).

`specs close --preview` prints the plan as JSON, with its merge facts (`merge`: the source branch
merged into the target branch with the commits ahead, or why nothing is merged). When Git is off for
the project (`git.enabled: false`, or no `git:` block in `.nevo/config.yaml`), `specs close` only
archives the Specification in place, without a commit, integration or repository precondition:
the preview's `merge` is `{status: 'not-integrated', reason: 'git-off', checkout}` and, without
`--json`, stderr adds `Without Git (Git is off for this project): the Specification is archived in
place; nothing is committed or merged.` (for a linked worktree also `The archive stays uncommitted
in the linked worktree: commit it there before closing the worktree with Git on.`); the Close
prints `Outcome: archived-without-git` followed by the first line. `specs worktree close` and
`specs workspace close` refuse with `CLOSE_INVALID` while Git is off. A Close with Git off that
stopped after its archive intent is finished with `specs close-recover` (`--preview` reports the
proven state read-only; `--confirmed-stopped` finishes the move and completes the Close), see
[Specification lifecycle](../../architecture/runtime/specification-close-lifecycle.md#close-with-git-off).
When a project that uses Git
names no `git.integrationTargetBranch`, the preview (and `specs worktree close --preview`, `specs
workspace close --preview`) refuses with `CLOSE_PREFLIGHT` and lists the local branches that could
receive the Close on stderr. Each candidate is shown with the facts that make it one: the default
branch of a remote, read from the local `refs/remotes/<remote>/HEAD` without fetching; the branch
this worktree's branch started from; and the branch checked out in the main folder. The other local
branches follow. Nothing is chosen for you and no branch name is assumed. The text depends on the
Specification's checkout. For a linked worktree, closing brings its branch into the chosen branch.
For the main folder, closing archives directly on the chosen branch, with nothing to merge. Set
`git.integrationTargetBranch` in `.nevo/config.yaml`, then preview again. With `--json` the refusal
is also printed on stdout as `{error: {code, reason, message, repository}}`
([Close](../api/specflow-specification-operations.md#close)).
The plan names the set-aside work that blocks the Close (ADR 0037): `setAsideWork` in the `--json`
plan, and without `--json` a stderr line `Blocked: set-aside work of <n> agent attempts. Close never
deletes set-aside work: restore or drop it first.` followed by one line per attempt with its
`workflow work restore` command (a set-aside ref no attempt record names is shown by its ref with
`git log` and `git update-ref -d`). While any exists, `specs close --yes` refuses with
`CLOSE_SET_ASIDE_WORK` and changes nothing; cancelling or abandoning never deletes it.
The plan also names the agents' discarded work a successful Close deletes for good, restore
requested included: `securedWork` in the `--json` plan, and without `--json` a stderr line `Close
deletes the discarded work of <n> agent attempts for good: ...` followed by `Close it with: --secured-work <ref>=<sha> ...`. `specs close --yes` takes
the same `--secured-work <ref>=<sha>` (repeated) and deletes exactly that work; when the work
differs, or there is work and none is confirmed, it refuses with `CLOSE_SECURED_WORK_CHANGED` and
deletes nothing. A preview that cannot read it is refused with `CLOSE_SECURED_WORK_UNREADABLE`.
While the Close is in progress, `workflow work drop` and `workflow work restore` are refused; a
deletion that fails keeps the Close in progress (`CLOSE_SECURED_WORK_DELETION_FAILED`).

Usage errors of nested commands (for example a missing required option of `specs create`) now exit with code **2**
like the top-level ones; they used to end the process with code 1. Operation failures still exit 1.

See `packages/specflow/src/specs/command.ts` for the exact options and operator diagnostics.

## Definitions commands

```sh
nevo-specflow definitions list [--kind <kind>] [--json]
nevo-specflow definitions show <kind>/<id> [--json]
nevo-specflow definitions validate [<folder>...] [--json]
nevo-specflow definitions install [<kind>/<id>...] [--add-missing] [--force] [--dry-run] [--json]
```

All of them accept `--project-root <path>` and work on the definitions of the **Project Home**, also when run from
a linked checkout (which has none of its own). Every human output starts with `Project Home: <path>` and every
JSON object carries `projectHome`, so the folder that was used is always visible. Kinds: `document-type` and
`specification-archetype`.

- `list` prints `<kind>/<id> v<version> - <title>`, the rejected files (`<kind>/<id> - INVALID`) and the problems.
- `show` prints the resolved definition; for a rejected file it prints its problems and fails.
- `validate` runs the loader the Runtime uses, over the project or over the given definitions folders, and fails
  when any problem is an error (warnings alone pass). The problems are those of the Runtime catalogue route.
- `install` copies the shipped defaults. Bare `install` works only while the project has no definitions (any entry
  below a kind folder counts as started); otherwise it refuses and names `<kind>/<id>` and `--add-missing`. A named
  definition brings the definitions it refers to. An existing file that differs is kept unless `--force`. A link, a
  special file or an unreadable kind folder refuses the whole install before anything is written. With Git enabled the
  written files (and any left by an interrupted install) are committed in one Engine commit; a protected or
  not-allowed branch refuses before writing (`BRANCH_PROTECTED`), naming the branch and the ways out: switch to a
  branch Nevo may commit on (for example `git switch -c nevo-specflow/definitions`), install there and merge it, or
  change `git.commits.protectedBranches` / `allowedBranches`; with Git disabled it is a plain write. `--dry-run` prints the plan and
  changes nothing.

Exit codes: `0` success; `1` an operation failure, a refused install, `show` of a missing or rejected definition,
or `validate` finding an error (the output is still printed); `2` a usage error (unknown option, a target that is
not `<kind>/<id>`, targets together with `--add-missing`).

## Document commands

`nevo-specflow specs documents ...` reads and changes the documents of one Specification for external agents and
operators. The commands are thin adapters over the Engine, work offline (no Runtime needed) and resolve the Project
Home like the other `specs` commands (`--project-root <path>` requires a verified root). The write commands take
the same inputs as the HTTP routes of the [documents reference](../api/specification-documents.md): a write names
the revision of what it changes, and an `--operation-id <uuid>` (generated when omitted) makes a retry safe.

| Command                                                                                                                    | Engine function                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `specs documents list <spec-id>`                                                                                           | `readSpecificationDocumentTree`                                                                                                                                                          |
| `specs documents read <spec-id> <document-id>[#<section>] [--task <task-id>]`                                              | `readSpecificationDocument` / `readTaskDocument`; with `#<section>` only that section (`resolveDocumentSection`)                                                                         |
| `specs documents validate <spec-id>`                                                                                       | `readSpecificationDocumentTree` (completeness, issues)                                                                                                                                   |
| `specs documents add <spec-id> (--path <p> [--type <t>] (--content-file <f> \| --stdin) \| --template <id> [--path <p>])`  | `applyDocumentChange` (`create`); `--path` is relative to the Specification folder (the Task folder with `--task`), and a path starting with `specs/` is refused `DOCUMENT_PATH_INVALID` |
| `specs documents folder <spec-id> <path>`                                                                                  | `applyDocumentChange` (`folder`)                                                                                                                                                         |
| `specs documents save <spec-id> <document-id> --expected-revision <r> (--content-file <f> \| --stdin)`                     | `applyDocumentChange` (`save`)                                                                                                                                                           |
| `specs documents rename <spec-id> <name> (--document <id> \| --folder <path>) --expected-revision <r>`                     | `applyDocumentChange` (`rename`)                                                                                                                                                         |
| `specs documents move <spec-id> (--document <id> \| --folder <path>) (--to <folder> \| --to-root) --expected-revision <r>` | `applyDocumentChange` (`move`)                                                                                                                                                           |
| `specs documents delete <spec-id> (--document <id> \| --folder <path>) --expected-revision <r>`                            | `applyDocumentChange` (`delete`)                                                                                                                                                         |
| `specs documents classify <spec-id> <document-id> --type <t> --expected-revision <r>`                                      | `applyDocumentChange` (`classify`)                                                                                                                                                       |
| `specs documents status <operation-id>`                                                                                    | `readDocumentOperationStatus`                                                                                                                                                            |
| `specs documents flush [<spec-id>] [--wait-ms <ms>]`                                                                       | `flushDocumentCommits` / `flushAllDocumentCommits`                                                                                                                                       |
| `specs documents retry <operation-id>`                                                                                     | `retryDocumentCommit`                                                                                                                                                                    |
| `specs documents abandon <operation-id>`                                                                                   | `abandonDocumentCommit`                                                                                                                                                                  |
| `specs documents recover <operation-id> (--resume \| --adopt \| --abandon) [--confirmed-stopped]`                          | `recoverOperation` (a document operation or a manual commit)                                                                                                                             |
| `specs documents resolve <operation-id>`                                                                                   | `resolveLedgerOperation`                                                                                                                                                                 |
| `specs documents recover --confirmed-stopped`                                                                              | `takeOverDocumentQueue`                                                                                                                                                                  |

Every command accepts `--project-root <path>` and `--json`; every write command also accepts `--operation-id`,
`--wait` and `--wait-ms <ms>`.

- **Task scope.** `list`, `read` and every write command (`add`, `folder`, `save`, `rename`, `move`, `delete`,
  `classify`) accept `--task <task-id>` and then act on the documents of that Task of the Specification
  (`readTaskDocuments`, `readTaskDocument`, `applyTaskDocumentChange`); the main document of a Task is `task`
  (`task.md`) and cannot be deleted or renamed. `list --task` prints the Task registry (`registryRevision`, each
  document with the `revision` a save names); `validate` has no Task scope. `read` prints the text (or, with
  `--json`, the document with its revision).
- **Sections.** `read <spec-id> <document-id>#<section>` (also with `--task`) prints only that section: its heading
  line to its last line, subsections included; with `--json` the document's `revision` stays the whole file's and
  `section {id, startLine, endLine}` names the full section id and its lines in the file. Sections are those of
  `docs get <id>#<section>` (the semantic search outline: heading slugs joined by `/`, `~<n>` for a repeated
  sibling, `_top` before the first heading; a leading frontmatter block is not a section). A section resolves by
  its full id, else by its last slug when exactly one section ends in it; otherwise the read fails naming the
  document's sections (not found) or the matching full ids (ambiguous).
- **Revisions.** `--expected-revision` is the `revision` of the document (or of the folder, for a folder
  target) that `list --json` shows. A stale revision is `DOCUMENT_REVISION_CONFLICT`.
- **Templates.** `add --template <id>` renders the template of the Specification's archetype from the project's
  definitions. The path defaults to the template's filename; the type is the template's. The catalogue revision is
  read from the current definitions (`{{goal}}` renders empty: the goal is not stored in the manifest).
- **Acknowledgement and waiting.** A write returns when the Engine acknowledges it, like the HTTP routes:
  files and registry are on disk, the commit is `pending`. `--wait` drains the queue of the Specification's
  checkout first (at most `--wait-ms`, default 30 s) and prints the settled commit. `flush` drains without
  writing; without a Specification it drains every checkout with work.
- **Drain at exit.** A command that queued commits (a write, `retry`, `recover --resume`, and every changing
  `tasks` and `workflow` command and `specs abandon` once the change succeeded, whose execution-state writes
  the queue commits with automatic commits on; a refused change queued nothing and does not drain) calls
  `flushAllDocumentCommits` with the 10 s shutdown deadline before it exits, so a one-shot agent does not leave
  commits behind. What does not finish stays journaled for the next executor and a note goes to stderr; the exit
  code is not affected.
- **Recovery.** `recover` is the only entry for `confirmExecutorStopped`; it has no HTTP route. With an operation id
  it needs exactly one of `--resume`, `--adopt`, `--abandon`; `--confirmed-stopped` asserts that no process of the
  project still runs the document queue (needed where the Engine cannot prove a dead executor, for example
  Windows and macOS). Without an operation id, `recover --confirmed-stopped` is the queue-wide takeover: it clears a
  dead control-lock holder, rolls interrupted writes forward, resumes the manual commits a killed command left holding a
  checkout (`Manual commit <id>: resumed|refused`) and drains every checkout. The same three modes resolve
  a manual commit that needs recovery (see [Manual commit](#manual-commit)); the operation id says which kind it is.
- **Resolve.** `resolve <operation-id>` drops the uncommitted-changes entries of an operation that you dealt with
  by hand: a path that HEAD already holds, or one whose file you edited so that it is no longer the content the
  Engine wrote. An entry whose file still holds the Engine content and differs from HEAD stays listed (it is
  printed as `Still uncommitted:`; commit it with `nevo-specflow commit`); the command exits 1 when nothing could
  be resolved. It never commits and never changes a file.
- **Output.** stdout carries only the result: human lines, or with `--json` one JSON document (`write`
  commands: `operationId`, `specId`, `action`, `documents[{id,path,revision,type?}]`, `removedDocumentIds`, `folders`,
  `commit`, `replayed`; `list`: the document tree plus `specId`; `status`: the operation status of the HTTP
  contract). stderr carries diagnostics, hints and notes.
- **Refusals.** A refusal of the documents layer is printed to stderr as `CODE: message (cause)` followed by
  `Hint: ...` and, with `--json`, stdout also carries `{ "error": { "code", "message", "details"?, "hint"? } }`.
  Hints exist for `SPEC_BUSY` (the `retryAfterMs`, the recover command for `cause: recovery-required`, or the id of the
  manual commit that holds the checkout for `cause: commit-in-progress`),
  `DOCUMENT_COMMITS_PENDING` (flush, retry, abandon; for `commit-uncommitted` `nevo-specflow commit`),
  `DOCUMENT_UNCOMMITTED_LIMIT` (commit the uncommitted changes), `DOCUMENT_RECOVERY_REQUIRED` (recover), the
  `MANUAL_COMMIT_*` codes (see below) and `DOCUMENT_REVISION_CONFLICT`, `CATALOGUE_STALE`, `DEFINITIONS_MISSING`,
  `ARCHETYPE_UNKNOWN`.

Exit codes: `0` success; `1` a refusal of the documents layer, any other operation failure, `validate` finding an
invalid Specification, a `flush` or `--wait` that did not settle, or a refused takeover; `2` a usage error (a
missing or conflicting option, an unknown command, a malformed `--operation-id`).

## Task and workflow commands

`nevo-specflow tasks ...` and `nevo-specflow workflow ...` create and drive the manual execution of a
Specification and of its Tasks, offline, through the same Engine use cases as the Runtime
(`createTask`, `editTask`, `removeTask`, `setTaskStatus`, `inspectExecution`, `inspectActions`,
`startSpecificationExecution`, `startTaskExecution`, `finishStep`, `returnToStep`, and for agent
attempts `readStepContext`, `confirmAgentResult`, `rejectAgentResult`, `retryAgentAttemptCommit`,
`takeOverAgentAttempt`). A Task needs no Specification
run. Every command accepts `--project-root <path>` and `--json`.

| Command                                                                                                                                                                                                                                                                                              | Engine function                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tasks list <spec-id>`                                                                                                                                                                                                                                                                               | `inspectExecution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tasks inspect <spec-id> <task-id>`                                                                                                                                                                                                                                                                  | `inspectExecution`, `inspectActions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tasks create <spec-id> --id <task-id> --title <t> --type <task-type> [--summary <s>] [--depends-on <id>]... [--context <kind:value>]... [--context-file <f>] [--content-file <f> \| --stdin]`                                                                                                       | `createTask`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tasks edit <spec-id> <task-id> --expected-revision <r> [--title <t>] [--summary <s> \| --clear-summary] [--depends-on <id>]... \| --no-dependencies] [context options \| --default-context]`                                                                                                        | `editTask`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `tasks propose-change <spec-id> <task-id> --expected-revision <r> (--content-file <f> \| --stdin) (--reason <text> \| --reason-file <f>)`                                                                                                                                                            | `proposeTaskChange`: only for an agent in its step, about its own Task. It asks the owner and writes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tasks remove <spec-id> <task-id> --expected-revision <r>`                                                                                                                                                                                                                                           | `removeTask`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tasks status <spec-id> <task-id> approve\|hold\|resume\|cancel [--reason <text>]`                                                                                                                                                                                                                   | `setTaskStatus`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workflow actions <spec-id> [--task <task-id>]`                                                                                                                                                                                                                                                      | `inspectActions` (read-only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `workflow context <spec-id> [--task <task-id>]`                                                                                                                                                                                                                                                      | `readStepContext` (read-only): the active attempt's handoff (complete), the prior work (earlier handoffs, the step's previous attempt, what the Task's dependencies delivered, with commits; complete), documents, document types and Task context as references with digests                                                                                                                                                                                                                                                                          |
| `workflow brief <spec-id> [--task <task-id>]`                                                                                                                                                                                                                                                        | `renderCurrentAgentBrief` (read-only; an agent read in its Turn): the full brief of the current Turn of the active agent attempt, every section included, without the owner's messages that Turn carried; the recovery read an incremental brief names. When the Task context changed since the Turn started, the first line says so and the sections reflect the current files. Refused only without an active agent attempt                                                                                                                          |
| `workflow previous <spec-id> [--task <task-id>] [--attempt <agent-attempt-id>] [--before <cursor>]`                                                                                                                                                                                                  | Inside an agent Turn only (a read the Runtime's broker serves, ADR 0036): a page of the conversation of the interrupted attempt this attempt continues, newest first; `--attempt` selects another attempt of that chain, `--before` the next older page. Tool work shows operation names and states only; at most 40 entries or 32 KiB a page and 10 pages per attempt per Turn. Refused for a step whose archetype judges independently (`sessionPolicy` `own` or `fresh`); outside an agent Turn `AGENT_TURN_REQUIRED` (read it in the Session view) |
| `workflow start <spec-id> [--task <task-id> [--expected-workflow-revision <r>]]`                                                                                                                                                                                                                     | `startSpecificationExecution` / `startTaskExecution`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workflow finish <spec-id> [--task <task-id>] --step <id> --attempt <n> [--result <r>] [--feedback <t> \| --feedback-file <f>] [--findings-file <f>] [--artifact <ref>]... [--tasks-file <f>] [--task-decisions-file <f>] [--changed <path>... \| --no-changes] [--work commit\|set-aside\|discard]` | `finishStep`; inside an agent Turn the agent's finish proposal (`--work`, only with a result that escalates: what should happen to the agent's uncommitted work, applied when the transition delegates it, otherwise the owner's default): SpecFlow takes every changed file outside SpecFlow that it did not write, whoever changed it, and lists them in the answer; `--changed` (an explicit list) and `--no-changes` (none) are the strict forms, validated against them                                                                           |
| `workflow reevaluate-wait <spec-id> --step <id> --attempt <n>`                                                                                                                                                                                                                                       | Re-evaluate the wait attempt shown by `workflow actions` after Task records were restored                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workflow confirm <spec-id> [--task <task-id>] --step <id> --attempt <n> --confirms-digest <sha256> [--work commit\|set-aside\|discard [--yes]] [--request-id <uuid>]`                                                                                                                               | Confirm an agent's result that waits for the owner (D17), exactly as `workflow actions` showed it; for a held suspension (ADR 0035) its digest is the one `workflow actions` prints with the suspension, and the agent's work is committed as work in progress, set aside with `--work set-aside`, or discarded with `--work discard --yes` (both recoverable, ADR 0037); without `--work` the agent's proposed disposition applies, else commit                                                                                                       |
| `workflow reject <spec-id> [--task <task-id>] --step <id> --attempt <n> --feedback <text> [--rejects-digest <d>] [--request-id <uuid>]`                                                                                                                                                              | Reject it: the step is ready again with the feedback as its handoff; a held suspension (named by `--rejects-digest`, as `workflow actions` shows it) is refused instead and the same attempt continues (Continue it from the Runtime)                                                                                                                                                                                                                                                                                                                  |
| `workflow withdraw-answer <spec-id> [--task <task-id>] --step <id> --attempt <n> --request-id <uuid>`                                                                                                                                                                                                | Take back a saved Confirm or Reject (ADR 0049) that `workflow actions` shows: the result waits for the owner again. Repeating it is a success; an answer that was applied already is refused, saying how the result was decided                                                                                                                                                                                                                                                                                                                        |
| `workflow return <spec-id> [--task <task-id>] --step <id> [--reason <text>]`                                                                                                                                                                                                                         | `returnToStep`; during an agent Turn that may still run, a return request (`return-requested`)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `workflow findings list <spec-id> [--task <task-id>]`                                                                                                                                                                                                                                                | `listFindings` (read-only): every finding of the run, open ones first, with its answers and how it was closed                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `workflow findings mark-fixed <spec-id> <finding-id> [--task <task-id>] [--note <text>]`                                                                                                                                                                                                             | `answerFinding`: in the step you work on, say that you fixed an open finding of another step; it stays open until that step verifies it                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workflow findings dispute <spec-id> <finding-id> [--task <task-id>] --reason <text>`                                                                                                                                                                                                                | `answerFinding`: in the step you work on, dispute an open finding of another step                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workflow findings clear-answer <spec-id> <finding-id> [--task <task-id>]`                                                                                                                                                                                                                           | `answerFinding`: remove your own saved answer while the attempt is open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workflow findings accept-risk\|reject <spec-id> <finding-id> [--task <task-id>] --reason <text>`                                                                                                                                                                                                    | `decideFinding`: the owner closes an open finding for good outside a finish                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `workflow retry-commit <spec-id> [--task <task-id>] --step <id> --attempt <n>` (aliases `retry-set-aside`, `retry-discard`)                                                                                                                                                                          | `retryAgentAttemptCommit`: the failed or pending commit of a finished agent attempt (as `retry-set-aside` or `retry-discard`, the set-aside or discard of its work that waits before it), or a confirmation's owner commit                                                                                                                                                                                                                                                                                                                             |
| `workflow take-over <spec-id> [--task <task-id>] --step <id> --attempt <n>`                                                                                                                                                                                                                          | `takeOverAgentAttempt`: end the stopped agent attempt `taken-over` and start yours; commits nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workflow interrupt <spec-id> [--task <task-id>] --step <id> --attempt <n> --work none\|commit\|set-aside\|discard [--yes] --interrupts-digest <digest> [--request-id <uuid>]`                                                                                                                       | `interruptAgentAttempt` (ADR 0036): end the agent attempt whose last Turn is settled as `interrupted`; the step rests ready and `--work commit` commits its work as work in progress, `--work set-aside` sets it aside, `--work discard --yes` discards it (both recoverable, ADR 0037). Take `--work` and the digest from `workflow actions`; prints its request id on stderr first                                                                                                                                                                   |
| `workflow work list <spec-id> [--task <task-id>]`                                                                                                                                                                                                                                                    | `listSecuredWork` (ADR 0037): the agents' set-aside and discarded work, newest first, each with its disposition and whether Restore can apply now; one line (`unreadable` with `--json`) when some of it cannot be read                                                                                                                                                                                                                                                                                                                                |
| `workflow work restore <spec-id> [--task <task-id>] --attempt-id <uuid>`                                                                                                                                                                                                                             | `restoreSecuredWork`: set-aside or discarded work comes back at the next agent start of its step, before the agent runs; refused (`WORKFLOW_WORK_RESTORE_REFUSED`, naming the paths) when that would need a merge; with `--task`, only that Task's work is found                                                                                                                                                                                                                                                                                       |
| `workflow work drop <spec-id> [--task <task-id>] --attempt-id <uuid> --yes`                                                                                                                                                                                                                          | `dropSecuredWork`: delete set-aside or discarded work; it cannot be restored any more (with `--task`, only that Task's). The only way set-aside work is deleted; a successful `specs close` deletes the discarded work that is left                                                                                                                                                                                                                                                                                                                    |
| `specs abandon <spec-id> --reason <text> --yes \| --preview`                                                                                                                                                                                                                                         | `abandonSpecification`; `--preview` lists the set-aside and discarded agent work the Specification keeps, which stays recoverable after the abandon, and says when some of it cannot be read (`keptSecuredWorkUnreadable` with `--json`)                                                                                                                                                                                                                                                                                                               |

- **Actor.** The CLI builds the actor itself: the owner `{class: human, actorId: local:<os-user>, trust: local}`,
  used for every write and for `workflow start|finish|return`. No option sets an actor, an executor class or a
  trust level. **`trust: local` is not proof of a human**: a local agent runs under the same OS identity and can
  run the same commands, so the CLI cannot tell it from the owner. Treat the recorded actor as a guardrail for
  cooperating processes, not as a security boundary (see
  [local actors and human gates](../../ideas/specflow-engine/local-actor-and-human-gates.md)).
- **Artifacts of a finish.** `--artifact <ref>` keeps a reference in the step's result. Inside an agent
  Turn, `--artifact <artifact-id>@<version>=<path>[:<type>]` hands an artifact over: SpecFlow writes that version as
  a document of the finish's Specification or Task, and the answer lists the written files. The path is relative to its
  folder; a new document needs the type, and without one the registered document at that path gets the new
  content. The same form with a mistake in it is refused, never kept as a reference. Outside a Turn both are
  refused (`WORKFLOW_INPUT_INVALID`), because an artifact belongs to a Session.
  See [agent step execution](../../architecture/runtime/agent-step-execution.md).
- **Revisions and the pin.** `tasks edit|remove` name the `revision` that `tasks list|inspect --json` shows
  (`WORKFLOW_TASK_REVISION_CONFLICT` otherwise). `workflow actions` shows what a first Task start would pin;
  `--expected-workflow-revision` makes the start refuse (`WORKFLOW_DEFINITION_CHANGED`) when the workflow changed.
  `workflow finish` names the `--step` and `--attempt` it worked on, so a stale caller never finishes a newer
  attempt; repeating the same finish returns the recorded result (`replayed`). Without `--result` the
  finish takes the step's one ordinary result, however many escalating results the step has
  (`workflow actions` prints that line without `--result`); a step with two or more ordinary results, or
  only escalating ones, needs `--result`, and an escalating result is taken only when it is named.
- **Findings** ([model](../../architecture/workflow/workflow-findings.md)). `--findings-file` is one YAML
  or JSON list. An entry is a new finding (`place`, `severity: blocking|minor`, `text`) or the `id` of an
  existing one with exactly one change and its text: `verified`, `rejected` or `still-open` by the step
  that raised it, `addressed` or `disputed` by another step, `risk-accepted` by the owner only. An entry
  that does not hold refuses the finish and is named. A result that passes the judged work is refused
  (`WORKFLOW_FINDINGS_OPEN`) while a blocking finding of the step is open. `accept-risk` and `reject`
  work while the run has not ended and no agent Turn runs; a finding that is closed already is
  `WORKFLOW_FINDING_STATE_INVALID`.
- **Confirm and Reject.** `workflow actions` shows a waiting agent result with its
  `--confirms-digest`; `workflow confirm` applies exactly that (`WORKFLOW_CONFIRMATION_CHANGED` when a
  draft changed since: read the actions again; with Git on, `workflow confirm` and `workflow reject`
  are both `WORKFLOW_ATTEMPT_COMMIT_REQUIRED` while the agent's attempt commit has not run or failed,
  and `workflow actions` prints one line for both with the `retry-commit` action: run
  `workflow retry-commit` first, also for a commit an interruption left pending). Both print their request id on stderr before they run;
  after an interruption, repeat with `--request-id <uuid>` to replay (a confirm's commit runs again), or
  run `workflow retry-commit --step <id> --attempt <n>` for a confirmed attempt.
  While an agent works in the checkout, both are saved instead of applied
  ([ADR 0049](../../architecture/decisions/0049-saved-answer-to-an-agents-result.md)): the command prints
  `Saved: ...` with what the answer waits for, the Runtime applies it after that agent and before the
  next one starts, and `workflow withdraw-answer` takes it back until then and prints a Reject's feedback
  once more. While the workflow cannot be read, a merge with conflicts for example, nothing is withdrawn and the
  message says what to do. A second, different answer is
  refused with `WORKFLOW_ANSWER_SAVED`.
- **Agent attempts.** An agent step is started, continued and stopped from the UI or HTTP
  (`.../workflow/agent-execution`), not from the CLI. The owner's CLI commands for it are
  `workflow take-over` (once the agent's process is proven ended; while it may still run
  `WORKFLOW_SPECIFICATION_BUSY`), `workflow interrupt` (the same precondition; the next attempt
  continues the step in a new Session), `workflow retry-commit` (the remedy Close and `workflow actions`
  name for an attempt whose commit failed or stays pending), `workflow return` (while the agent's Turn may still run
  it records the request and prints `Return requested: ...`; the step returns once the agent's
  process is proven stopped, and the offline CLI stops nothing, so stop the Turn from the UI) and
  `workflow confirm|reject|withdraw-answer`. Run offline while an agent Turn holds the project, every other write
  command is refused with `WORKFLOW_SPECIFICATION_BUSY` (`agent-turn`, naming the Session).
- **Inside an agent Turn** (`NEVO_AGENT_CAPABILITY` set by the Runtime): every command is placed
  before it runs (`packages/specflow/src/agent-broker/routing.ts`, table `AGENT_COMMANDS` of
  `@nevo/specflow-contracts/documents`). Reads (`specs list`, `specs documents list|read|validate|status`,
  `tasks list|inspect`, `workflow actions|context|findings list`, `project inspect`, `definitions list|show|validate`,
  `commit status`, `docs list|get|find|context|search`) run locally and never open the Engine for
  writing. `docs check` runs without options; `docs check --write` only in an agent attempt that ends with a
  finish, which commits the regenerated index. Brokered writes (`specs documents add|save|classify`, `tasks create|edit|remove`,
  `workflow finish`) are sent to the Runtime's agent broker, which admits only the Turn's scope;
  so is the one brokered read, `workflow previous`, which only the Runtime can serve;
  the request id of a document write is `--operation-id` when given, else (and for Task drafts and the
  finish) derived from the command, so a repeat replays.
  Every other command is refused with `AGENT_SCOPE_REFUSED` before an Engine is opened, the owner
  commands included (`workflow start|return|confirm|reject|withdraw-answer|retry-commit|take-over|interrupt|reevaluate-wait`,
  `workflow findings accept-risk|reject|mark-fixed|dispute|clear-answer`,
  `tasks status`, `specs close|abandon|create`, `commit`, `definitions install`). An agent's
  `tasks edit|remove` and `specs documents add|save|classify --task <id>` change only the draft
  Tasks its producing step drafted (in any attempt); an approved or started Task is refused with the
  remedy (a `cancelled` task decision in the finish, which the owner confirms). A broker
  refusal prints `CODE: message` (`AGENT_*` codes, or the Engine's own) and exits 1; see
  [agent step execution](../../architecture/runtime/agent-step-execution.md#broker).
- **Context.** `--context <kind:value>` (repeatable) adds a required entry; kinds are `task-doc`, `spec-doc`,
  `project-doc` (document ids), `path` and `instructions` (the text). A document kind may name one section of the
  document: `spec-doc:architecture#policy-resolution`, `task-doc:task#acceptance`, `project-doc:<id>#<section>`
  (`section:` in a context file; never on `path`). `--context-file <path>` reads a YAML or JSON
  list in the shape of the `context` of `task.yaml` (optional entries, notes); its entries come first. On `edit`,
  context options replace the whole list and `--default-context` restores the default. A list need not name
  `task.md`: the Engine always reads the whole `task.md` first and required, as the Task's scope, outside the list's budget of 50 other entries. The Engine checks that
  every entry resolves; a `project-doc` entry resolves to an active document of the project documentation
  (a deprecated or superseded one does not). A section resolves by its full id (as `docs get <id>#<section>`
  shows it), else by its last slug when exactly one section ends in it; otherwise the refusal says
  `section-not-found` (listing the document's sections) or `section-ambiguous` (listing the matching full ids). The prefix `artifact:` marks a reference as a **process artifact**
  that another step or Task produces (`--context artifact:task-doc:findings`, `artifact: true` in a context
  file; not for `instructions`): it is accepted while missing and shown as awaited, and a required one still
  refuses a start until it exists (the refusal lists it as `awaited artifact`). Context is what the Task needs
  before it starts: a required `artifact:task-doc:` entry (the Task's own output) is refused (`invalid context
... (required-own-artifact)`, with a hint to use an exit gate on the producing step and an entry gate on the
  consuming step); mark it optional or use gates.
- **Step names.** Steps are printed as `Title (id)`; the id is what `--step` takes.
- **Producing Tasks.** `workflow start` of a step that produces Tasks prints `Finish needs: --tasks-file <path>`
  with the rule of that finish (the step context's `finish.tasks.rule`): the file lists every draft Task of the
  step, not only the changed ones; an unlisted draft is cancelled. A later attempt, for example after a review
  sends the step back, lists them all again.
- **Gates.** `workflow actions` prints the gates of each finish transition and the entry gates of the next step
  as `[x]`/`[ ] gate <id>: <label>, <document type> in <Task|Specification> (<why>)`. A start or finish that a
  gate refuses (`WORKFLOW_GATE_UNSATISFIED`) prints the unsatisfied gates the same way; `--json` adds
  `error.gate {phase, step, gates}`. A `notes` gate prints as `[ ] gate <id>: <label> (<n> open: <note ids>; see
notes list --status open [--specification])`, and its refusal names the notes with the `notes resolve`,
  `notes reject` and (scope `specification`) `notes edit --target-task` commands that settle them. `notes list` and
  `notes read` show a note whose Task was removed, cancelled or finished as about the Specification, naming the
  Task it was recorded about; `notes add --target-task` refuses a cancelled Task.
- **Open Tasks.** A Specification finish into `terminal completed` while Tasks are open is refused
  (`WORKFLOW_TASKS_OPEN`) and prints `open task <id>: <cause>` for each, with a hint to finish or cancel
  them (or abandon); `--json` adds `error.openTasks [{taskId, cause}]`. `workflow actions` shows such a
  transition as `unavailable: tasks-open`.
- **Undecided Tasks.** A finish or Confirm that enters a wait step while a Task is a draft or escalated is
  refused (`WORKFLOW_TASKS_UNDECIDED`). `workflow actions` shows such a transition as `unavailable:
tasks-undecided`, with `undecided task <id>: <cause> (<what decides it>)` for each and whether the finish may
  carry the decisions (`--task-decisions-file`). A Confirm whose Task decisions no longer apply is printed as
  `Unavailable`, with `conflicting decision <id>: <current> → <proposed> (<why>)` for each.
- **Who acts and why not.** `workflow actions` starts with who takes the listed actions. Inside an agent Turn it
  says that the owner does, and what the agent may do itself: propose the result of its own attempt and, in a
  Specification step, Task decisions. Actions that are not available are printed as `unavailable` with the reason
  and, where there is one, what to do first.
- **Planned and postponed notes.**
  - `notes plan <spec-id> <note-id...> --task <task-id>... [--reason <text>]` gives open notes to the Tasks (1 to
    10, `--task` repeated): the agent of each Task resolves its part, and the last one closes the note. A note
    resolved `task-created` or `task-updated` is planned in its Task too. The end of a Task never closes a note: when
    a planned Task is removed, cancelled or ends without a statement about it, the note needs the owner again.
  - An agent whose result completes its Task first says what happened to every open note given to that Task before
    the attempt started: `notes resolve` when it is done, or `notes edit <spec-id> <note-id> --specification --reason
<why>` when it is not (`notes reopen --reason` for a note resolved into the Task or a decision request). Without it
    the finish is refused `WORKFLOW_NOTES_UNACCOUNTED`, naming each note with both commands. Each statement
    needs its text: how it was done (for a decision request what was decided, and why), or why it was not. A note given to the Task
    later is only named in the answer. `notes list <spec-id> --target-task <task-id>` lists the Task's notes. A person
    who finishes a Task is asked nothing.
  - Unless the workflow allows open notes (`openNotesAtCompletion: allow`), every open note nobody accounted for,
    one postponed without `--outside` too, holds the completion of the Specification. `workflow actions` shows the transition as `unavailable: notes-open` with
    `open note <note-id>: "<title>"` lines, and the finish is refused `WORKFLOW_NOTES_OPEN` with the same lines;
    `--json` adds `error.openNotes [{noteId, title}]`. `notes resolve` and `notes reject` settle a note; the owner
    can also use `notes plan` or `notes postpone --outside`. When the workflow allows open notes, the finish goes through, the notes stay open, and the CLI prints
    `Notes left open: <n>` (`openNotesLeft` in `--json`). An open decision request always holds the completion.
  - A note file that cannot be read is named by `notes list` (`Cannot read <path>: <why>`; `unreadable` in `--json`),
    whatever the filter, and the other notes are listed. So is a change that names a
    missing earlier change (restore the missing file from Git or from the checkout where it was made; if it cannot be recovered, the history of the note needs a manual repair), and
    every change of a note whose changes follow each other in a circle. It stops no Task, but the completion of the
    Specification (`WORKFLOW_STATE_CORRUPT`, `unavailable: notes-unreadable` in `workflow actions`) and a `notes` gate
    (`cannot read <path>`) wait until the file is restored or corrected.
  - `notes postpone <spec-id> <note-id...> [--outside] [--reason <text> | --reason-file <file>]` puts open notes off.
    Without `--outside` they stay open and come back once every Task of the Specification ended (refused when no Task
    has work left, and while open notes hold the completion, because the note would come back at once); with it they get the status `outside`, nothing waits for them, and the reason is required.
  - Both take up to 100 notes, make one commit, and are the owner's only (refused inside an agent Turn). A note that
    cannot be changed, for example a decision request, is refused alone with its reason on stderr; the others are
    changed, and the exit code is 1. `--request-id <id>` makes the same command again the same change.
  - `notes edit <spec-id> <note-id> --specification` brings a planned or postponed note back; `notes reopen` with a
    reason does it for one `outside`, or resolved into a Task that still works.
  - `notes list --view attention` lists the open notes that need the owner (`state.attention` in `--json` says why),
    `--view planned` the other open ones. The last line of `notes list` counts both. An ended Specification has
    neither: the notes it left open are only `open`.
- **Decision requests (#328 S2,
  [ADR 0034](../../architecture/decisions/0034-decision-requests-are-escalated-agent-notes.md)).**
  - `notes add <spec-id> --kind <issue|idea> --title <text> (--body <text> | --body-file <file>) --decision
(--recommend <text> --because <text>
[--recommend-return <step>] | --no-recommendation)` records a decision request about the whole Specification (no `--target-task`).
    Inside an agent Turn the Turn records it with what the agent would decide and why, or that it recommends
    nothing (a recommended checkpoint must be one of `workflow actions`' `decisions.returns`); outside one the
    owner records it (no recommendation), and `--request-id <uuid>` makes
    the same command again the same note. Without `--decision`, outside a Turn, the owner adds an ordinary note.
  - `notes escalate <spec-id> <note-id> (--reason <text> | --reason-file <file>) (--recommend <text> --because <text>
[--recommend-return <step>] | --no-recommendation) [--decision <decision-id>]` turns an
    open ordinary note into a decision request (an agent with a recommendation, or the owner without one). An agent of the
    Specification also gives a request the owner decided back with it: the reason says why and `--decision` names the
    decision (refused when it was replaced). The request waits for the owner again, and the earlier decision is no longer in force.
  - `notes decide <spec-id> <note-id> ((--instruction <text> | --instruction-file <file>) [--return <step>]
| --answer (recommendation | delegated) --request <request-id>) [--request-id <uuid>]` is the owner's decision on a decision request, or on an open ordinary note, which becomes
    one about the whole Specification; with `--return` the Specification returns to that checkpoint in the
    same change, with the decision as the return's feedback. `--answer recommendation` accepts what the agent
    recommends, text and return as they are; `--answer delegated` leaves the decision to the agent that carries it
    out. Both name the request answered (`Request:` in `notes read`) and are refused when a newer one replaced it. Refused inside an agent Turn; refused
    `WORKFLOW_POSITION_INVALID` while a result awaits confirmation or the active attempt is an agent's, and
    `WORKFLOW_SPECIFICATION_BUSY` while an agent Turn holds the checkout.
  - `notes resolve ... --decision <decision-id>` names the owner's decision a resolution carries out (required for an
    agent, refused for a replaced or conflicting decision). An agent cannot resolve, reject or retarget a request that
    waits for the owner (`WORKFLOW_OWNER_DECISION_REQUIRED`). The agent of a Task a request was resolved into
    answers it (`notes resolve --as implemented|already-addressed --reason <what was decided, and why>`) or gives it
    back to the owner (`notes reopen --reason <why>`); it never passes it on, for example into another Task. Every
    other agent, a Session or a Specification attempt too, is refused `WORKFLOW_OWNER_DECISION_REQUIRED`.
  - `notes list --decision [awaiting-owner|awaiting-execution|any]` lists the open decision requests (`any`, the
    default, lists both phases); a plain `notes list` adds a `Decision requests: <n> wait for the owner, <n> decided and
not carried out.` line when there are any; `notes read` prints the
    phase, the request with its id, what is to be decided, the recommendation, the decision in force with its id and
    route, who carries it out, and History. The CLI does not know automation: where no step carries a decision out
    it names the owner.
  - `workflow actions` prints `Decision checkpoints:` (`decisions.returns`) and `A decision made now is
carried out by:` (the step, or the owner), and a transition to `completed` while requests are open as `unavailable:
decisions-open` with `open decision request <note-id>: <phase> "<title>"` lines. Such a finish is refused
    `WORKFLOW_DECISIONS_OPEN` with the same lines and a hint; `--json` adds `error.openDecisions [{noteId, title,
phase}]`.
- **Task text.** `tasks create` takes the first text of `task.md` from `--content-file` or `--stdin`. Later
  changes and extra Task documents use `specs documents ... --task <task-id>`.
- **Specification exit.** `workflow actions <spec-id>` also prints whether `Close` and `Abandon` are available and,
  when not, the groups that hold them (`held by <kind> (<ids>): <message>`). `specs abandon` ends the
  Specification without realizing it: every unfinished Specification and Task run ends as abandoned (actor and
  reason recorded) and every Task that is not cancelled is cancelled. It is final, needs `--yes` and a reason, and
  is not a bypass of `specs close`: pending writes, broken Tasks and other operations on the Specification refuse
  it (`WORKFLOW_EXIT_BLOCKED`, with the blockers listed on stderr and, with `--json`, in `error.blockers`).
  A retry with the same reason returns the same result. Archive afterwards with `specs close`.
- **Output and exit codes.** stdout carries the result (human lines, or one JSON document with `--json`);
  stderr carries diagnostics. A workflow refusal is printed as `CODE: message` followed by `Hint: ...` where one
  helps and, with `--json`, stdout also carries `{ "error": { code, message, blockers?, hint? } }`. Exit codes: `0` success;
  `1` a refusal or another failure; `2` a usage error.

## Manual commit

[ADR 0018](../../architecture/decisions/0018-engine-commit-policy-and-manual-commit.md): with auto-commit off (or
after `abandon`) the Engine leaves its edits uncommitted and records them in a ledger. `nevo-specflow commit` commits
exactly those paths with your message, through the same commit port, lease and claims as the commit queue, and never
anything else (it is not `git commit -a`). The HTTP route is `POST /api/specs/:specId/commit`
([documents reference](../api/specification-documents.md#write-and-observe-commits)); the
`definitions` scope is the command line's alone.

```sh
nevo-specflow commit status --spec payments
nevo-specflow commit --spec payments -m "Update the payment notes" -m "They match the review."
nevo-specflow commit --spec payments --path specs/active/payments/notes.md --path specs/active/payments/specification.yaml
nevo-specflow commit --scope definitions
nevo-specflow commit --scope all --spec payments --json
```

| Command                                                                                                                                                                             | Engine function        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `commit [--scope specification\|definitions\|all] [--spec <slug\|id>] [-m <text>]... [--path <p>]... [--ledger-revision <r>] [--operation-id <uuid>] [--project-root <p>] [--json]` | `manualCommit`         |
| `commit status [--scope ...] [--spec <slug\|id>] [--project-root <p>] [--json]`                                                                                                     | `readUncommittedScope` |

- **Scope.** `--spec` names a Specification by slug or UUID; with it the scope is `specification`. `--scope all` covers
  every ledger owner of the checkout of `--spec` (or of the project without it), definitions included.
  `--scope definitions` commits the definitions of the Project Home that an interrupted `definitions install` left.
  Without `--spec` and `--scope` the command is a usage error.
- **Message.** `-m` is repeatable (each is a paragraph, like Git). The first line is 1 to 100 characters, the whole
  body at most 2000, and a NUL is refused; other control characters are removed and any line that looks like an Engine
  trailer (`Nevo-...:`) is quoted with `> `. Without `-m` the Engine writes `spec(docs): manual commit <slug>` or
  `definitions: manual commit`. The Engine appends its own trailers (`Nevo-Operation`, `Nevo-Kind: manual-commit`,
  `Nevo-Action: manual-commit`, `Nevo-Scope`, and `Nevo-Spec` / `Nevo-Documents` where they apply).
- **Subset.** `--path` commits only the listed paths; the subset must be closed under shared operations (a file and the
  registry change of the operation that wrote it travel together) or the command refuses with the closure it needs.
  Once a path forgot its oldest operations (the ledger keeps the newest 50 per path), only the whole scope commits: a
  subset is refused `MANUAL_COMMIT_SUBSET_INVALID` (cause `closure-unprovable`), naming the paths and the command that
  commits the whole scope. `--ledger-revision` refuses unless the list is still the one you read (`commit status` prints it).
- **Workflow commits.** With automatic commits off, `workflow finish`, `return`, `confirm`, `reject` and `retry-commit`
  of a confirmed attempt commit only their own workflow changes; the changes of other operations (Task create, edit,
  remove and status changes, a take-over) stay for this command. Their output says what stayed behind: a line
  starting `Kept uncommitted:` names a shared file (the Task index, the Specification run record) that holds changes
  that are not this change's own or whose other files are not committed yet, a line starting `Nothing of this change
committed:` earlier changes that cannot be separated from it, and a line starting `No commit made now:` a change
  that was already recorded earlier (a repeated request); all point to the Branch page or this command.
- **Safety.** A listed path that was edited after the Engine wrote it, or a checkout on another branch than the one
  the changes were made on, refuses the whole request (`MANUAL_COMMIT_CONFLICT`); a protected branch is
  `BRANCH_PROTECTED`; while document commits of the scope are pending, failed or need recovery the command is
  unavailable (`MANUAL_COMMIT_UNAVAILABLE`, flush, retry or abandon them first). An operation id makes a retry safe:
  the same id and request answer the stored result.
- **Output.** stdout carries only the result: `Committed <sha12> (<n> files)`, the files and `Remaining uncommitted:
<n>`, or `Nothing to commit: every path already equals HEAD.`; with `--json` one document with `operationId`,
  `scope`, `specId?`, `commit`, `paths`, `remaining { entries, ledgerRevision }` and `replayed`. `commit status`
  prints the scope, the policy and its source, the ledger revision, the paths (`reason`, number of operations, owner)
  and the queue counts; `--json` prints the view of `GET /api/specs/:specId/uncommitted` with an `owner` per entry and
  the `scope`. A refusal is printed like the document commands do (`CODE: message (cause)`, `Hint: ...`, and with
  `--json` `{ "error": { ... } }` on stdout).
- **Recovery.** A manual commit whose Git outcome cannot be proven is `MANUAL_COMMIT_RECOVERY_REQUIRED`; resolve it with
  `specs documents recover <operation-id> --resume|--adopt|--abandon` (`--abandon` leaves the ledger as it is).

Exit codes: `0` committed, or nothing to commit, or a listing; `1` a refusal or any other failure (including
`MANUAL_COMMIT_RECOVERY_REQUIRED`); `2` a usage error (no scope, `--scope specification` without `--spec`, `--spec`
with `--scope definitions`, an unknown scope, a malformed `--operation-id`).

## Accepting a document's initial content (#361)

`specs documents accept-initial <spec-id> <document-id> --expected-revision <revision> [--task <task-id>] [--operation-id <uuid>] [--json]`

Accepts a registered document's initial content (content state `baseline`: the text SpecFlow
generated, such as a draft Task's `task.md`) as it is: the registry entry stops recording the
baseline, the file stays byte for byte the same, and the content state becomes `authored`. A document
already past its initial content is left as it is (no-op). `--task` names a Task's document (the
Task's `task.md` is document `task`). `--expected-revision` is the file revision read last; a changed
file is `DOCUMENT_REVISION_CONFLICT`. It is the remedy a `drafts` exit gate with
`content: non-baseline` names besides writing the document. An agent Turn sends it through the
broker (`documents.accept-initial`), admitted like `specs documents save`: a Task attempt whose step
does not declare `taskScope: edit` cannot accept its `task.md`.

## Explicit document authoring state (#232)

`specs documents authoring <spec-id> <document-id> --state draft|ready --expected-revision <content-revision> --expected-authoring-revision <metadata-revision> [--operation-id <uuid>] [--json]`

Declares the saved content of registered Specification text only; Tasks are refused. Read both
validators from the current document/tree JSON. Save retains the declaration. An agent Turn
uses the Runtime broker, its trusted actor and derived operation identity; this never opens a
parallel writer around the claim. An uncertain retry repeats the exact body and operation ID.

## Change registered document type (#278)

`specs documents retype <spec-id> <document-id> --type <type-id> --expected-registry-revision <registry-revision> [--catalogue-revision <catalogue-revision>] [--task <task-id>] [--operation-id <uuid>] [--json]`

Changes the registered type of an existing Specification or Task document while keeping its
identity, path, bytes, baseline and authoring declaration. Protected `overview` and `task.md`
documents cannot be retyped, and system-owned types (`overview`, `task`) cannot be assigned.
Fails closed in agent broker mode.
