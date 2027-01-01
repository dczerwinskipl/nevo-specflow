---
id: architecture.runtime.specification-workspace-composition
type: architecture
title: Specification Workspace read composition
status: current
scope: specflow
areas: [runtime, server, security, workflow, ui]
tags: [specifications, workspace, tasks, documents, sessions, read-model]
read_when:
  - changing the Specification Workspace read composition
  - altering Workspace section availability, bounded projections or freshness
  - changing the visibility of Sessions or Tasks inside a Workspace
summary: >-
  Composition and degradation invariants for Specification Workspace: authoritative Engine
  identity, Task/Document sections, per-Session authorization, bounded activity and freshness.
related:
  - reference.api.specification-workspace
  - architecture.runtime.authorization
  - architecture.runtime.specification-documents
  - architecture.runtime.task-read-composition
  - product.specflow.ui.data-loading-and-integration
---

# Specification Workspace read composition

The Runtime owns the read boundary for `GET /api/specs/:specId/workspace`. It returns bounded
composition, not document Markdown, full Task detail or a Session transcript. The exact HTTP
shape is in [generated OpenAPI](../../reference/api/openapi.md), operation
`getSpecsBySpecIdWorkspace`. Specs composes the read; Tasks, Documents and Sessions own their data
and contribute through narrow ports. Project mode never falls back to demo fixtures.

## Identity, source and failure

- `workspaceId` is the workspace UUID in the Engine registry binding (or the primary checkout
  when no binding exists), never taken from a manifest or UI selection. It identifies the corpus
  for documentation navigation.
- `revision` is the canonical manifest's `sourceRevision`, **not** an aggregate revision of
  documents, Task progress, Sessions or activity. Refetch independently after those change.
- Project mode uses Engine-verified manifest facts. `--demo` explicitly composes demo
  repositories behind the same read route.
- Unknown valid Specifications return 404 `specification_not_found`; unavailable canonical
  checkout, manifest, registry or source returns 503 `specification_source_unavailable`, with the
  code `SPEC_WORKSPACE_UNAVAILABLE` when the folder of its worktree is gone,
  `SPEC_WORKSPACE_MISMATCH` when the folder is not the registered worktree,
  `SPEC_WORKSPACE_UNREADABLE` when the system does not let SpecFlow read it,
  `SPEC_MANIFEST_MISSING` when the checkout has no manifest of it and `SPEC_MANIFEST_INVALID` when a
  manifest in it is not valid.
  The latter cannot distinguish an outage from an unconfigured source. No mock data is substituted.
- Section states are `available`, `unavailable` (reason `not_implemented`, `source_unavailable`, or
  `source_busy` while another writer holds the project control lock longer than a read waits, so a
  retry soon can succeed, or `source_recovery` while the lock is held by a process nothing proves
  stopped, or is corrupt, so only an operator's recovery helps) and `forbidden`. The Task and Task
  list reads answer the same lock with 503 `specification_source_unavailable` and the code
  `CONTROL_LOCK_RECOVERY_REQUIRED`, and the Specs list marks the row `unreadable: recovery`. An available empty list means **no items**, not
  missing integration. An independent read failure degrades only its own section.
- Repository and changes are explicitly `unavailable/not_implemented` until their owner exposes
  a verified projection. Do not fabricate repository state from manifest data.
- `checkout` (absent while Git is off, and for an archived Specification read from the main folder,
  which is not a checkout of its work) describes the Git checkout the Specification is registered
  in, from the same canonical read without a Git process: `kind`
  (`primary` or `linked`), `createdBranch` (the branch Create made for a linked checkout, as
  registered) and `integrationBranch` (pinned on the registration, else
  `git.integrationTargetBranch`; absent while the Git configuration cannot be read). It is
  registration and configuration, never the checkout's current Git state: it makes Branch a destination, and the current branch and working tree are
  read with Git by the Branch page (branch update status, checkout Git state), never by this
  read.

## Summary and Documents

- `specification.summary` is plain text from the first nonempty paragraph under the registered
  overview's **Goal** heading (any level; stop at the next heading of the same or higher level),
  otherwise the first paragraph of the document. Ignore frontmatter, headings, comments, HTML,
  images, code and tables; keep link text, strip formatting/list markers and collapse whitespace.
  Read at most the first **32 KiB** and return at most **320 graphemes** including ellipsis,
  cutting at a word boundary where possible. Missing, redirected, unreadable or empty overview
  returns `''`, without failing the Workspace read.
- Documents lists only registered manifest entries whose files exist. Each entry supplies the
  document type id (`kind`), relative filename, derived title and content revision. Unclassified
  and dangling entries belong to the separate document tree. Only the documents section degrades
  when its independent source fails.
- `overviewDocumentId` is the Engine overview identity among the returned documents. It is
  absent if that document is absent; clients must not expand a guessed first document.
- `contentState` is `baseline` iff current file bytes hash to the registry's original
  `baselineRevision`; otherwise `authored` (also for supplied-content creates). Line-ending
  conversions can change it. The live archetype catalogue is never consulted. Demo may omit it.

## Tasks and preparation

- Task groups and rows come from one Engine `readExecution` via the Tasks owner: nonempty groups
  in configured order with `summary` row/compact, `collapsed` and Tasks page importance order.
  Type title resolves from the catalogue with the type id as fallback; dependencies are exposed
  through `dependsOn`.
- `total` counts Tasks except cancelled and ended-without-completion (broken and on-hold Tasks
  count); `completed` counts completed runs. `cancelled`, `ended` and `onHold` remain
  separate. Attention is Engine-owned: `tasks-stuck` occurs at most once per Specification;
  a broken Task is critical; held Task blockers say what they block.
- The Overview projection lists each row group's first **two** Tasks and a `more` count,
  compact-group totals, and a `stuck` explanation of blocking Tasks only when appropriate.
  `preparationState` is `empty` without Tasks, `preparing` if any Task is draft, otherwise
  `prepared`; when the Tasks source cannot be read, it stays `empty`.
- `activeWorks` lists the Tasks' open attempts (an agent's or a person's) and the agent results
  that wait for the owner, one per Task, from the same Engine reading as the Tasks attention: an
  attempt whose result waits is listed exactly when its Task has the `awaiting-confirmation` item, and one whose
  answer is saved ([ADR 0049](../decisions/0049-saved-answer-to-an-agents-result.md)) is `answer-saved`, which needs
  no one, has no item and comes after the works that go on; `answer` says which answer it is, and marks a
  result whose answer could not be applied (`needs-review`), with the `reason` of the last refusal when there
  is one; an active agent
  attempt is `working`, `stopping`, `outcome-unknown` or `interrupted` by agent step
  execution's reading of its current Turn (its journal, execution claim and Session; a proposed
  result being applied is still working; a process SpecFlow cannot tell has ended is
  `outcome-unknown`, never said to have stopped; ended without a result or never started is
  interrupted; an interrupted one whose Turn ended carries `stop`, why it ended, as the attempt
  view's `turn.end` says it), and each interrupted or unknown one adds its Task's `attempt-interrupted` or
  `attempt-outcome-unknown` attention item unless the Engine already has an item on that Task.
  `stop.cause` `no-result` means that the agent ended its Turn itself: the UI shows it as waiting for
  the owner's answer, and its item has the action `answer-session`. `stop` is left out when a refused
  result of an earlier Turn, a return, or a message of the owner the agent has not got is what the
  owner has to know instead.
  An active attempt a person works on themself (started in person, or taken over from the agent)
  is `owner-working` since the attempt started, with the person's actor id instead of an agent and
  no Session: active work that needs no one (`needsOwner` false) and adds no attention item.
  The Specification's own active agent attempt (its run at a step an agent works on) is read the
  same way and adds a `specification` item with the same codes, unless the Engine already has a
  Specification item for that step; the Turn it reads must be of the same step and attempt. The
  Specifications list row reads these same items, so the row and the Overview agree: from the
  same per-row reading (`createEngineRowAttempts`, `rowAttemptAttentionOf`) it adds the items of
  the Overview's attempt rows: the interrupted or unknown attempts and, for an
  active attempt whose suspension is held for the owner (ADR 0035, #378), the Engine's
  `awaiting-confirmation` item, which the list's own listing does not have (it reads no attempt
  journal). A result waiting for confirmation is the listing's own item and is not added twice; it follows
  the attempt items, so the row's lead can differ from the Overview's Task order. A
  reading that fails other than for a busy or recovering control lock is logged and leaves that row
  with its workflow's facts. The workspace composition then makes a working attempt whose Session has the Sessions
  section's `session-input` item `waiting-for-owner`, and orders them: `needsOwner` first, then
  the most recent `activityAt`, then Task id. So an entry that needs the owner always has its
  Requires attention item, and the reverse. Each entry carries the step id and title, the attempt,
  the agent as the attempt recorded it (provider, model, their titles, the effort) and the
  attempt's Session; a Session the caller may not view is not linked (and not said to wait). Turns
  are read per Task, in parallel (checkout-scoped claims, up to the project's concurrent agents);
  a person's attempt is not listed.
- `recentResults` (`{ items, hasMore }`, at most **10** items) lists the newest completed results
  of the Specification and every readable Task, composed by the Engine's record rule
  (`recentResultsOf`) from the runs the same Engine reading already holds: no other snapshot read,
  so Last completed never disagrees with the rest of the section. An item is an attempt of a work
  step that ended with a transition whose confirmation is absent, `confirmed` or `rejected`;
  pending confirmations (a NOW row), wait-step attempts, `returned`, `abandoned` and
  `taken-over` attempts and owner returns are not items. Order: `at` (the decision time when a
  confirmation was decided, else the attempt's end) descending; ties: the Specification before
  Tasks, then Task id ascending, then the run's `sequence` descending. Each item carries its
  subject, step, attempt and sequence, the transition (id, label, recorded `result`; no tone),
  its target (the step with its title or the end; for a rejection, the attempt's own step), the
  decided confirmation, the actor (agent as recorded, or the person's actor id), the agent
  attempt's Session, the agent attempt's `commit` and `hasFeedback`. While the pinned definition is
  missing or changed, titles are step ids, the transition has no label and the target comes from
  the run's next record. A Session the caller may not view is dropped from its item; the item stays.
- An agent item's `commit` (sha, and work in progress) is read from its attempt journal
  (`readAttemptCommits`, the subject checked as commit provenance checks it) once the at most 10
  items are chosen: at most **10** journal reads per workspace read, in parallel with the Turns,
  and none for a person's item. A per-process LRU (500 entries, by Specification and attempt)
  keeps committed results only: an attempt commit never changes once made, so it needs no
  invalidation, and an attempt not committed yet is read again next time. A journal that cannot be
  read leaves that item without `commit` (the client offers no View changes); it never degrades
  the section. The Specifications list's row reads skip these reads. Measured on 200 Tasks
  (`SPECFLOW_READ_BENCH`, `test/workflow-read-benchmark.test.ts` of the Engine): 10 uncached
  settled journal reads take about 2 to 3 ms against a workspace reading of 250 to 400 ms on a
  Windows host; owner decision D8 of #429 accepts this cost instead of carrying the sha in the run
  record.
- The workspace makes **one** Engine reading per request whatever the Task count; the Overview's
  10 s refresh therefore reads the Specification snapshot once for the workspace (plus once for
  the Specification's workflow actions), and recent results add Runtime work and their journal
  reads but no snapshot read. A Runtime test guards the one reading.
- A busy lock or unreadable Task execution degrades only the Tasks section. Full Task reads,
  documents and revision/lease protocols live in their respective feature operations.

## Sessions, capability and attention

- Session contribution consists of non-archived associated Sessions, most recent activity first
  (`lastActivityAt`, ties newest-created first; [activity order](../ai/session-association-and-list.md#activity-order)),
  at most **100** records; `hasMore` indicates additional rows. The full archive-aware list is
  `GET /api/sessions?specId=...`.
- Effective provider readiness maps to Workspace status:
  `busy -> active`, `requiresAttention -> attention`, `ready -> quiet`,
  `authenticationRequired -> authenticationRequired`, `unavailable -> unknown`.
  This is not an Engine Task attempt. Titles are optional and never invented; provider/model
  display titles come from the catalogue when available.
- A non-archived Session awaiting owner input contributes a high-priority `session-input`
  attention item (`answer-session`), even beyond the 100-row listing. A row promoted into
  Requires attention must not also appear redundantly in Sessions.
- `recommendedSessionId` is a server decision among visible Sessions: attention, then active,
  then latest update. UI must not guess from list order.
- `actions.startSession` is available only when Sessions are enabled, a provider usable and the
  caller has **both** `spec.start-session` and `session.create` at
  `{projectId,specId}`. First applicable unavailable reason is `sessions_disabled`,
  `forbidden` or `no_provider`. Demo may temporarily provide an alternative `path`.
  A disabled or unreadable Session store degrades only the Sessions section.

## Activity, authorization and freshness

- Activity is a bounded **partial** history, newest first, at most **50** after per-Session
  authorization. Current events are `specification_created` (valid manifest date only,
  stable id `specification-created`, sorted at UTC start of day) and `session_started`
  (associated, visible and non-archived, the **100** newest by creation whatever their activity;
  id `session-started.<sessionId>`, title and creation time, Session provenance). Same-day Session events sort before Specification creation.
  When Sessions are unavailable, the Specification creation event remains; demo may be empty.
- An event's `event` code is localizable and its text is fallback; absent code means source
  text is displayed as delivered. Event time may be an ISO instant or `YYYY-MM-DD` date.
- Workspace requires `spec.view` at trusted `{projectId,specId}`. Every Session-owned row,
  attention, recommendation and activity event separately requires `session.view` at its
  store-derived Session scope. Resolve associations in batch. A generic event containing
  Session information **must** carry Session provenance; without it such protected data
  cannot be emitted.
- `revision` does not change on Session create/rename/archive/unarchive/delete or an
  overview-text-only write. UI invalidates Workspace and corresponding independent queries on
  its own mutations and Session events. One Workspace Refresh never implicitly refreshes all
  independent Task/Document detail queries.
- A 401 enters authentication recovery; a 403 means denied access; 404
  `specification_not_found` differs from an unregistered route. Read and domain errors set
  `Cache-Control: no-store`. Localized lifecycle labels are render-time text, not cache data.
