---
id: ideas.specflow-ui.document-authoring-state-persistence
type: architecture
title: Document authoring state — persistence and mutation proposal
status: draft
scope: specflow
areas: [runtime, server, cli, ui]
tags: [documents, authoring, readiness, concurrency, proposals]
read_when:
  - planning the backend contract for document Draft and Ready in issue 232
  - distinguishing authoring metadata from content revisions and workflow approval
summary: >
  Proposal for Engine-owned per-document authoring metadata, independent metadata
  concurrency and reuse of the document journal. No schema or production code is implemented.
related:
  - ideas.specflow-ui.document-authoring-state
  - architecture.runtime.document-manifest-and-registry
  - architecture.runtime.document-operation-transport
  - architecture.runtime.document-write-and-commit-queue
  - architecture.runtime.specification-documents
  - reference.api.specification-documents
---

# Document authoring state — persistence and mutation proposal

**Design only, for [#232](https://github.com/dczerwinskipl/nevo-specflow/issues/232).**
The [product/UX proposal](README.md) owns the meaning, accepted owner decisions,
scope and interaction. This document proposes the technical boundary needed to support it.
Neither document authorizes writing new fields into an existing Specification.

## Existing capabilities and gaps

| Need                                             | Evidence and owner                                                                                            | Assessment                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Stable registered document identity              | Engine `specs/model.ts`, [registry contract](../../../architecture/runtime/document-manifest-and-registry.md) | Suitable: registered identity survives rename/move. Unclassified path-derived IDs are outside this first scope.                   |
| Detect untouched content                         | Engine `specs/documents/content-state.ts`, `contentStateOf`                                                   | Existing and independent. Comparing bytes with `baselineRevision` cannot supply authoring state.                                  |
| Persist authoring state                          | `ManifestDocument`, strict `DOCUMENT_KEYS`, `manifest-serializer.ts` `plainDocuments`                         | Missing. Both parser and serializer currently know only identity, path, type and optional baseline revision.                      |
| Publish metadata without changing document bytes | `planClassify` and `finishPlan` in `specs/documents/changes/plan/`                                            | The existing registry-only write path is suitable for extension. It does not imply that a new authoring operation already exists. |
| Authorize, retain and recover a mutation         | Runtime document write routes; Engine admission, plan codec, journal and commit queue                         | Reuse these owners, `spec.manage` and operation identity. Do not add a second writer or a UI-owned state store.                   |
| Read authoring state and action availability     | Shared `DocumentTree` / `DocumentContent` contracts, Engine projections, Runtime Demo projection              | Missing fields/capability. All applicable reads need the same Engine-owned semantics; Demo needs parity.                          |
| Preserve an unsaved editor buffer                | Documents draft/save owners and retained tree operations in SpecFlow UI                                       | Existing separation is useful, but a metadata-only mutation still needs explicit regression coverage.                             |

There is a real contract change to approve: the current registry architecture says no
code stores ready/accepted/approved in the manifest, and registry entries reject unknown keys.
The proposed **manual authoring declaration** is a new fact, not an interpretation of current
validation or approval. Before implementation, promote the accepted exception into the registry
and product contracts. Leave Specification lifecycle status and workflow approval unchanged.

## Candidate authoritative storage

Recommend an optional authoring record on each applicable registered Specification document,
inside `specification.yaml` `documents[]`. It has two logical elements: the explicit state and
a generation identity for that state. Exact field names and encoding belong to the subsequent
schema/reference change, not to this proposal's illustrative terminology.

- The registry entry owns the record. There is no parallel map in UI storage, frontmatter,
  provider data, Project Home preferences or a filename convention.
- Missing metadata has the honest projection **Not specified**. Do not infer a value from the
  file's bytes or fill missing fields during a read.
- Owner-approved defaults: newly created/registered/imported in-scope text starts Draft;
  existing absent declarations remain absent. Reads do not backfill metadata. These are
  design decisions, not implemented migration rules.
- A successful explicit transition rotates the generation identity. An identical operation replay
  returns its recorded outcome. Re-selecting the current value can be a no-op, without an extra Git
  commit; it still respects request identity and current preconditions.
- Expose a separate opaque metadata validator covering the complete current authoring record,
  including its generation. For an absent record, expose a validator for that absence. A managed
  Draft → Ready → Draft cycle must not make an older request current again.
- Content writes, an external byte change, returning to baseline bytes, and later system-generated
  content do not rotate this record or reset its state. It is not a certificate for a content hash.
- Rename/move retain the record with the stable registered identity. Deleting the document or
  removing its registration removes the record in that same registry operation. Re-creating a
  document never inherits a declaration by matching a previous path.

The optional record is deliberately not added to Task manifests. Shared document-container code
must keep that boundary explicit instead of accidentally enabling the feature for Tasks.

### Compatibility consequence

Older strict parsers cannot read an entry containing new keys. Prefer explicit incompatibility
over an old writer silently dropping authoring metadata. Before enabling writes, settle and
document the supported Engine/CLI/Runtime version boundary and test parser/serializer round trips,
including the plan codec used for durable replay. This proposal is **not** a migration and does not
claim backward compatibility with older writers.

## Read and action contract requirements

The future shared contract needs an applicability result, current authoring fact, its independent
metadata validator, and an authoring-action capability/reason. Product vocabulary stays in the UX
owner. Exact DTOs, actions, refusal details and examples belong in the shared code-owned schemas and
[document reference](../../../reference/api/specification-documents.md) before task execution.

- Applicability is based on registered Specification identity and `kind: text`, not editor format.
  A safely readable registered JSON/YAML preview can have an authoring action although the UI cannot
  edit its content. `editable: false` is not a substitute for metadata authorization.
- Archived sources, missing/unreadable files, unavailable authority, policy/claim conflicts and
  insufficient permission have explicit unavailable/refusal behavior. The protected overview's
  rename/delete restriction does not itself prohibit authoring metadata.
- A previously recorded declaration is not erased when its file becomes missing or temporarily
  non-text. Its applicability and file problem must be reported honestly; the UI must not present
  such a file as an available Ready action. Restoring bytes does not silently reset the declaration.
- Tree and opened-document views consume the same record; they do not derive their own states.
  A metadata-only change changes the applicable representation's freshness even when content bytes
  and their revision stay equal. Keep raw-content validators and exact content revision requests
  separate from metadata/JSON representation freshness.
- A read remains read-only, lock-free and Git-free, with the existing documented observation
  guarantee. Do not promise an atomic filesystem snapshot or historical content certification.

## One metadata operation through the existing writer

Extend the Engine-owned document-operation capability, with Runtime/CLI adapters and Demo parity.
The operation identifies the Specification and registered document, desired state, the saved
document revision the caller observed, expected authoring metadata validator, and `operationId`.
These are semantic requirements, not a new endpoint catalogue or an implemented payload.

Admission validates applicability, `spec.manage`, current source/policy and both preconditions.
The content precondition prevents acting on a saved version the caller has not seen; the metadata
precondition prevents overwriting another declaration without changing any document bytes.
Use the existing control-lock recheck and publication protections; do not make a stronger claim
about external editors than the existing writer can enforce.

The plan changes only the relevant registry metadata. It never writes the editor buffer,
document bytes, `baselineRevision`, workflow state or an approval. Preserve every unrelated registry
entry and normal manifest rewrite guarantees. Extend the existing serializer and durable plan
codec so no subsequent Save, rename, move or replay drops the new record.

Publish through the normal journal, claim and commit/ledger policy:

- An acknowledgement means the metadata was published; Git may still be pending or uncommitted.
  Associate the operation with its document in projections even if the only written path is the
  manifest. Keep authoring state distinct from commit state.
- A refusal changes neither state nor content. Preserve the editor's unsaved buffer.
- An uncertain response retains the exact request and operation ID. Checking/resuming it never
  constructs a new request with a newly selected state or a different document.
- Existing commit failures/recovery remain visible through their current owners. A metadata change
  can have the same generic uncommitted-operation effects as other document writes; it introduces
  **no authoring-state gate** on Save, workflow or Close.

## Dependencies and readiness

This is one cohesive feature extending an existing owner, not a separate metadata service or a
new approval subsystem. The following still separate a reviewed design from executable tasks:

1. Owner visual acceptance of the revised Draft glyph and review of the revised narrow/wide
   mock. Defaults, absent legacy declarations, filename priority, full state in details and
   direct dropdown selection are accepted; the owner has not authorized implementation.
2. Approval and promotion of the bounded registry exception, exact schema/read/mutation contract,
   metadata revision semantics and version compatibility. Engine + shared contracts own this work.
3. Use the merged [#169](https://github.com/dczerwinskipl/nevo-specflow/pull/169) contract,
   inspected at `00100e030`. It removes Specification lifecycle status from the manifest and adds
   `DocumentTree.attemptCommit`. A new metadata action must respect the attempt owner for its
   logical document target and for the registry path it writes: a held `specification.yaml`
   blocks registry changes even if the document's own bytes are not held. Do not bypass an active
   attempt or mutate its publication. No Task execution, Session or Overview implementation is
   changed by this design PR, and no top-level Specification status is reintroduced.

**Preparation status:** product core decided; UX and technical extension proposed for review.
The feature is not ready for execution and #232 is not closed by this design.

## Verification outcomes for later implementation

- Parser/serializer and plan-codec round trips retain declarations and generations; invalid metadata
  fails closed; old absent metadata reads without a write or inferred Ready.
- Pure Engine cases distinguish content revisions, metadata revisions and ABA transitions; stale
  content or metadata preconditions refuse without writes. No permission distinction equates an
  author's declaration with human review approval.
- Real-file/Git tests cover registry-only publication, retry of the same operation, crash/recovery,
  pending/manual commit projection, policy refusal, rename/move retention and deletion cleanup.
- Save/external edit/revert-to-baseline keep Ready. Explicit Draft changes it. Metadata changes never
  overwrite content or baseline facts, including when a client has an unsaved editor buffer.
- Shared schema, Runtime authorization/HTTP and Demo tests agree on applicable text formats,
  out-of-scope Task/unclassified/image/binary cases and read-only reasons.
- UI tests cover tree/detail coherence, reload, stale metadata conflict, uncertain retry and all
  agreed narrow/wide scenarios. Draft buffers and content/Git/workflow cues retain their owners.
