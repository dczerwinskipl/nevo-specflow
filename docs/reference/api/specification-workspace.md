---
id: reference.api.specification-workspace
type: reference
title: Specification Workspace HTTP API
status: current
read_when:
  - implementing or consuming the Specification Workspace API
  - validating Workspace authentication and feature availability
summary: >
  Typed Specification Workspace composition with explicit
  Runtime data source, authorization and independent detail loading.
related:
  - reference.api.task-reads
  - reference.api.specs-overview
  - architecture.runtime.authorization
  - product.specflow.ui.data-loading-and-integration
---

# Specification Workspace API

`GET /api/specs/{specId}/workspace` returns the bounded workspace view of one
Specification. Its sections can include a summary, Documents, Tasks, Session references,
activity and available actions. Section availability is independent: an empty result,
a forbidden result and an unavailable source are different states.

The request, DTO and errors are defined in [OpenAPI](openapi.md), operation
`getSpecsBySpecIdWorkspace`. Detailed Task and Document reads have their own endpoints
and do not require first fetching this composite view.

The Tasks section carries `recentResults` (`{ items, hasMore }`, at most 10, newest first): the
completed results of the Specification and its Tasks for Last completed. Each item names its
subject (Specification, or Task with id and title), step (id and title), attempt and `sequence`,
`at`, the transition (id, label, recorded `result`), its `target` (the step with its title or the
end; for a rejected result the attempt's own step), the decided confirmation (state, time,
actor), the actor (agent provider, model, their titles and effort, or the person's `actorId`), an
agent attempt's `sessionId` (omitted when the caller may not view the Session) and `hasFeedback`.
Which records count and their order are stated in the composition document below.

For identity, source selection, partial failures, authorization and freshness, see
[Specification Workspace composition](../../architecture/runtime/specification-workspace-composition.md).
For individual resources use [Task API](task-reads.md),
[Documents API](specification-documents.md) or [Sessions API](sessions.md).
For UI loading behavior, see
[UI data loading](../../product/specflow/ui/data-loading-and-integration.md).
