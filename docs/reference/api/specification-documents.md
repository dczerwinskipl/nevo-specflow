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
- `GET /api/specs/{specId}/documents/{documentId}/raw` streams the content revision.
- Task documents use the corresponding
  `/api/specs/{specId}/tasks/{taskId}/document-tree` and `.../documents/{documentId}`
  paths.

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
  uncommitted file by kind and what waits); `POST /api/specs/{specId}/git/commit` commits chosen
  files of it as the owner, a failed or taken-over agent attempt's work included
  ([ADR 0029](../../architecture/decisions/0029-owner-commit-of-checkout-files.md)).
- `GET /api/specs/{specId}/git/commits/{sha}/changes` reads the files an agent attempt commit
  changes compared with its first parent (the empty tree for a root commit): status letter,
  previous path of a rename or copy, line counts, binary flag, modes, object kind, kind (`code` or
  `specflow-record`), totals over every file and an opaque `repository` identity for client
  caches; no patch content. `POST /api/specs/{specId}/git/commits/{sha}/patches` reads the unified
  patches of 1 to 15 of its files (`{"files": [{"path", "previousPath"?}], "full"?: true}`), in the
  request's order. It is a POST only because a batch of long paths does not fit a URL: it reads and
  never writes.
  - Both need View, as the Git state does. `sha` is the full 40 or 64 character commit id (a ref
    name or a short id is a 400). Only a commit that an agent attempt of the Specification or one
    of its Tasks recorded is readable; any other, or a commit object no longer in the repository,
    is `COMMIT_NOT_FOUND` (404). Git off, an unavailable checkout or an unreadable repository is
    `SPEC_SOURCE_UNAVAILABLE` (503) with `details.cause`: `git-off`, `checkout-unavailable`,
    `git-timeout`, `output-limit`, `git-output-unexpected`, `repository-unavailable`,
    `git-unavailable` or `git-failed`.
  - Each file is answered on its own. `patch` carries Git's text with its `diff --git` header and
    its size; `missing` means the commit does not change the file. A file is read exactly as
    named: a renamed file named without its `previousPath` reads as created, and a `previousPath`
    the commit does not pair with `path` reads as `missing`.
  - The manifest and the patches of one `sha` are the same in any state of the checkout, so a
    client may cache them for good. Git attributes (`-diff`, `binary`, a diff driver) come from the
    commit's own tree (`git --attr-source=<sha>`, so the Runtime needs Git 2.40 or newer; an older
    Git fails the read with `git-failed`), never from the checkout's `.gitattributes` or index; the
    user's `core.attributesFile` and the system attributes file are not read. External diff and
    textconv are off. `$GIT_DIR/info/attributes` still applies, because Git has no option to skip
    it: a change to that file changes later reads of the same commit.
  - Known limits: the 256 KiB and 16 MiB caps count Git's whole output for the file's paths,
    including parts that are then left out (a copy's modified source, the files of a directory
    that replaced the file), so a small patch can rarely be `too-large`. A path containing `\`,
    from a commit made outside Windows, reads as `missing` on Git for Windows, and a path that is
    not UTF-8 (shown with replacement characters in the manifest) cannot be requested back.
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
