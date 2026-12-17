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
summary: >
  Specification and Task document routes for tree browsing, exact-revision reads,
  document writes, asynchronous operations and Git commit status.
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
