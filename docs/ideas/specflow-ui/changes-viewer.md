---
id: ideas.specflow-ui.changes-viewer
type: product
title: Changes viewer UX contract (#418)
status: draft
scope: specflow
areas:
  - ui
  - workflow
tags:
  - diff
  - changes
  - commit
  - attempt
  - secondary
  - storybook
read_when:
  - implementing or reviewing the Changes viewer of an agent attempt commit (#418)
  - adding an entry point that shows what a commit, branch or checkout changed
  - building the Storybook mock of the Changes viewer
  - planning the Runtime read of a commit's changed files and patches
summary: >
  Proposal: UX contract for one shared Changes viewer (file tree plus one file's unified or split
  diff, lazy per file), first opened for a managed attempt's commit from the Session and from Task
  and Activity history; hosts, entry points and copy (en/pl), anatomy by pane width, tree and diff
  rules, states, keyboard, future sources, data the UI needs and the Storybook story matrix.
related:
  - ideas.specflow-ui
  - product.specflow.ui.full-session
  - product.specflow.ui.workflow-execution
  - product.specflow.ui.interaction-model
  - design-system.implementation.react.secondary-navigation
  - ideas.specflow-ui.navigation-route-model
---

# Changes viewer UX contract (#418)

`status: draft` — the UX contract for the Storybook mock and the implementation of #418. Once the
owner accepts the mock and it ships, the accepted rules move into
[Full Session](../../product/specflow/ui/full-session.md) and
[Manual workflow execution](../../product/specflow/ui/workflow-execution.md) and this note keeps
only what is still open.

## 1. Goal and scope

The owner wants to see **what an agent attempt changed in the code**: the files of its commit and
each file's diff, from the places that already name that commit.

User questions, in first-scan order:

1. Which commit is this, of which step and attempt? (identity line)
2. How big is it, and which files did it touch? (counts, file tree)
3. What changed in this file? (diff of the selected file)
4. Which of these files are SpecFlow's own bookkeeping? (records group, collapsed)

**In scope (first delivery):** a committed managed attempt (`AgentAttemptWork.commit.state ===
'committed'` with a `sha`), the commit compared with its first parent, opened from the Session
(conversation hand-off record, Context) and from the Task history and Activity history. The
existing Session and Task attribution of attempts is used as is.

**Out of scope now (designed only as sources, section 10):** branch comparison, uncommitted
working-tree changes, all attempts of a Session together, Turn changes. No comments, staging,
reverting or editing from the viewer.

## 2. Decisions

| #   | Decision                                                                                                                                                                                                                                                       | Why                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | One shared viewer, `ChangesViewer`, for every source; a host gives it a source and an identity.                                                                                                                                                                | One kind of information, one place of detailed presentation, any number of entry points.                                                                                      |
| D2  | The diff area shows **one selected file at a time**, with Previous file / Next file. No stacked all-files page.                                                                                                                                                | Lazy loading is per file by construction, tree selection equals what is shown, works in a 330 px pane and on a phone, and a 140-file commit costs one mounted diff.           |
| D3  | Layout follows the viewer's **own width** (container query), not the viewport: two columns from 640 px (a 240 px tree and the diff), one column below.                                                                                                         | The viewer opens wide at 1440 (about 800 px, O2), can be narrowed to a 330 px Secondary, fills a phone screen and future full pages.                                          |
| D4  | Session: a **root tab per commit** (label "Changes · 37ca67b"); opening the same commit again activates its tab.                                                                                                                                               | Full Session rule: a root tab's identity is the object it shows (as Result and Work history tabs).                                                                            |
| D5  | Task history and Activity history: **pushed onto the history stack** (Back to the history). From Now's Last completed: replaces the Secondary.                                                                                                                 | Exactly the Feedback view's placement, the established precedent for evidence of one attempt ("dependent detail stays on its root's stack").                                  |
| D6  | Unified by default; Split is offered when the diff column is at least 720 px. The choice is remembered for the user across viewers.                                                                                                                            | At 1440 the wide viewer (O2) gives the diff about 560 px beside the tree: split would show about 35 characters a side. Hiding the tree gives the diff about 800 px and Split. |
| D7  | The tree reuses the Documents tree rows and `commitTree` chain collapsing, with the commit dialog's status letters and tones, plus +N −M counts.                                                                                                               | Same data, same component: the commit dialog and the Documents tree already define how changed paths look.                                                                    |
| D8  | SpecFlow records (`specification.yaml`, `.execution/**`, `tasks/index.yaml`, `tasks/<id>/task.yaml`) are one collapsed group at the bottom.                                                                                                                    | Owner requirement: collapsed but reachable. The history never lists them; the viewer shows a real commit, so it cannot hide paths.                                            |
| D9  | Paths are always repository-relative. The full path is never truncated in the file header (it wraps at `/`); folder labels in the tree may shorten in the middle, with the full path in their tooltip; file names in the tree are never shortened (they wrap). | Three `Program.cs` in different folders must read as three files.                                                                                                             |
| D10 | No line cap. A file over the large-diff threshold shows "Load diff" before rendering; a binary file shows a line, not a diff.                                                                                                                                  | Owner: no arbitrary limit. An explicit load keeps a 40 000-line lockfile from freezing the panel without hiding it.                                                           |
| D11 | The diff renderer is `@git-diff-view/react` restyled to the CodeView look: mono tokens, gutter band, status tints, app theme.                                                                                                                                  | The legacy renderer is proven; its look must be CodeView's, never its own hard-coded dark theme.                                                                              |
| D12 | The conversation and history commit lines carry no file counts or +/−: "Committed · 37ca67b" and **View changes ›**.                                                                                                                                           | The attempt's commit counts mix SpecFlow records with documents; exact counts need the manifest read, which belongs to the viewer, not to every conversation entry.           |
| D13 | No entry point exists where there is no commit (not committed, commit pending or failed, commit without a `sha`).                                                                                                                                              | Prevent, don't recover: the viewer never opens onto "nothing to show".                                                                                                        |

Rejected (history only): a standalone page of rounded cards or accordions with whole diffs and
blue panels (the earlier proposal); all files stacked with sticky headers (D2: needs scroll sync,
virtualisation and a mounted diff per visible file, and fails in a 330 px pane).

## 3. Hosts and entry points

The icon of the commit is the product dictionary's **Commit** (`GitCommitHorizontal`). Entry text
actions use `TextAction chevron="navigate"`: "View changes ›" / "Pokaż zmiany ›".

### 3.1 Session conversation: the hand-off record

In the attempt's hand-off record (`AttemptHandoffEntry`), directly under the lead
("Implementation · Done"), one muted `body-sm` line, before "Handed off to: …":

| State of `commit`                           | Line (en)                                                    | Line (pl)                                                       |
| ------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------- |
| committed with `sha`                        | Committed · `37ca67b` **View changes ›**                     | Zacommitowane · `37ca67b` **Pokaż zmiany ›**                    |
| committed by the owner                      | Committed by you · `37ca67b` **View changes ›**              | Zapisane w commicie przez Ciebie · `37ca67b` **Pokaż zmiany ›** |
| suspended or interrupted (work in progress) | Committed as work in progress · `37ca67b` **View changes ›** | Zapisane jako praca w toku · `37ca67b` **Pokaż zmiany ›**       |
| pending, failed, none, no `sha`             | no line (the notice and Now say it)                          | —                                                               |

The record's layout rule stays: no icon, the action at the end of its line (under it on a narrow
phone). The `sha` is mono. The words come from the existing
`workflowExecution.attemptHistory.committed*` keys. On a split layout the action opens or activates
the tab "Changes · 37ca67b"; below the split width it pushes the viewer over the conversation
(Back "Back to <Session title>" / "Wróć do: <tytuł sesji>"); the Composer draft and the
conversation scroll survive.

### 3.2 Session Context: the Changes section

The Planned-areas row **Files / Changes** becomes a real section **Changes** ("Zmiany"), placed after
**Work** and before **Planned areas**:

- one row per committed attempt of this Session (`session.stepAttempts` with the history's commit),
  newest first: Commit icon, "Implementation · attempt 1" (pl "Implementation · próba 1"), and the
  short `sha` trailing in mono `content-muted`; a work-in-progress commit adds "work in progress" /
  "praca w toku" to its trailing label;
- the row opens the same tab as the conversation's **View changes** for that commit;
- the section is omitted while there is no committed attempt (before Start, a standalone Session, a
  plain chat Session); while the history loads it shows one skeleton row at its final height;
- Planned areas no longer lists Files / Changes (owner decision O3).

On Narrow, Context is pushed from the header; a Changes row pushes the viewer onto the same flow.

### 3.3 Task history and Activity history

The attempt's `CommittedRow` ("Committed · 05f9d80", with its Commit icon) gets **View changes ›**
at the end of the same line. The same component serves the Specification's Activity history
(`WorkflowHistoryEntry`), so both get it. The viewer is **pushed onto the history stack**: on a
split layout the detail header row shows `←` "Back to Task history" / "Wróć do: Historia zadania"
(or Activity history), and Back returns to the history at its scroll with the row's action focused.
On Narrow the history is a stacked screen and the viewer is pushed over it with the header Back.

The history keeps its own rule: the "N changed files" row still lists documents and files and still
never lists SpecFlow records. The changed-files rows do not each link into the viewer (O5).

### 3.4 Now's Last completed (owner decision O1)

Recommended: Now's newest result of a committed attempt gets **View changes ›**. Where Now shows
**Last completed** (the Task's history has the finished attempt, the usual case), it is the first
link of that row, before Session ›; where Now shows the **Last hand-off** with its commit line
("[commit] 3 documents · 3ca401a"), it ends that line. Opened from Now it replaces the Secondary (on a phone, it is pushed
over the Overview or Task page), and Back or Close returns to Now, as the Feedback view does. This
needs the owner to amend "one chevron per block" to "one navigating action per kind of detail".
Until decided the mock shows it in one story only.

### 3.5 Result preview

The Result preview tab already shows "Work committed · sha7"; it gets the same **View changes ›**,
opening the commit's tab beside it (no new rule: it reuses 3.1's action).

## 4. Viewer anatomy

### 4.1 Identity (top of the viewer, every width)

The viewer heads itself (a root tab has no detail header row; pushed in a history it fills the
`detailHeader`). Two lines, no card, no band:

- Line 1, `title-sm`: Commit icon (`sm`, `content-secondary`) and the source title, "Implementation ·
  attempt 1" (the step title from the definition and the attempt number; pl "próba"). Long titles
  wrap; never truncated.
- Line 2, metadata `body-sm` `content-muted`: `CopyableIdentifier` of the short `sha` (copies the
  full `sha`) · "12 files" / "12 plików" · "+140 −37" (the `+` count `status-success`, the `−` count
  `status-danger`, words in the accessible name: "140 lines added, 37 removed"). Where the host does
  not already name the subject (Activity history of a Task attempt), the Task title follows as
  "Task: Migrate ExampleApp". A work-in-progress commit adds "Work in progress, not verified" /
  "Praca w toku, niezweryfikowana" in the attention tone with its words.
- Line 2's end, on a two-column viewer: the **Unified / Split** `SegmentedControl` (size `sm`) and
  the **Hide file tree** icon toggle (pressed while the tree is hidden). On one column neither shows.
- The page toggle **Wrap lines** is an icon action of the screen header per the page-toggle rule
  (in the rail's actions on a split layout, the header's ⋯ on a phone); default off.

### 4.2 Wide pane (two columns, viewer width ≥ 640 px)

```text
┌ rail: Kontekst │ Zmiany · 37ca67b ×                                        [wrap] ┐
│ [commit] Implementation · próba 1                                                 │
│ 37ca67b ⧉ · 12 plików · +140 −37                     [Ujednolicony|Obok siebie] ▯ │
├─────────────────────────┬─────────────────────────────────────────────────────────┤
│ [Filtruj pliki       ]  │ M  Program.cs  +6 −3                ‹  2 z 12  ›  ⧉  ↗  │
│ ▾ examples/ExampleApp   │ examples/ExampleApp/NEvo.ExampleApp.ServiceA.Api/       │
│   ▾ NEvo…Identity.Api  ├─────────────────────────────────────────────────────────┤
│       Program.cs +1−2 M │ @@ -28,7 +28,8 @@ builder.Services.AddNEvo(nevo =>      │
│   ▾ NEvo…ServiceA.Api  │ 28 28   builder.Services.AddNEvo(nevo =>                │
│ ▌     Program.cs +6−3 M │ 30    − // legacy transaction configuration             │
│   ▾ NEvo…ServiceB.Api  │    30 + cqrs.AddTransactionalMessaging();               │
│       Program.cs +4−2 M │ …                                                       │
│ ▸ Rekordy SpecFlow (2)  │                                                         │
└─────────────────────────┴─────────────────────────────────────────────────────────┘
```

- **Opening width (O2)**: opening the viewer (a Session's Changes tab; pushed in Task history or
  Activity history; from Now) sets the Secondary to the widest share the workspace allows, the
  conversation or page keeping its minimum (400 px). At 1440 that is about 800 px: two columns, the
  first code file selected and its diff shown. Dragging the divider afterwards is the user's own
  width; the next opening is wide again.
- Tree column: 240 px at every two-column width; its own scroll; a 1 px `border-subtle` divider to
  the diff column. No inner splitter.
- Diff column: the file header (does not scroll), then the diff (scrolls both ways).
- Hide file tree gives the diff the whole width; the file header's Previous / Next still step
  through files. The tree comes back with the same toggle; the choice is remembered.

### 4.3 Narrow pane (one column, viewer width < 640 px)

The same screen shows identity, filter and tree at full width. Choosing a file **pushes** the
file screen onto the same tab or flow (`changes-file`): its detail header row (split) or stacked
header shows `←` "Back to Changes · 37ca67b" / "Wróć do: Zmiany · 37ca67b" and the file header as
`detailHeader`; Previous / Next replace the file in place, so Back always returns to the tree with
that file's row selected and focused. Unified only.

Resizing never pushes or pops: a file screen pushed in one column stays until Back, and the root
then shows two columns with that file selected if it now has the width.

### 4.4 Phone (375)

Conversation → **Pokaż zmiany** → viewer root (stacked header: Back named for the Session, title
"Zmiany · 37ca67b"; identity; filter; tree) → a file → file screen (Back "Wróć do: Zmiany ·
37ca67b"; file header with the full path wrapping; Previous / Next with "2 z 12"; unified diff
scrolling sideways inside its region, Wrap lines in the header ⋯). Rows and icon actions keep 44 px
touch targets. The floating ☰/⋯ overlap stays as decided (#208).

## 5. Tree rules

- **Rows** are the Documents tree rows (`TreeFolderRow`, `TreeDocumentRow`: their indent, glyph slot,
  selection and roving focus), built by `commitTree` (single-folder chains collapsed into one row,
  "src/Api/Controllers"). A file row: format icon (a registered document: its document-type icon),
  file name, then trailing `+N −M` (mono `body-xs`, success and danger tones) and the status letter
  in its fixed column (A success, M attention, D danger, R info, the commit dialog's tones). The
  trailing parts need a trailing-slot extension of the tree row (component map).
- **Names stay distinguishable at 240 px.** A file name is never truncated: when the name and its
  `+N −M` do not both fit, the counts give way (the status letter always stays; the counts remain
  in the file header and in the row's spoken text). A name that does not fit even without its
  counts **wraps**, breaking after `.`, `-` or `_` or between the words of a camelCase name
  (anywhere as a last resort), and the row grows in height; rename and copy notes under a row
  wrap the same way. A folder label that does not fit
  is shortened in the **middle**, in one style at every level: its first segment, an ellipsis and
  the longest distinguishing tail that fits ("NEvo…Identity.Api", "specs…/tasks/t-04"), with the
  full path in its tooltip. When every changed file
  sits under one folder, that folder ("examples/ExampleApp/") is named once above the tree instead
  of as its first level, saving one indent for every row. Middle truncation and a folder tooltip
  need a tree-row extension (component map).
- **Order**: folders before files, alphabetical, as the Documents tree. All changed files that are
  not SpecFlow records form one tree; registered documents sit in it under their folder.
- **SpecFlow records** follow as one `DisclosureToggle` row "SpecFlow records (3)" / "Rekordy
  SpecFlow (3)", collapsed. Open, it lists them as a tree in the same rows. Their files are never
  prefetched while collapsed.
- **Renamed**: the row sits under the new path, shows the new name, and a muted note line under it
  "Renamed from <old path>" / "Poprzednio: <stara ścieżka>". Copied files read "Copied from …" /
  "Skopiowany z …".
- **Expansion**: with up to 50 non-record files every folder starts open; above that, folders start
  collapsed except the path to the selected file. The user's toggles are kept while the tab lives.
- **Selection**: on open, the first file of the tree in visible order (a non-record file); a commit
  with only records opens the group and selects its first file. The selected row is the tree's
  selected state, not a highlight colour of its own.
- **Tooltip**: every row's full repository path.
- **Filter**: `TreeSearchBar` at the top of the tree column, placeholder "Filter files" /
  "Filtruj pliki"; case-insensitive substring of the full path (old path of a rename too); folders
  with matches open; the records group opens while it holds matches. No match: `TreeSearchEmpty`
  "No files match “{{query}}”" / "Żaden plik nie pasuje do „{{query}}”", description "The filter
  searches file paths." / "Filtr przeszukuje ścieżki plików.", action "Clear filter" / "Wyczyść
  filtr". The identity counts never change with the filter. The selected file stays shown while it
  is filtered out of the tree.

## 6. Diff area rules

- **File header** (WorkspaceFileViewer's header pattern): status letter, file name `label-md`,
  `+N −M`; under it the folder path in mono `body-sm` `content-muted`, wrapping at `/`, never
  truncated; a rename shows "old/path/Name.cs → new/path/Name.cs". Icon actions (ghost
  `IconButton sm`, words as accessible name and tooltip): **Previous file** / **Poprzedni plik**,
  the position "2 of 12" / "2 z 12", **Next file** / **Następny plik** (Previous and Next follow
  the tree's visible order including an open records group, disabled at the ends), **Copy path** /
  **Kopiuj ścieżkę**, and in a Session host **Open current version** / **Otwórz bieżącą wersję**
  (opens the Session's file viewer tab for that path; absent for a deleted file and outside a
  Session).
- **Lines**: unified has an old and a new line-number gutter; split one per side. The gutter is
  CodeView's band (`surface-subtle` over the code surface, `content-muted` numbers). A `+`/`−`
  marker column always shows, so colour never stands alone. The tints are per theme so added and
  removed rows read equally strong, and both stronger than the grey hunk header and split filler
  rows: dark, added `status-success` 10 % and removed `status-danger` 10 % over the surface,
  changed words 25 %; light, added 22 % and removed 11 %, changed words 40 % and 26 % (the success
  hue is lighter against a white field).
- **Hunk headers**: one row on `surface-subtle`, mono `content-muted`, "@@ -28,7 +28,8 @@" and the
  function context Git gives. No hidden-context expansion in the first delivery (O4).
- **Type**: CodeView's mono font, `text-code-md` size and line height; syntax colours from CodeView's
  code highlight (keyword, type and built-in `content-link`; attribute and property
  `content-link-hover`; string `status-success`; number and literal `status-attention`; comment
  `content-muted` italic; function, class and parameter names in the text colour; Markdown headings,
  list markers, inline code and links as CodeView's Markdown). No colour of the library's own
  palettes remains in either theme; language from the file name, unknown files plain. Light and dark
  follow the app theme; the code surface is opaque under Glass.
- **Scrolling**: the diff scrolls on its own both ways; the gutter stays pinned sideways. No wrap by
  default; Wrap lines wraps at the column.
- **Loading**: only the selected file's diff is mounted. After the manifest, the selected file
  loads first, then the next 10 files in visible order are prefetched in batches; collapsed records,
  binary and large files are never prefetched.

## 7. Unified and split

- Default **Unified**; the user's choice is remembered for all viewers on this device.
- **Split** needs a diff column of at least 720 px. Below it, the Split segment is
  `aria-disabled` (still focusable) with the tooltip and description "Split needs a wider panel:
  drag the divider or hide the file tree." / "Widok obok siebie wymaga szerszego panelu: przeciągnij
  separator albo ukryj drzewo plików.", and the diff shows unified; when the width returns, the
  remembered Split comes back by itself.
- One column (viewer < 640 px, every phone): no control, unified only.
- Labels: "Unified" / "Ujednolicony", "Split" / "Obok siebie" (O6).

## 8. States

The identity line keeps its place in every state; skeletons have the final height. When the commit cannot be read, the identity shows the title and the short id only, no skeleton.

| State                                    | Shows (en)                                                                                                                                                                   | pl                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Manifest loading                         | title line real (from the host) and the short id; the other facts of the meta line a skeleton, the header as tall as loaded; 6 tree skeleton rows; diff skeleton of 12 lines | —                                                                                                                          |
| File diff loading                        | real file header; 12 skeleton lines in the diff                                                                                                                              | —                                                                                                                          |
| File diff failed                         | `InlineNote` danger in the diff: "The diff of this file could not be loaded." **Retry**                                                                                      | "Nie udało się wczytać diffu tego pliku." **Spróbuj ponownie**                                                             |
| Commit not in the repository             | `EmptyState`: "This commit is not in the repository" / "Commit 37ca67b is not on any branch of this checkout any more, for example after a rewrite of the branch." No retry. | "Tego commita nie ma w repozytorium" / "Commita 37ca67b nie ma już w tym repozytorium, na przykład po przepisaniu gałęzi." |
| Git or repository unavailable            | `EmptyState`: "The repository cannot be read right now" / the Runtime's reason; **Retry**                                                                                    | "Nie można teraz odczytać repozytorium"; **Spróbuj ponownie**                                                              |
| Not allowed                              | `EmptyState`: "You cannot view this repository's files."                                                                                                                     | "Nie możesz przeglądać plików tego repozytorium."                                                                          |
| Binary file                              | "Binary file, no text diff. 12 KB → 14 KB."                                                                                                                                  | "Plik binarny, bez diffu tekstowego. 12 KB → 14 KB."                                                                       |
| Large file (over the threshold)          | "This diff is large: 4 210 lines changed." **Load diff**                                                                                                                     | "Ten diff jest duży: zmieniono 4210 wierszy." **Wczytaj diff**                                                             |
| Renamed, content unchanged               | "Renamed without content changes."                                                                                                                                           | "Zmieniono nazwę bez zmian w treści."                                                                                      |
| Mode only                                | "Only the file mode changed: 100644 → 100755."                                                                                                                               | "Zmienił się tylko tryb pliku: 100644 → 100755."                                                                           |
| Submodule or symlink                     | "Submodule commit changed: a1b2c3d → e4f5a6b." / "Symbolic link target changed: old → new."                                                                                  | "Zmienił się commit submodułu: …" / "Zmienił się cel dowiązania: …"                                                        |
| Added / deleted file                     | the whole file as added / removed lines (the threshold applies)                                                                                                              | —                                                                                                                          |
| Empty commit                             | `EmptyState` inline: "This commit changed no files."                                                                                                                         | "Ten commit nie zmienił żadnych plików."                                                                                   |
| Only SpecFlow records                    | records group open, first selected; quiet line under the identity: "Only SpecFlow records changed."                                                                          | "Zmieniły się tylko rekordy SpecFlow."                                                                                     |
| Filter without match                     | section 5                                                                                                                                                                    | section 5                                                                                                                  |
| 100+ files                               | folders collapsed but the selected path; counts exact; prefetch limited to 10 ahead                                                                                          | —                                                                                                                          |
| Not committed, pending, failed, no `sha` | no entry point (D13)                                                                                                                                                         | —                                                                                                                          |

**Large-diff threshold** (for the implementer): a file is large when its manifest `additions +
deletions` exceed **2 000 lines** or its patch exceeds **256 KB**. Load diff renders it in full;
the loaded state lasts while the tab lives. A commit is immutable, so the manifest and patches are
read once per `sha` and never refreshed; there is no stale state.

Stress cases the mock must render: a path of eight folders with 40-character names; a step title of
120 characters; three `Program.cs`; a 140-file commit; a minified line of 20 000 characters
(scrolls, never wraps the gutter); a phone at 375 for each.

## 9. Keyboard and accessibility

- Tree: `role="tree"` with roving focus (`useRovingTree`): Up/Down, Left/Right collapse/expand,
  Home/End, Enter or Space selects the file (two columns: shows it, focus stays in the tree; one
  column: pushes the file screen and focus moves to the file name). The selected row is
  `aria-selected`. Status letters have names ("Modified", "Zmodyfikowany"; Added, Deleted, Renamed);
  counts read "6 lines added, 3 removed".
- **Alt+↓ / Alt+↑** go to the next / previous file while focus is in the viewer outside the filter
  field; the buttons show them in their tooltips.
- The diff is a focusable scroll region named "Diff of examples/…/Program.cs"; `+`/`−` markers are
  in the text, not only in colour.
- Back returns focus to the row or action that opened the screen. Errors are passive `InlineNote`s
  (no live region). The disabled Split keeps focus and announces its reason.

## 10. Future sources

`ChangesViewer` takes a **source** and a host-supplied **identity**; tree, diff, states and
keyboard do not depend on the source.

| Source                    | Identity header                                                                                     | Freshness                                                        | Later entry points                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `commit` (now)            | Commit icon, "Implementation · attempt 1", `sha`                                                    | immutable by `sha`                                               | section 3                                                                                                                          |
| `range` (base → head)     | Changes icon (`GitCompare`), "main → feature/x" with both `sha`s copyable                           | immutable when both are `sha`s; a ref is resolved once and named | Repository's View incoming commits, the update preview of #264 (replacing its copyable `git diff`), a Specification's whole branch |
| `working-tree`            | Uncommitted files icon (`FileDiff`), "Uncommitted · <branch>", "Read 10:42"                         | live: re-read on focus, with the read time                       | Repository's Working tree **View changes**, the Specification's Changes area (`/specs/:specId/changes`)                            |
| `commits` (Session total) | Session icon, "All changes of this session", "3 commits" with the commits listed under a disclosure | immutable by its `sha`s                                          | Session Context's Changes section header ("All changes")                                                                           |
| `turn`                    | needs its own design: no historical file contents are stored per Turn                               | —                                                                | a Turn's Work block                                                                                                                |

Tab identity is the source key (`commit:<sha>`, `range:<base>..<head>`, …). A future full-width
host (the Changes area) uses the same component; the two-column layout then simply has more width.

## 11. Data the UI needs

There is no diff read today (`CheckoutGitApi` has state and commit only). The UX depends on these
facts, keyed by commit `sha` and path; the exact contract belongs in `docs/reference/api/`.

- **Manifest** per commit: the commit's `sha` and first parent (an empty tree for a root commit);
  per file `path`, `previousPath`, `status` (added, modified, deleted, renamed, copied, type change),
  `additions`, `deletions`, `binary`, `oldMode`/`newMode`, `oldSize`/`newSize` (binary and threshold
  lines), `kind` (`code` | `document` | `specflow-record`, the Engine's existing grouping),
  `documentType` when registered (its icon); totals. Errors as codes for: commit not found, Git
  unavailable, not allowed.
- **Patches**: a batch read for a list of paths of one commit, each the unified patch with hunk
  headers, or `tooLarge` with its size unless the read asks for it in full.
- Host identity (step title, attempt, subject, work-in-progress, by owner) comes from the existing
  history items; the viewer reads nothing of the workflow.

## 12. Component and ownership map

| Region                      | Decision                                                                                                                                                                          | Owner                                         | Blocks                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------- |
| Viewer composition          | product-owned composition, `features/git` capability (viewer, sources, stacks)                                                                                                    | specflow-ui                                   | —                           |
| Tree rows                   | reuse `TreeFolderRow` / `TreeDocumentRow`; extend them with a trailing change summary slot, middle truncation of a folder label and a folder path tooltip                         | specflow-ui `shared/document-tree`            | yes, for the tree           |
| Tree building, status tones | reuse `commitTree` and the commit dialog's status tones, moved to a shared place                                                                                                  | specflow-ui `features/git`                    | —                           |
| Filter, empty filter        | reuse `TreeSearchBar`, `TreeSearchEmpty`                                                                                                                                          | specflow-ui                                   | —                           |
| Unified / Split             | reuse `SegmentedControl`; add a reusable option state `aria-disabled` with a reason                                                                                               | nevo-ui (DS extension)                        | yes, for Split below 720 px |
| Identity                    | `CopyableIdentifier`, typography tokens, Commit icon from `productIcons`                                                                                                          | existing                                      | —                           |
| File header                 | WorkspaceFileViewer's header pattern (product)                                                                                                                                    | specflow-ui                                   | —                           |
| Diff                        | `@git-diff-view/react` + lowlight behind a `shared/diff-view` wrapper on CodeView tokens                                                                                          | specflow-ui `shared`                          | —                           |
| States                      | `EmptyState`, `InlineNote`, `Skeleton`, `Button`                                                                                                                                  | nevo-ui                                       | —                           |
| Session tab, Task/Spec push | `defineSecondaryStack` screens `changes` and `changes-file`; history stacks get both screens                                                                                      | specflow-ui                                   | —                           |
| Opening width (O2)          | a Secondary screen asks for the widest presentation when it opens (dynamic split; the Task page's fixed split)                                                                    | nevo-ui `AppWorkspace` (DS extension)         | yes, for O2                 |
| Screen header title         | a stacked or pushed screen's header title (and Back label) from its params: "Zmiany · 37ca67b", the file name; the mock keeps the titles of the viewer shown last in module state | nevo-ui `defineSecondaryStack` (DS extension) | no (mock workaround)        |
| File-type glyphs            | no shared file-type glyph mapping exists (binary, image, lockfile, symlink, submodule); rows use the code, document and record glyphs                                             | specflow-ui                                   | —                           |

## 13. Storybook story matrix (mock)

Title `SpecFlow/Screens/Changes viewer (mock)`, fixtures in a `*.stories-support.tsx`: the three
`Program.cs` commit (3 code files, 2 records), a 140-file commit and a states commit. Interactive
stories start in the real Managed Session and Full Task screens with fake services.

| #   | Story                     | Viewport | Theme | Locale | Demonstrates                                                                                                                                                                                                                                    |
| --- | ------------------------- | -------- | ----- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `SessionOpensChanges`     | 1440     | dark  | pl     | Managed Session; play clicks **Pokaż zmiany** in the hand-off record: tab "Zmiany · 37ca67b" opened wide (O2), tree + unified, first file selected; picks the second `Program.cs`; Context's Changes row activates the same tab (no duplicate). |
| 2   | `SessionSplitWide`        | 1440     | light | en     | Story 1's tab with the splitter at its maximum and the tree hidden: Split; then the tree shown again: Split disabled with its reason.                                                                                                           |
| 3   | `SessionPhone`            | 375      | dark  | pl     | Conversation → Pokaż zmiany → tree → file → Next file → Back to the tree (row focused) → Back to the conversation.                                                                                                                              |
| 4   | `TaskHistoryOpensChanges` | 1440     | light | pl     | Full Task with Task history open; **Pokaż zmiany** on "Zacommitowane · 3f9a1c7" pushes the viewer, opened wide; Back returns to the history at its scroll.                                                                                      |
| 5   | `TaskPhone`               | 375      | light | en     | Task page → history toggle → View changes → tree → file; the Back labels along the way.                                                                                                                                                         |
| 6   | `LastHandoffOpensChanges` | 1440     | dark  | en     | O1 preview: Now's Last completed **View changes ›** → viewer replaces the Secondary; Close returns to Now.                                                                                                                                      |
| 7   | `NarrowPane`              | 1440     | dark  | en     | Viewer in a 480 px Secondary (one column): tree, pushed file screen with the detail header row; widening shows two columns with the file selected.                                                                                              |
| 8   | `LargeCommit`             | 1440     | dark  | en     | 140 files: collapsed folders, counts, filter "Program" → three rows, then a filter without match.                                                                                                                                               |
| 9   | `FileStates`              | 1440     | light | en     | One commit, a control to select: renamed only, binary, mode only, added, deleted, large (Load diff), per-file error with Retry, submodule.                                                                                                      |
| 10  | `Loading`                 | 1440     | dark  | en     | Manifest skeleton, then file diff skeleton (loaders held).                                                                                                                                                                                      |
| 11  | `CommitUnreadable`        | 1440     | light | pl     | Commit not in the repository; Git unavailable with Retry; empty commit; only SpecFlow records.                                                                                                                                                  |
| 12  | `PhoneStress`             | 375      | dark  | pl     | Long paths, a 120-character step title, a work-in-progress commit, Wrap lines on, a 20 000-character line.                                                                                                                                      |

Every story is reviewed in both themes for contrast of the added/removed tints and syntax colours
before owner review; the matrix lists the theme each story is captured in.

## 14. Owner decisions

1. **O1 Now entry.** Add **View changes ›** to Now's Last completed, as its first link before
   Session › (and to the Last hand-off's commit line where Now shows that; opens like View feedback). Recommendation: yes, amending "one chevron per block" to "one navigating action
   per kind of detail"; the latest commit is most often looked at from Now.
2. **O2 Opening width — decided: "Changes tab opens wide".** Opening the viewer sets the Secondary
   to the widest share the workspace allows (the conversation or page keeps its minimum), so at
   1440 it shows two columns with the first code file's diff; Split is reached by hiding the tree.
   This amends the "new tab opens 50/50" rule for Changes tabs and needs a DS hook: a Secondary
   screen (root tab or pushed screen) asking for the widest presentation when it opens, on the
   dynamic split and on the Task page's fixed split alike. The mock presses End on the splitter
   and switches the Task page to the dynamic split while the viewer shows.
3. **O3 Planned-area row.** Replace Context's planned "Files / Changes" with the real Changes section
   and drop the placeholder (browsing the Session's files stays reachable from file references).
   Recommendation: yes.
4. **O4 Hidden context.** Expanding unchanged lines around hunks needs both file versions from the
   Runtime. Recommendation: defer; patches with Git's default 3 lines of context first.
5. **O5 History file rows.** Whether each "N changed files" row in the history opens the viewer at
   that file. Recommendation: not now; one **View changes** per commit.
6. **O6 Polish labels.** "Ujednolicony" / "Obok siebie" for Unified / Split, "Rekordy SpecFlow" for
   SpecFlow records, "Pokaż zmiany" for View changes. Recommendation: accept, or give the words you
   use. The existing commit labels stay as they are for now; they say the same thing three ways:
   "Committed · 3f9a1c7" / "Zacommitowane · 3f9a1c7" (Task history, the conversation's hand-off
   record), "Work committed" / "Praca zatwierdzona" (Now's Last hand-off) and "Work committed" /
   "Praca zacommitowana" (the attempt notice). Owner: one wording.
7. **O7 Counts in the conversation.** The hand-off record shows "Committed · 37ca67b" without "3
   files · +11 −7" (D12; the prototype had them). Recommendation: no counts there; the viewer's
   identity line has the exact ones.
