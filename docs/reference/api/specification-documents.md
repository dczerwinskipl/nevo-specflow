---
id: reference.api.specification-documents
type: reference
title: Specification documents HTTP contract
status: current
scope: specflow
areas: [runtime, server, ui]
tags: [specifications, documents, archetypes, contracts]
read_when:
  - implementing or consuming the archetype catalogue, document tree, document read or document operations
  - reading document revisions and raw content
  - mapping document error codes in the UI
  - reading the changed files and patches of an agent attempt commit
  - comparing a branch with its integration branch, or reading its predicted conflicts
summary: >
  Specification and Task document routes for tree browsing, exact-revision reads,
  document writes, asynchronous operations, Git commit status and the changes of
  agent attempt commits.
related:
  - architecture.runtime.specification-documents
  - product.specflow.specification-documents
  - adr.0016-engine-owned-document-commits
  - adr.0017-definitions-as-project-data
  - adr.0018-engine-commit-policy-and-manual-commit
  - reference.api.specflow-specification-operations
  - reference.api.specification-creation-demo
---

# Specification documents API

The `Documents` group in [OpenAPI](openapi.md) defines Specification and Task
document operations, request schemas, conditional reads, errors and commit results.

## Browse and read

- `GET /api/specs/{specId}/document-tree` lists registered and unclassified files.
- `GET /api/specs/{specId}/documents/{documentId}` reads document metadata and text.
- `GET /api/specs/{specId}/documents/{documentId}/raw` streams the current content. The
  application adds `?v=<revision>` to the address of a picture, so that a browser never shows an older
  one; it does not choose the content.
- `GET /api/specs/{specId}/documents/{documentId}/framed` serves an `.html` document as a page for a
  sandboxed frame of the application.
- Task documents use the corresponding
  `/api/specs/{specId}/tasks/{taskId}/document-tree`, `.../documents/{documentId}`, `.../raw` and
  `.../framed` paths.

`raw` never lets a browser run a document: HTML is answered as `text/plain`. `framed` answers with the
same isolation and headers as the content of an HTML artifact, whoever wrote the file
([Sessions](sessions.md#artifacts)): opened outside a frame it is `403` with a plain text, any other
document than HTML text is `404 DOCUMENT_NOT_FOUND`, and a file above the size of a text document is
`413 DOCUMENT_TOO_LARGE`. Pictures that the document names by a relative address, and that are files of the
same Specification or Task, are in the answer as data.

`origin` (`ref`, `sessionId`), in both trees and in the document reads, says where the content of a document came
from: the artifact version an agent handed over with its finish, and the Session that published that version. It is
there only while the file still is that content; after any change of the file it is absent. It is absent too for
a file too large for a content hash ([limits](../../architecture/runtime/document-limits.md)).

A requested `revision` identifies exact content, not the most recent file if the
requested revision is unavailable. Raw reads have explicit content and download
headers. See [document read and revision semantics](../../architecture/runtime/document-operation-transport.md).

## Write and observe commits

- `POST /api/specs/{specId}/documents` creates a file;
  `PUT /api/specs/{specId}/documents/{documentId}` updates one.
- `POST /api/specs/{specId}/documents/save` saves a batch;
  `POST /api/specs/{specId}/folders` creates a folder.
- `POST /api/specs/{specId}/document-operations` submits a document operation (rename, move,
  delete, classify, `retype` — change the registered type using `expectedRegistryRevision` and
  `catalogueRevision` while keeping identity, path, bytes, baseline and authoring state — authoring,
  or `accept-initial`: accept a document's initial content as it is, dropping its recorded baseline
  without changing the file);
  `GET /api/specs/{specId}/document-operations/{operationId}` inspects its outcome. The document
  tree says whether each is available now and why not (`documents[].actions`, for example
  `acceptInitial`; a Task's `document-tree` gives `documents[].actions.acceptInitial`).
- A status may also read the action `put`: documents an agent's finish handed over, written by the
  Engine together with the pictures they use. No route accepts it.
- A document operation's failed commit is resolved with
  `POST .../document-operations/{operationId}/retry` or `.../abandon`, and one with
  `recoveryRequired` with `.../recover` (`{"mode": "resume" | "adopt" | "abandon"}`, as the CLI's
  `specs documents recover`; `--confirmed-stopped` stays the CLI's). All need Manage. The status read
  says which is available now (`actions`); to a caller without Manage an available action reads
  unavailable with reason `not-permitted`. `recover` refuses a manual commit
  (`DOCUMENT_OPERATION_STATE_INVALID`, `details.cause` `manual-commit`): manual commits are recovered
  with the CLI only. An interrupted write reports `recover` unavailable with reason
  `operator-takeover`: the same save replays it, or the operator's
  `specs documents recover --confirmed-stopped` does.
- `GET /api/specs/document-operations` lists the failed and recovery-required document operations
  (and manual commits that need the operator) of every Specification the caller may view, with
  `subject.specId`; `?specId=` keeps one Specification's rows, which is how Documents reads them.
- A Close refused with `DOCUMENT_COMMITS_PENDING` (`commit-pending`, `commit-failed`) names the
  operations that hold the checkout in `details.operations` (`operationId`, `kind`
  `document-change` or `manual-commit`, `specId`, `title` when readable; manual commits first, at
  most 25) and their total in `details.operationCount`.
- `POST /api/specs/{specId}/document-commits/flush` settles pending commits;
  `GET /api/specs/{specId}/uncommitted` inspects outstanding changes;
  `POST /api/specs/{specId}/commit` requests an explicit commit of ledger paths.
- `GET /api/specs/{specId}/git` reads the Git state of the Specification's checkout (every
  uncommitted file by kind, what waits and for whom). `head` is the commit of HEAD, and `holder` says that an
  `operation` of SpecFlow (a branch update, a Close) or an `agent` works in the checkout. A change of
  either does not make a commit stale, as `revision` identifies only the files.
  `incompleteCause` is there only when the files could not be read in full, so nothing can be
  committed: `too-many-files`, `records-unreadable` (SpecFlow's own records of what it wrote) or
  `status-unreadable`. `canCommit` says whether the caller may commit them: `spec.manage`. `canViewWorktree` says whether they may read what the files hold.
  `POST /api/specs/{specId}/git/commit` commits chosen
  files of it as the owner, a failed or taken-over agent attempt's work included
  ([ADR 0029](../../architecture/decisions/0029-owner-commit-of-checkout-files.md)).
- `GET /api/specs/{specId}/git/commits/{sha}/changes` reads the files a commit of the
  Specification changes compared with its first parent (the empty tree for a root commit): status letter,
  previous path of a rename or copy, line counts, binary flag, modes, object kind, kind (`code` or
  `specflow-record`), totals over every file, an opaque `repository` identity for client caches
  and the `readKey` it was read under; no patch content.
  `POST /api/specs/{specId}/git/commits/{sha}/patches` reads the unified patches of 1 to 15 of its
  files (`{"readKey", "files": [{"path", "previousPath"?}], "full"?: true}`), in the request's
  order. It is a POST only because a batch of long paths does not fit a URL: it reads and
  never writes.
  - Both need View, as the Git state does. `sha` is the full 40 or 64 character commit id (a ref
    name or a short id is a 400). Readable: a commit that an agent attempt of the Specification or
    one of its Tasks recorded, and, for a caller with `repository.view` at the project scope
    `{projectId}` (a Specification- or Session-scoped grant does not count), any commit in the
    history of the HEAD of the Specification's checkout, of its integration branch or of the branch of
    the same name on the remote as of the last fetch, a merge commit (compared with its first parent)
    included
    ([ADR 0039](../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).
    Any other commit, or a commit object no longer in the repository, is `COMMIT_NOT_FOUND` (404),
    with one body whatever the reason. Git off, an unavailable checkout, a Git older than 2.41 or an
    unreadable repository is `SPEC_SOURCE_UNAVAILABLE` (503) with `details.cause`: `git-off`,
    `checkout-unavailable`, `git-version-unsupported`, `git-timeout`, `output-limit`,
    `git-output-unexpected`, `repository-unavailable`, `git-unavailable` or `git-failed`.
  - These two reads need Git 2.41 or newer (`git --attr-source`). The Runtime probes its Git once
    per Git executable (`git --attr-source=HEAD version`, an unknown option before 2.41) and keeps
    the answer for the life of the process; on an older Git both reads refuse with
    `git-version-unsupported` before reading anything. Nothing else in SpecFlow needs it.
  - Each file is answered on its own. `patch` carries Git's text with its `diff --git` header and
    its size; `missing` means the commit does not change the file. A file is read exactly as
    named: a renamed file named without its `previousPath` reads as created, and a `previousPath`
    the commit does not pair with `path` reads as `missing`.
  - What a read of one `sha` depends on:
    - Fixed by the read: Git attributes (`-diff`, `binary`, `diff=<driver>`) come from the
      commit's own tree (`git --attr-source=<sha>`), never from the checkout's `.gitattributes` or
      index; the user's `core.attributesFile` and the system attributes file are not read; external
      diff, textconv, colour, replace objects and path quoting are off.
    - In the read key: what Git cannot be told to ignore, `$GIT_DIR/info/attributes` (its bytes)
      and the `diff.*` and `core.bigFileThreshold` settings as the read sees them (every config
      scope; a committed `diff=<driver>` takes `diff.<driver>.binary` and `xfuncname` from there).
      `readKey` is their digest. Under one `readKey` a commit reads the same, so a client caches a
      commit's patches for good, keyed by `readKey`. A file the manifest calls binary or too large
      sends no patches request that could see the key change, so the client reads the manifest
      again whenever it shows the commit anew.
    - A changed local setting means a fresh read: the manifest's `readKey` is taken before its
      read, a patches request sends it back and is checked after its reads. When the repository's
      key is no longer the request's, the request is refused with `COMMIT_READ_STALE` (409) and the
      client reads the manifest again, whose new `readKey` keys new patches, so a manifest and the
      patches shown with it are always read under the same settings. A `readKey` missing or not
      32 hex characters is a 400.
  - Known limits: the 256 KiB and 16 MiB caps count Git's whole output for the file's paths,
    including parts that are then left out (a copy's modified source, the files of a directory
    that replaced the file), so a small patch can rarely be `too-large`. Each path is named to Git
    literally from the repository's top (`:(top,literal)`), so a path containing `\` (from a
    commit made outside Windows) reads on Git for Windows too. A path that is not UTF-8 (shown
    with replacement characters in the manifest) cannot be requested back.
  - `too-large` names its `limit` and `limitBytes`, never the patch's size: the read stops at the
    limit, so `limitBytes` is a lower bound and a client says "more than `limitBytes`". The limit
    is `threshold` for a patch over 256 KiB unless `full` asks for it, or `hard` for a full read
    over the 16 MiB cap; a `hard` patch is never sent. `full` reads exactly one file. A client asks
    for a file whose `additions + deletions` exceed 2,000 lines only on an explicit Load diff.
  - `unavailable` is a file whose patch could not be read, with its `cause` (`git-timeout`,
    `output-limit`, `git-output-unexpected`, `repository-unavailable`, `git-unavailable` or
    `git-failed`; a client shows one generic message for a cause it does not know). The other
    files of the batch are unaffected, and asking again may help.
  - Duplicate paths, or `full` with more than one file, are `DOCUMENT_OPERATION_INVALID` (400); a
    body over 1 MiB is `DOCUMENT_TOO_LARGE` (413), which fits 15 files with a path and a previous
    path of 4096 characters each even when every character is a JSON escape.
- `GET /api/specs/{specId}/git/compare/{base}/{head}/changes` and
  `POST /api/specs/{specId}/git/compare/{base}/{head}/patches` read a range of the Specification's
  branch, `git diff <base> <head>`, in the same shapes with `base`
  and `head` in place of `sha` and `parent`, the same limits, batch size, causes, exclusions and
  `readKey` (#428 B4).
  - Readable only for a caller with `spec.view` and `repository.view` at `{projectId}`: no attempt
    route, so a viewer or a Specification-scoped grant gets the same 404. Both are full commit ids
    (else a 400); `head` is a commit the commit reads open under `repository.view`, and `base` is in
    its history: the merge base with the integration branch or the remote's branch, or an earlier commit
    of the branch, such as the last one of a merged pull request. A range stays readable while the
    branches move forward. Every other range is `COMMIT_NOT_FOUND` (404) with the one body.
  - The branch update status (`GET /api/specs/{specId}/branch-update`) answers `canCompare`, true
    with `repository.view` at `{projectId}`, for the Branch page's View branch changes and View
    incoming changes.
- `GET /api/specs/{specId}/git/worktree/changes` and
  `POST /api/specs/{specId}/git/worktree/patches` read the uncommitted files of the
  Specification's checkout against its last commit: staged or not, and files Git does not know yet
  (ignored ones are left out). Shapes, limits, batch size and causes are those of the commit reads,
  with these differences:
  - They need `repository.view` and `repository.view-worktree` at `{projectId}`, and `spec.view` on
    every Specification of the checkout; without them they are a 403, as nothing here depends on an id
    the caller names. `canViewWorktree` of the state of the checkout says it beforehand
    ([ADR 0039](../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).
    Git attributes come from the checkout, as `git status` reads them.
  - The manifest has `readAt` in place of a commit, and lists every file: there is no limit.
    `content` is a digest of what the file holds, absent when nothing readable is there; of a
    symbolic link it is the link's own target, which is never followed. A linked folder is not followed
    either: a file Git finds behind a Windows junction is listed without `content` and line counts, and
    its patch is `missing`. So is an untracked file whose name is not UTF-8. `unmerged` marks a file in
    conflict, listed also when it equals the last commit. `untracked` marks a file Git does not know. A
    deletion never has a `content`, also when the file was taken out of the index alone and is on disk.
  - A patches request names each file as the manifest does, `content` included. `stale` is the
    answer for one that is no longer uncommitted or no longer holds that content, checked before and
    after its patch is read; the other files of the batch are answered. A file in conflict reads
    against the last commit, conflict markers included.
  - `COMMIT_READ_STALE` (409): the checkout has another last commit or other diff settings than
    the `readKey` names.
  - The readiness of a branch update (`conflicts`, `outsideChanges`, `included`) carries the same
    `content`, so a client can tell whether the text it shows is the one the review fingerprint
    covers. It is absent for a caller these reads refuse and for a hidden file; the
    fingerprint covers those files too. Continue sends it back in `reviewed`, for every conflict and
    included file: the version named by the manifest the client showed (its `content` there), `absent` when the file is gone
    (`present: false`), `not-shown` when a present file has no `content` in the readiness, or
    `unchanged` when the manifest does not list the file, because it is as in the last commit. The
    Engine commits only when each is what the file holds now, else it is a 409 with the reason
    `review-stale` and the `paths`
    ([ADR 0038](../../architecture/decisions/0038-specification-branch-update.md), point 6).
- `GET /api/specs/{specId}/branch/comparison` compares the branch with its integration branch as of the
  last fetch, and `POST /api/specs/{specId}/branch/comparison/conflict-patches` reads the predicted
  conflicts ([ADR 0048](../../architecture/decisions/0048-what-the-git-host-merges.md), decisions 21 and
  22). Neither changes a branch, the index or a file; missing commits of a merged pull request are fetched
  first.
  - `commits` is history: `total` commits that the integration branch does not have, those a `merged` pull
    request brought, and the `rest`. A client must not say of any of them that it waits to be integrated.
  - `integration` is the content. `integrated`: a merge would bring nothing and no merged work is known to
    be completely gone. A branch without changes is `integrated` too. `changes`: the files the integration
    branch lacks, with the diff `base`..`head`; `takenBack` names those whose work was merged and is
    completely gone since, by a revert or because somebody removed it, with the diff
    `takenBack.base`..`head`. `unknown` has a `reason`, and a client never shows it as integrated.
  - `changedLater` counts for each merge the files in which a part of its work was changed or removed on the
    integration branch later. It is not a revert and not a reason to do anything, so a client shows it as a
    detail. An entry without `reference` is a merge that only Git knows.
  - `conflicts` are the files Update branch would stop at now, or `unknown` with a `reason`.
  - `head` and `tip` are the compared commits. A client drops an answer that is not for the commits it
    shows, and sends both with a conflict patches request: 409 `BRANCH_UPDATE_STALE` when either moved.
  - The patches go from the file of the branch to the merged file with its conflict markers, 1 to 15 paths
    at a time, answered as those of a commit. A path that is hidden, or that the merge leaves as it is, is
    `missing`. Neither path of a rename is paired with the other. A conflict is always whole, also in the
    patch of an uncommitted file that still has one: a patch has more than three lines of context only
    where a conflict would be cut.
  - The comparison needs `spec.view`, and the patches also `repository.view` at `{projectId}`. Refusals are
    those of the branch update (`BRANCH_UPDATE_*`).
- `GET /api/specs/{specId}/branch/commits?range=` lists the commits these reads open, newest first:
  `branch`, `incoming`, `outgoing` (what a push sends) or `origin` (what a pull brings). The last two
  need `repository.view` at `{projectId}`. A page has `limit` commits (1 to 200, 50 by default), and
  `nextCursor` reads the next one; `BRANCH_UPDATE_STALE` (409) means that the range changed, so the
  client lists from the start. `q` searches the whole range, not the page, and `total` counts the
  matches. `recordsOnly` marks a commit that changes only `specs/`; an empty commit is not one.
- The patches routes are POSTs that only read. Like a GET, their Git reads end when the client
  disconnects.

Task document writes use the Task-scoped `.../documents` and
`.../document-operations` routes. Saving content and committing it to Git are
separate states; callers must not treat an accepted save as a completed commit.

For project-specific document types and Specification archetypes, see
[Definition files and YAML examples](../configuration/specification-definitions.md).

For write ownership, path safety, definitions, Git policy and recovery, see
[Specification document architecture](../../architecture/runtime/specification-documents.md)
and [document operation behavior](../../architecture/runtime/document-operation-transport.md).
The [editor interaction contract](../../product/specflow/ui/document-editor-client-behavior.md)
covers user feedback, conflicts and Close warnings.
