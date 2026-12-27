---
id: product.specflow.ui.documents-tree
type: product
title: Documents tree, classification and expected files
status: current
scope: specflow
areas: [ui, workflow]
read_when:
  - changing Specification Documents tree or its visual hierarchy
  - reviewing expected, missing, unclassified or skipped document rendering
summary: >-
  Tree scan, registry and unclassified/missing states, type/registration actions, close-refusing issues and required documents.
related:
  - product.specflow.ui.documents-archetypes
  - product.specflow.ui.documents-cross-screen
  - architecture.runtime.document-manifest-and-registry
---

# Documents tree and expected files

## 3. Documents tree and overview state

### 3.1 First scan (tree pane)

Ordered questions and their answers:

1. **Does something stop me from closing this specification?** Close-refusing issues (attention Alert),
   only when `issues[]` has `path-case-collision` or `archive-limit`; a failed document commit (one
   attention Alert per commit, [below](#failed-document-commits)).
2. **Can I change anything here?** The read-only reason line, only when the Specification-wide
   capabilities are all unavailable (existing behaviour, re-keyed reasons).
3. **Does the archetype expect a type that is missing?** Expected documents, unmet requirements only.
4. **What files are there, and what is each?** The tree.

Everything else is deeper: the type description and instructions (chooser), the path (tooltip / Show
path), revision, size and media type (binary tab only).

### 3.2 Layout

Unchanged geometry of [Documents editor mode](documents-editor-mode.md): tree in Primary
(`primaryMaxPx` 360), document area in Secondary; Narrow stacks. The search and type filter stay above one DS `ScrollArea`, without a separate background or
divider. The top region lives inside that list viewport, above the tree, so it scrolls away with
it and costs nothing when empty.

```text
[Documents                         ...]   header: New document… / New folder / Upload files (menu)
 [Search files                ] [filter]   fixed transparent row; the content below scrolls
 ┌ ! Closing this specification will  ┐    attention Alert, only with Close-refusing issues
 │   be refused                       │
 │ • Two files differ only in letter  │
 │   case: notes/meeting-….md         │
 │ Fix this in the folder (for example│
 │ with Git), then refresh.           │
 └────────────────────────────────────┘
 Expected documents                        label-sm, only with an unmet requirement
 Team feature expects these types. Only file presence is checked.     body-sm muted
 Decisions   0 of 1               [+ Add]   Add only while capabilities.createFile is available
 ──────────────────────────────────        divider (only when the region above exists)
 ! 1 entry in the folder could not be read. attention note before the rows (skipped-entry; not a Close refusal)
   overview.md                             main file first: its type icon in the folders' chevron column,
                                           the name right after it, slightly stronger, room below
 v architecture
     login-flow.md                         tooltip: UX
     sequence.png                          image glyph; tooltip: Note
 v notes
     meeting-2026-10-20.md
     token-sample.bin                      other-file glyph
 ! backend.md               File missing   (warning glyph and label in attention tone)
   behaviour.md                            tooltip: Behaviour
   ux.md                                   tooltip: UX
 i Only the first entries are listed.      quiet note after the last row (truncated)
```

- **Wide (≥ 1080) and Compact (840-1079):** as above; Compact keeps the tree at 1/3. **The state label
  (File missing) never hides: the file name truncates instead** (full name in the tooltip and Show path).
- **Narrow (< 840):** the tree page is the same column at full width; nothing moves into a drawer.
  Verified at 390 px: no horizontal overflow, labels visible.
- **Ultra-wide:** unchanged; the tree stops at 360 px, the document gets the rest.

Order: the specification's main file (the protected `overview`) first, then folders A-Z, then files A-Z
(its tooltip and its `...` say why: the specification's main document, always first, not deletable);
state never reorders. Dangling entries are placed at their registered path.

- **Search and type filter.** Above the tree: a search by file name or path and, when the tree has at least two types, a multiple choice of types (with **No type** for unclassified files) behind one small filter button that shows how many are chosen (**No type** last, apart).
- While a filter is on, the folders holding a match are open, a status line says how much is shown ("Showing 1 of 7 files") beside **Clear filters (n)**, the rows keep their indentation, and a missing file the filters hide is announced ("The filters hide 1 missing file.") so a problem is never hidden silently.
- Nothing matching: the tree pane's shared empty search result (`TreeSearchEmpty`, the same as the documentation reader's) with Clear filters.
- Expected documents and the Close issues above the tree are never filtered.
- The search bar, the empty result and the order and tones of the tree's messages (status, attention notes, the list or the empty result, quiet notes) follow [Tree pane](../../../design-system/implementation/react/component-tree-and-scrolling.md#tree-pane).

**Rename refusal.** A refused name is shown at the field, over the rows below (the list does not shift),
with the full text; the field keeps focus and the typed name.

### 3.3 Row grammar

| Entry                     | Glyph                                                        | Name                                | Trailing label (muted unless noted) | Row press                      | Row menu                                               |
| ------------------------- | ------------------------------------------------------------ | ----------------------------------- | ----------------------------------- | ------------------------------ | ------------------------------------------------------ |
| Registered                | the type's icon, else format: `file`, `image`, `file-binary` | file name (type in the tooltip)     | the document state label (below)    | open tab                       | **Type: UX** label, Rename, Move, Delete               |
| `overview.md` (protected) | `file`                                                       | file name, slightly stronger, first | none                                | open tab                       | only the note with the type and the `protected` reason |
| Unclassified              | as above                                                     | file name                           | none                                | open tab                       | **Assign type**, separator, Rename, Move, Delete       |
| Dangling                  | `triangle-alert` (attention)                                 | file name, muted                    | `File missing` (attention tone)     | open a missing tab (3.6 / 5.5) | **Remove registration** (danger)                       |

**Data for the document state.** The read carries both facts the shared document state label is
composed from; the tree never derives them. The content state is the tree document's `contentState` (`baseline` / `authored`)
(registered documents; the same value as the Overview's workspace read; absent in demo mode, so no
label). The relation to the workflow is the Specification's workflow projection `documentRelations`
(`reference.api.specification-workflow`), matched to a row by `documentId` within its `scope`. The
label is described below ([Document state label](#document-state-label)).

#### Document state label

One label vocabulary on every surface that lists documents (this tree, the Overview Documents, Task
documents), from one pure function (`documentStateLabel`, `features/documents/workflow`) rendered by
the shared tree row. It composes two separate facts; neither implies the other, and the label names
both only when both apply.

#### Document content state

- **Content state.** `baseline`: the file is still the initial content the Engine wrote (from an
  archetype template or generated, for example a new `task.md`) → **Initial content only**. It
  describes the current content relative to that baseline, not whether an edit happened.
  `authored` → nothing. Unknown (no `contentState`) → nothing.

#### Content-state presentation

Owner decision, 2026-11-30: use a small filled neutral dot on the existing document glyph, a separate
warning for an actual workflow blocker, and the initial-content choice in the existing filter
popover. Keep compact rows and file-name priority. This replaces the earlier hollow-circle control
and dedicated filter counter; it adds no document-state or filtering framework.

The dot is a learned cue: an independent first read associated it with unread or modified content.
The owner accepted it explicitly after that limitation was reported. Its meaning is therefore
stated in the row tooltip/accessibility text and plainly in the opened document; the symbol alone
MUST NOT be described as self-explanatory.

- `baseline` means that the document still contains its initial content. Present it neutrally;
  do not assert quality, completeness or that the user must perform a particular edit.
- `authored` removes that initial-content fact. It MUST NOT imply that the document is complete,
  reviewed or ready. An unavailable content state MUST NOT imply readiness.
- Use the existing shared document-state policy and row presentation owner for both content and
  workflow states. Pass the real content state to that policy; do not classify it independently
  in the tree and the file menu or create a separate presentation framework for this one state.
- The initial-content dot belongs on the existing document glyph and takes no additional width
  from the file name. Preserve the document's existing type/format icon and the main file's icon.
  The dot is decorative within the file-opening control, with no separate hit target or Tab stop.
  Clicking the glyph or name opens the file. The reader shows the initial-content explanation
  plainly near the document heading; a tooltip is only a shortcut, not the touch explanation.
- Actual workflow requirements remain separate from the content marker. Their existing adaptive
  control uses the `28rem` row-container threshold, not the screen width, with a warning triangle
  for an actual blocker and the full reason in its disclosure.
- The initial-content explanation is concise: **Initial content only**; **This document still
  contains its initial content.**; **This does not block workflow progress.** Localize faithfully.
  Do not use the stronger "requires authoring" copy. The note about non-blocking content must not
  obscure a separate actual workflow blocker on the same document.
- The file's ellipsis menu remains for file operations. State disclosure is independent of it.
- Integrate the initial-content choice into the existing filter popover instead of a dedicated
  count/toggle above the tree. Compose it with the existing path/name and type filters. Clearing
  the search preserves the content filter; the shared Clear filters action resets all active
  filters. Preserve active filter recovery when its count becomes zero; unknown content states
  are not initial content. The existing filter trigger remains reachable for a single type and
  for an active zero-result content choice; recovery focus returns to that trigger when the
  selected file leaves the content filter after a save. Its badge counts selected type choices
  plus the content choice, excluding the separate search field.
- A filter must not silently conceal existing problems: retain hidden-missing-file feedback and
  disclose when active filters hide workflow-blocking documents. This adds no blocking policy.

**Deferred: unfinished-document lifecycle.** Owner decision, 2026-11-29: #225 covers the
untouched-template cue only. An explicit per-document Draft/Ready authoring state is tracked in
[issue #232](https://github.com/dczerwinskipl/nevo-specflow/issues/232), outside this PR. It needs
its own persisted source and state-transition decisions. The Documentation reader's frontmatter
status, the Specification/Task status and unsaved editor drafts remain different facts. Editing
alone MUST NOT mark a document ready. This task adds no hard blocking policy.

#### Workflow relations

- **Relation.** How the workflow's gates use the document now: **Needed to finish <step>**,
  **Needed to start <step>**, **Used in <step>**. Where the active step is on screen (Overview, Task
  detail) its gates read "this step"; this tree names the step. "Needed to start" is the next step's
  gate and always names that step. A row shows the relations of its own registry only (`scope`): a
  Task step's gate on a Specification document is not shown on the Specification's rows.

#### Combined row meaning

Content and workflow facts stay distinct and use the existing shared state-policy owner; they
must not be reclassified independently by each row and its actions menu.

| Content state | Workflow relation                                | Meaning to communicate                                                                    |
| ------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| baseline      | none                                             | Still has initial content; neutral fact without blocking work                             |
| authored      | none                                             | Content changed; no claim of completeness or readiness                                    |
| unknown       | none                                             | No content-state knowledge; no claim of readiness                                         |
| any           | needed to finish / needed to start, blocking now | Concrete unmet requirement and its consequence, plus initial-content fact when applicable |
| any           | needed to start, not blocking now; used          | Existing workflow relation, plus initial-content fact when applicable                     |

The existing workflow blocker retains its separate meaning and consequence. In this tree a relation
is the dominant summary when present; the independent disclosure retains its full step, gate and
missing sections, and the initial-content explanation when applicable. A content fact never dilutes
the warning about an actual blocker.

- The state disclosure adds the full label, the gate and the sections it still lacks ("Needs the Acceptance section").
- In a narrow row (under `28rem`) the Overview and Task detail shorten the label: the relation drops its step ("Needed to finish", "Initial content · needed to finish"; "Used in this step" stays as it is), since Now beside it names the step.
- This tree keeps the full step and reason in the state disclosure. Its control adapts between a compact glyph and concise text by row width; a narrow status must not introduce a second line or displace the file name.

- While the workflow projection loads, the rows show their known content state only; absence of a loaded relation is not evidence that no workflow requirement applies.
- When it cannot be read, the rows keep their content state and a quiet note after the list says that the workflow's requirements could not be loaded, so no row silently reads as "not needed". (The Overview shows no label until the projection has answered, then the final ones: its header never flips between "N · initial content only" and per-row labels.) A save or a tree operation refreshes the projection, so a gate the change satisfies stops saying "needed".
- Once the run ended no gate relates a document, so a closed Specification may still carry the non-blocking initial-content cue.
- Rows are never reordered by their label.
- The archetype's expected types (3.4) are a separate, type-level fact and never say "needed".

Every item of a row menu has its icon (New document, New folder, Upload files, Assign type, Rename, Move,
Delete, Remove registration). Other disabled items keep today's pattern: the menu note carries at most two
distinct reasons of the ActionReason set.

- The Documents workspace title names the visible surface; the tree does not repeat it as a
  visible **Specification documents** heading. That name remains available to assistive technology
  as the root list's accessible label. Search and the type filter remain outside the list viewport while files scroll,
  using the same shared `TreePane` and transparent search container as Documentation.
- Files of a main folder without subfolders start at the row edge: they are not indented as if they were in a folder.
- A tree operation that takes longer than a moment shows a small spinner beside the search field
  (in an empty tree, in the tree's top area); its result is a toast, its failure stays where it was started.
- A rename the file system refuses because only the letter case changes ("Renaming only the letter case is not supported on this file system. Rename it to a different name first, then to the one you want.") is shown in the rename field with the typed name kept; the UI does not block it in advance.
- After a refusal the message never suggests refreshing when a refresh cannot help.

### 3.4 Unmet requirements (Expected documents)

- Source: `completeness.requirements[]` where `satisfied` is false, in catalogue order. Text:
  `<type title>   <count> of <minCount>` and an **Add** button (ghost, `plus`) whose accessible name is
  `Add a <type title> document`. Add opens New document with that type selected.
- **Add follows `capabilities.createFile`**: when it is unavailable (read-only Specification) the Add
  button is not rendered and the requirement row stays as information; the read-only line above the tree
  gives the reason.
- Helper line names the archetype (`tree.archetype.title`, else the id) and states that only file
  presence is checked. Never a check mark, never success colour, never a percentage, never "complete".
- When every requirement is satisfied, the whole region (heading, helper, divider) is absent.
- Unclassified files do not count (the contract counts registered files only); the region does not
  mention them, their rows do.

### 3.5 Close-refusing issues and skipped entries

- Source: `issues[]` with code `path-case-collision` or `archive-limit` (the codes `tree.ts` and the
  API reference say make Close refuse). The other codes (`dangling`, `unclassified`,
  `requirement-unmet`) are shown in rows or in Expected documents and are never listed here.
- One attention Alert titled **Closing this specification will be refused**, one bullet per collision path
  and one generic bullet for the archive limit, then the remedy line. No action button: the fix happens on
  disk.
- `skipped-entry` is **not** in that Alert: it is an attention note (`InlineNote tone="attention"`: a read failure the reader may need to act on) at the top of the tree, under the search and
  before the rows or the empty result, "N entries in the folder could not be read." (count from
  `skippedEntries`). The contract is inconsistent on
  whether it refuses Close; until the contract settles it, it is not presented as a refusal. If it does refuse, the line moves into the Alert.
- `truncated: true` adds a quiet note (`InlineNote`, info tone) after the last tree row: "Only the first
  entries are listed."

#### Failed document commits

A failed commit refuses Close (`DOCUMENT_COMMITS_PENDING`, cause `commit-failed`), so it is shown in
the same region, after the Close-refusing issues Alert, and resolved here. The Close dialog lists the
operations that refuse it and leads this Specification's to here with **Open Documents** (see
[Close: failed document commits](#close-failed-document-commits)).

- Source: the operation list filtered on the server to this Specification
  (`GET /api/specs/document-operations?specId=…&status=failed,recovery-required&limit=50`): its
  `document-change` rows, so an operation the tree marks no document for (a delete, a rename) is listed
  too. The tree's `commits.failed` says whether the list is read; its per-document commit markers give
  each operation's documents and failure reason. When the list is `truncated`, or the tree counts more
  failed operations than it names, an Alert says that not every failed commit is listed and names
  `nevo-specflow specs documents status`.
  Operations of one commit batch (`batchMembers` of the operation status) are one Alert. What can be
  done is the operation status (`GET .../document-operations/{operationId}`, read again whenever the
  tree revision changes): its `actions`, which the Runtime reports as unavailable with reason
  `not-permitted` to a caller without Manage. The UI keeps no rule set of its own. A manual commit is
  not listed here: it is recovered with the CLI only.
- One attention Alert per commit: **A document commit failed** (or **… needs recovery** with
  `recoveryRequired`), the saved documents it covers (or, when the tree marks none, that the change
  deleted, moved or renamed them), the failure reason as a code, and what the actions do; to a caller
  who may run none of them, that someone who may manage the Specification can. Its actions sit in the
  Alert's action slot:
  - one leading button chosen by the state: **Retry commit** for a failed commit, **Resume commit**
    (`recover` `resume`) for one that needs recovery; never Abandon, never an unavailable action. While a
    Git operation in the checkout is unfinished [its line](workflow-execution.md#while-a-git-operation-is-unfinished)
    stands in place of Retry commit;
  - the state's other actions in the shared `⋯` menu, without a heading: icons on the left, a
    separator before the destructive group, **Adopt existing commit** (`recover` `adopt`) in the first
    group, **Abandon commit…** last and red (`abandon`, or `recover` `abandon` when it needs recovery);
  - an action the caller may not run stays in the menu, disabled, with its reason on its second line
    (`MenuItem` `description`; "Needs permission to manage this specification" for `not-permitted`);
    there is no button then. An unavailable action without a reason is left out.
- An interrupted write (`recover` unavailable with reason `operator-takeover`): **A document write was
  interrupted**, no actions, and what resolves it: making the change again, or the operator's
  `nevo-specflow specs documents recover --confirmed-stopped` after stopping every SpecFlow process.
- **Abandon commit…** opens a destructive confirmation (AlertDialog) that states before anything runs:
  the files stay saved exactly as they are and are no longer committed by SpecFlow (listed); how many
  other changes share the commit and are abandoned with it; that they are recorded as uncommitted and
  Close is refused until they are committed (Repository's Commit changes, or Git).
- After an action the tree and the Specification's actions are read again; a refusal is shown under
  the Alert by its code, never the server text: `DOCUMENT_RECOVERY_REQUIRED` by its `details.cause`
  (`recovery-unresolved`: the repository does not show whether the commit was made; any other, for
  example `journal-corrupt`: SpecFlow cannot use the operation's record, with the
  `specs documents status` command), a moved operation, no permission, busy.
- When the operation list cannot be read, one Alert says so with **Read again**.

#### Close: failed document commits

The checkout is shared, so the `commit-failed` hold of a Close covers every failed document commit of
the checkout and every manual commit that needs recovery. The refusal names them
(`details.operations`: `operationId`, `kind`, `specId`, `title`; manual commits first, at most 25, with
the total in `details.operationCount`). The Close dialog shows the refusal as "A document commit failed"
with a row for each, then "and N more" for the ones not named:

- this Specification's changes (counted): **Open Documents**;
- another Specification's changes (counted, per Specification, its title, else its short id): **Open
  Documents**, that Specification's Documents;
- **Manual commit**: behind **What to do** the command that recovers it,
  `nevo-specflow specs documents recover <operationId> --resume` (or `--adopt`, `--abandon`), with
  **Copy command**. Manual commits are recovered with the CLI only.

### 3.6 New document, Assign type, Remove registration

**New document** opens from header/folder menu or Expected documents **Add**.

- **Dialog:** title `New document`; context identifies the specification, independently of the editable destination.
- **Types:** radio list with type title/`useWhen`. Group archetype templates under `Suggested by <archetype title>`, remaining types under `Other types`, then **No type** for an unclassified empty file. Never offer `overview`.
- **Counts:** show unmet `Expected · <count> of <min>`; otherwise `<n> in this specification` only when nonzero.
- **Default:** Add's type, otherwise first suggested type not yet used, otherwise first suggested type.

#### New document path

- One **Path** field contains the complete path relative to the specification document root. Prefill from template `filename`, type `defaultFilename` or `<type id>.md`, prefixed by the selected folder (`Test/note.md`, `research/api/note.md`), or just the filename at the root. The user can edit or remove that prefix; never prepend the selected folder again on submission.
- Append `.md` to the final segment when no extension is given, including beneath folders containing dots. Accept only `capabilities.formats` (`md`, `txt`). Validate each segment against portable naming rules and the complete path against depth/length, reserved paths and case-insensitive file/folder collisions. The Runtime authoritatively checks containment and symlinks.
- Changing type updates the suggested filename, retaining the selected folder, only before the user edits the path. Explain that type controls classification. Missing ancestors are created in the same journaled operation as the document; an I/O failure retains a recoverable operation and its claim, including when only some parent directories were created. Resume retries that same operation rather than starting another folder operation.

#### Instructions and actions

- Optional `How to write a <type> document` disclosure contains type/template `instructions`, closed by default, never stored.
- **Create:** send type, applicable archetype `templateId` and path. On success clear tree filters and expand the actual destination's ancestors, announce the document and open it in a new **edit** tab.

#### Dialog layout and focus

Use one dialog at every width, with scrollable body and fixed header/footer. Create must remain reachable at 390 × 844; the 810 px-high mock with 934 px of content otherwise cuts it off.

**Assign type** uses the chooser without No type or filename. It never moves the file. On success the `u-` ID becomes a registered ID; preserve an open tab's draft/scroll, **replace** its URL, then return focus to the updated tree row.

**Remove registration** confirms removal of the dangling entry without deleting a file; close its missing tab.

**Refusals:** keep dialog, selected type and full path; say why in an attention note under the title and reenable the action. Existing error-specific behavior:

| Error                                                                       | Extra                                                 |
| --------------------------------------------------------------------------- | ----------------------------------------------------- |
| `DOCUMENT_PATH_CONFLICT`                                                    | focus returns to Path                                 |
| `DOCUMENT_PATH_INVALID`                                                     | focus returns to Path                                 |
| `DOCUMENT_ALREADY_CLASSIFIED`                                               | the tree is refetched; the row already shows its type |
| `DOCUMENT_REVISION_CONFLICT`                                                | the tree is refetched                                 |
| `DOCUMENT_OPERATION_CONFLICT`                                               | -                                                     |
| `SPEC_MANIFEST_DIRTY`                                                       | no ActionReason exists for it, so no advance warning  |
| `SPEC_BUSY`                                                                 | -                                                     |
| `BRANCH_PROTECTED`, `COMMIT_BLOCKED`, `GIT_POLICY_INVALID`, `SPEC_ARCHIVED` | the tree is refetched, so the read-only line appears  |
| `DOCUMENT_RECOVERY_REQUIRED`                                                | **Resume** retries with the same `operationId`        |
| `DOCUMENT_OPERATION_INVALID`, anything else                                 | -                                                     |

`DOCUMENT_PROTECTED` cannot be reached from these dialogs (the overview offers no such actions); if any
operation returns it, it is shown as the protected-document reason.

### 3.7 Opening the main file, idle document area

- **Entering Documents.** On Narrow, the bare Documents route shows the tree with its search and type filter. Choosing a file opens the stacked reader; Back returns to the same tree.
- On split layouts a bare entry opens the protected overview beside the tree, replacing the navigation entry. The initial choice is made once per visit. Closing a tab or resizing the workspace does not repeat it.
- A route naming a document opens that document; drafts are not touched.

- **Idle document area.** `DocumentsEmptyState` is the shared empty screen (the design-system `EmptyState`, centred in the area, the same one as the empty Specifications list): the title "No document open", the line "Choose a document from the tree or create a new one." and, when the capabilities allow them, the start actions **New document** (the one primary action) and **Upload files** (secondary, also when it is the only one); when neither is available the line is only "Choose a document from the tree." It does not list documents: the tree beside it already does, and Expected documents in the tree names what is missing.
- No completeness, no issues here: they belong to the tree, which is also what Narrow shows first.
