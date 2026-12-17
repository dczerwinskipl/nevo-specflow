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
  - hand-off
  - secondary
  - storybook
read_when:
  - implementing or reviewing the Changes viewer of an agent attempt commit (#418)
  - changing the attempt hand-off record in the Session conversation
  - adding an entry point that shows what a commit, branch or checkout changed
  - building the Storybook mock of the Changes viewer
  - planning the Runtime read of a commit's changed files and patches
summary: >
  Proposal (round 2): one shared Changes viewer, a scrolling list of collapsible file diffs with
  Jump to file, one sticky toolbar and progressive diff loading, first opened for a managed
  attempt's commit from the Session and from Task and Activity history; the redesigned hand-off
  record of the Session conversation (status, commit, next step) with its full state inventory;
  hosts, copy (en/pl), states, data the UI needs, component map and the Storybook story matrix.
related:
  - ideas.specflow-ui
  - product.specflow.ui.full-session
  - product.specflow.ui.workflow-execution
  - product.specflow.ui.interaction-model
  - design-system.implementation.react.secondary-navigation
  - ideas.specflow-ui.navigation-route-model
---

# Changes viewer UX contract (#418)

`status: draft`, round 2. The owner rejected round 1 (a permanent file tree beside one file's
diff, PR #425) and kept its architecture: one shared viewer for every source, its hosts and entry
points, the renderer, the SpecFlow records group, the data needs and the DS gaps. This round
replaces the viewer's composition and the Session's hand-off record. Once the owner accepts the
mock and it ships, the accepted rules move into
[Full Session](../../product/specflow/ui/full-session.md) and
[Manual workflow execution](../../product/specflow/ui/workflow-execution.md) (its "The hand-off
record" section is replaced by section 11 here), and this note keeps only what is still open.

## 1. Goal and scope

The owner wants to see **what an agent attempt changed in the code**, usually the whole commit
in one pass, from the places that already name that commit.

User questions, in first-scan order:

1. Which commit is this, of which step and attempt? (identity)
2. How big is it? (files changed, lines added and removed)
3. What changed, file after file? (the list of file diffs, read by scrolling)
4. Where is a particular file? (Jump to file)
5. Which of these files are SpecFlow's own bookkeeping? (records group, collapsed)

**In scope (first delivery):** a committed managed attempt (`AgentAttemptWork.commit.state ===
'committed'` with a `sha`), the commit compared with its first parent, opened from the Session
(the conversation's hand-off record, Context) and from the Task history and Activity history; the
redesign of the hand-off record (section 11).

**Out of scope now (designed only as sources, section 12):** branch comparison, uncommitted
working-tree changes, all attempts of a Session together, Turn changes. No comments, Viewed marks,
staging, reverting or editing from the viewer.

## 2. Decisions

| #   | Decision                                                                                                                                                                                                                                     | Why                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | One shared viewer, `ChangesViewer`, for every source; a host gives it a source and an identity.                                                                                                                                              | One kind of information, one place of detailed presentation, any number of entry points.                                                  |
| D2  | The viewer is **one scrolling list of collapsible file diffs**, one under another, with **Jump to file** in the toolbar. No permanently visible file tree.                                                                                   | Owner (round 1): a review goes through the whole commit; the diff is the whole panel; the same model works at 1440 and on a phone.        |
| D3  | Diffs load **progressively** (legacy model): the manifest first, then patches for expanded files near the viewport, explicit expand or jump first, background batches after; collapsed files never mount the renderer.                       | Legacy Nevo did this; a 140-file commit costs only what is on screen.                                                                     |
| D4  | Session: a **root tab per commit**; opening the same commit again activates its tab. Task history and Activity history: **pushed onto the history stack**. From Now (O1): replaces the Secondary.                                            | Full Session rule (a root tab's identity is its object) and the Feedback view's placement for evidence of one attempt. Kept from round 1. |
| D5  | The viewer **opens wide** (the Secondary at its widest share, the conversation or page keeping 400 px); **Full width** in the toolbar hides the Primary until restored.                                                                      | O2 (owner, round 1) stays; Full width is the owner's "expand" (section 4.4).                                                              |
| D6  | **Unified** always; **Split** is offered only while the viewer is at least 1 100 px wide (at 1440 that means Full width). The choice is remembered per device.                                                                               | Below 1 100 px a side holds fewer than about 65 characters of code: round 1 showed Split there is not useful.                             |
| D7  | The **sha is shown once**, in the viewer's identity, copyable. Tab labels and Back labels never carry it.                                                                                                                                    | Round 1 showed it in the tab and the header.                                                                                              |
| D8  | **One count everywhere:** "N files changed" counts every file of the commit, SpecFlow records included, and so do the +/− totals; the list shows the other files as cards and the records as one group whose header carries its count.       | Header, picker and list always add up (round 1: "5 files" in the header, 3 in the tree).                                                  |
| D9  | A path is shown as **folder muted + file name strong**; the full path is always _available_ (tooltip, accessible name, Copy path, the file's ⋯ menu) and is shortened on screen from the middle of the folder, never in the file name first. | Owner: available, not always displayed; three `Program.cs` still read as three files because their folders stay visible.                  |
| D10 | Status letter (A, M, D, R, C, T) **leads** and the `+N −M` counts **trail**, in the same places in a file header and a picker row.                                                                                                           | Round 1 placed them differently in the tree and the header.                                                                               |
| D11 | No line cap. A file over the large-diff threshold shows **Load diff** inside its card; binary and other non-text changes are one line inside the card.                                                                                       | Owner: no arbitrary limit; an explicit load keeps a 40 000-line lockfile from freezing the panel.                                         |
| D12 | The renderer is `@git-diff-view/react` + lowlight behind a product wrapper, with the token choices of section 7 (lighter hunk headers, readable gutter, divided split).                                                                      | The legacy renderer is proven; its look is defined here, not inherited from the library.                                                  |
| D13 | No entry point exists where there is no commit with a `sha`.                                                                                                                                                                                 | Prevent, don't recover: the viewer never opens onto "nothing to show".                                                                    |
| D14 | The Session's **hand-off record** is three rows: what happened (with ⋯), the commit (View changes), the next step or Session. Specification and Task routes move to ⋯ (section 11).                                                          | Owner (round 1): the record says what happened and what's next; it is not another navigation menu.                                        |

Rejected (history only): a permanent tree beside one selected file with Previous / Next (round 1;
the diff got about 37 % of the screen and every file needed a click); a standalone page of
rounded cards with blue panels (the earlier proposal).

## 3. Hosts and entry points

The icon of a commit is the product dictionary's **Commit** (`GitCommitHorizontal`). Entry text
actions read "View changes ›" / "Pokaż zmiany ›".

### 3.1 Session conversation

The hand-off record's commit row (section 11). On a split layout it opens or activates the
Session's root tab for the commit; without a split (phone, desktop under 840 px) it pushes the
viewer over the conversation (Back "Back to <Session title>" / "Wróć do: <tytuł sesji>"); the
Composer draft and the conversation scroll survive.

The root tab's label is "Changes · <step> · attempt <n>" ("Changes · Implementation · attempt 2"
/ "Zmiany · Implementation · próba 2"), with the same separator and attempt words as the screen
title. No sha (D7). The tab sizes to its content up to the strip's cap for every root tab (240 px,
as the Task key and Work history tabs). When the label is wider, only the step name is shortened,
at its end ("Zmiany · Impleme… · próba 2"); "Changes" and the attempt part stay whole. The strip's
tooltip and the tab's accessible name are the label it shows: a root tab cannot carry a longer
description today (DS gap, section 14).

### 3.2 Session Context: the Changes section

Kept from round 1. A section **Changes** ("Zmiany") after **Work** and before **Planned areas**:
one `ContextNavigationRow` per committed attempt of this Session, newest first, Commit icon,
"Implementation · attempt 1" (pl "próba 1") and a work-in-progress commit's secondary line "Work
in progress" / "Praca w toku". The row opens the same tab as the conversation's **View changes**.
The section is omitted while there is no committed attempt; while the history loads it shows one
skeleton row at its final height. Planned areas no longer lists Files / Changes (O3). On a phone,
Context is pushed from the header; a Changes row pushes the viewer on the same flow.

The Context row does not show the sha either: the step and attempt identify the commit within the
Session, and the viewer shows the sha.

### 3.3 Task history and Activity history

Kept from round 1. The attempt's `CommittedRow` ("Committed · 05f9d80") gets **View changes ›** at
the end of its line; the same component serves the Specification's Activity history. The viewer is
pushed onto the history stack: the detail header row shows `←` "Back to Task history" / "Wróć do:
Historia zadania" (or Activity history), and Back returns to the history at its scroll with the
row's action focused. The history keeps its own rule: its "N changed files" rows never list
SpecFlow records and do not each open the viewer (O5).

### 3.4 Now's Last completed (O1, open)

Recommended: Now's newest committed result gets **View changes ›**, the first link of the Last
completed row before Session ›, or at the end of the Last hand-off's commit line where Now shows
that. Opened from Now it replaces the Secondary (pushed over the page on a phone); Back or Close
returns to Now, as the Feedback view does. Until decided the mock shows it in one story only.

### 3.5 Result preview

The Result preview tab's "Work committed · sha7" gets the same **View changes ›**, opening the
commit's tab beside it.

### 3.6 Where the hand-off record's look does not apply

Now's Last hand-off and Last completed and the history's attempt rows are different components
with their own established rules (one chevron per block on Now; a timeline in the history). They
share with the hand-off record only: the Commit icon, the short sha in mono, **View changes ›**
and the hand-off tones (done, blocking, waiting). They do not adopt the three-row card: Now is a
summary block and the history a timeline, and neither is a conversation event.

## 4. Viewer anatomy

### 4.1 Regions, top to bottom

```text
┌ Zmiany · Implementation, próba 2 ×                                                 ┐
│ 37ca67b ⧉   Zmieniono 5 plików  +14 −11                                            │  identity (scrolls away)
├────────────────────────────────────────────────────────────────────────────────────┤
│ [☰ Przejdź do pliku ▾]                                       [⫼] [↩] [⇕] [⤢]       │  toolbar (sticky)
├────────────────────────────────────────────────────────────────────────────────────┤
│ ▾ M  src/Identity.Api/ Program.cs                                 +4 −2   ⧉   ⋯    │  file header (sticky)
│   @@ -28,7 +28,9 @@ builder.Services.AddNEvo(nevo =>                               │
│ 28 28    builder.Services.AddNEvo(nevo =>                                          │
│ 30     − cqrs.UseLegacyOutbox();                                                   │
│    30  + cqrs.AddTransactionalMessaging();                                         │
├────────────────────────────────────────────────────────────────────────────────────┤
│ ▸ M  src/ServiceA.Api/ Program.cs                                 +4 −4   ⧉   ⋯    │
│ ▸ M  src/ServiceB.Api/ Program.cs                                 +4 −2   ⧉   ⋯    │
│ ▸  Rekordy SpecFlow  2                                                             │  group header band
└────────────────────────────────────────────────────────────────────────────────────┘
```

1. **Identity** (scrolls away; never sticky), **one row in every host**: the short sha as
   `CopyableIdentifier` (mono, copies the full sha), then `body-sm` `content-secondary` "5 files
   changed" / "Zmieniono 5 plików", `+14` in `status-success` and `−11` in `status-danger`
   (accessible text "14 lines added, 11 removed"); no separator dot. The attempt's title is
   already named by the host (the Session's header and the tab, or the stacked or pushed screen's
   header), so the viewer never repeats it. A work-in-progress commit adds a second line "Work in
   progress, not verified" / "Praca w toku, niezweryfikowana" in the attention tone. Where the host
   does not already name the subject (Activity history of a Task attempt), the row ends with
   "Task: <title>". An empty commit shows the sha only (its state says "No files changed").
2. **Toolbar** (sticky at the top of the viewer's scroll), one row, every diff-wide action and
   nothing else: section 4.3.
3. **File list**: one card per non-record file, in tree order (depth first, folders before files,
   alphabetical by path, as the picker groups them), then the **SpecFlow records** group. Each
   card's header is sticky under the toolbar while its card is on screen. Sections 5 and 8.

The viewer has one vertical scroll (the Secondary body); each expanded card's code scrolls
sideways on its own, its gutter pinned.

### 4.2 Widths

The viewer adapts to its **own width** (container), the workspace's split decides only where the
title sits (4.1):

| Viewer width | File header                     | Gutter (unified)           | Split offered |
| ------------ | ------------------------------- | -------------------------- | ------------- |
| ≥ 1 100 px   | one line                        | old and new number columns | yes           |
| 640–1 099 px | one line                        | old and new number columns | no            |
| < 640 px     | two lines at most (section 5.1) | one number column          | no            |

At 1440 the viewer opens at about 750 px (D5): one-line headers, unified. Full width gives it
about 1 150 px: Split becomes available.

### 4.3 Toolbar

Left to right; icon actions are ghost `IconButton sm` with their words as accessible name and
tooltip, toggles show their pressed state; 44 px touch targets on coarse pointers.

| Control                   | en / pl                                                              | Where                                            | Behaviour                                                                                                                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Jump to file ▾ (button)   | "Jump to file" / "Przejdź do pliku"                                  | always; fills the free width on a phone          | opens the picker (section 6)                                                                                                                                                                                                                                             |
| Split view (toggle)       | "Split view" / "Widok obok siebie"                                   | only while the viewer is ≥ 1 100 px              | unified ↔ split; remembered per device; when the viewer narrows below 1 100 px the control leaves and the diff shows unified, and the remembered Split comes back with the width                                                                                         |
| Wrap lines (toggle)       | "Wrap lines" / "Zawijaj wiersze"                                     | always, also on a phone                          | section 7.4; remembered per device separately for narrow (< 840 px) and wide layouts (the Documents source editor's rule); default off on wide, on on narrow                                                                                                             |
| Collapse all / Expand all | "Collapse all" / "Zwiń wszystkie", "Expand all" / "Rozwiń wszystkie" | always                                           | one button whose label and icon say what it does (fold-vertical / unfold-vertical, never a glyph that reads as Close): Collapse all while any card is expanded, else Expand all; applies to the cards of open groups (the records' cards only while their group is open) |
| Full width (toggle)       | "Full width" / "Pełna szerokość"                                     | only where the workspace splits (not on a phone) | section 4.4                                                                                                                                                                                                                                                              |

No ⋯ overflow in the toolbar: four controls fit at 330 px, three on a phone.

### 4.4 Full width

- **Session (split):** pressed, the Primary (header and conversation) is hidden and the Secondary,
  with its tab strip, takes the whole workspace; pressed again, the previous ratio comes back.
  Switching to another root tab, closing the tab or leaving the Session restores the split
  (Full width belongs to the viewer screen, not to the workspace).
- **Task page and Activity (pushed on the history stack):** the same: the Task page is hidden
  while the viewer shows Full width; Back restores the split and returns to the history.
- **Phone, desktop under 840 px:** no control; the viewer already is the whole screen.
- Keyboard: the toggle's state is `aria-pressed`; focus stays on it. Esc does not leave Full
  width (Esc closes the picker and menus only).

`AppWorkspace` has no such capability today (only the dynamic and fixed splits and the 400 px
Primary minimum): a DS extension, section 14.

### 4.5 Phone (375 × 812)

Conversation → **View changes** in the hand-off record → viewer pushed over the conversation:
stacked header (Back named for the Session, title "Implementation · attempt 2", ⋯ with the Session's
own actions), then the identity row (sha ⧉ · 5 files changed +14 −11, 28 px), the sticky toolbar
([Jump to file ▾] [Wrap] [Collapse all], 44 px), the first card's header (two lines at most, 48 px)
and its first hunk.

**Budget:** from the bottom of the stacked header to the first hunk header at most **120 px**
(about 15 % of 812): 28 + 44 + 48. Once scrolled, only the toolbar (44) and the current card's
header (48) stay: 92 px.

## 5. File cards

### 5.1 File header

The header is one button (the card's disclosure, `aria-expanded`), except its trailing actions.

- **Order:** chevron (▸ / ▾), status letter in a fixed 1-character column (A `status-success`, M
  `status-attention`, D `status-danger`, R and C `status-info`, T `content-secondary`; spoken
  "Added", "Modified", "Deleted", "Renamed", "Copied", "Type changed"), the path, then trailing
  `+N −M` (mono `body-sm`, success and danger tones, a zero side left out: "+11", spoken "11
  lines added, 0 removed"; each status letter has its word as tooltip), then the
  per-file actions.
- **Path, viewer ≥ 640 px, one line:** the folder ("src/Identity.Api/") in mono `body-sm`
  `content-muted`, then the file name in `label-md` `content-primary`.
- **Path, viewer < 640 px, two lines at most:** line 1 the folder (mono `body-sm`, the smallest
  text token, muted, so it reads smaller than the name); line 2 status letter, file name, counts
  and actions. A file at the repository root has one line.
- **Shortening, one rule** for the file header and the picker's folder headings (popover and
  sheet), never inside a word: whole folders leave from the middle first
  ("examples/…/NEvo.ExampleApp.Identity.Api/"), then the first folder too
  ("…/NEvo.ExampleApp.Identity.Api/"); a last folder that alone does not fit loses words from its
  left at a ".", "-" or "_" ("…/…Identity.Api/"). A name that does not fit is shortened in its
  middle at word boundaries (camelCase, ".", "-", "_"), its extension kept
  ("Messaging…Configuration.cs"), and the folder then shows only "…/".
- **Full path:** the header's tooltip and accessible name ("Program.cs, src/Identity.Api, modified,
  4 lines added, 2 removed, collapsed"), Copy path, and the first line of the file's ⋯ menu, which
  shows it whole (wrapping at `/`).
- **Per-file actions**, on the same row, never a row of their own:
  - viewer ≥ 640 px: **Copy path** (icon `copy`, "Copy path" / "Kopiuj ścieżkę") and ⋯;
  - viewer < 640 px: ⋯ only.
  - ⋯ ("File actions" / "Akcje pliku"): the full path (text), **Copy path**, in a Session host
    **Open current version** / "Otwórz bieżącą wersję" (the Session's file viewer tab; absent for a
    deleted file and outside a Session).
- **Renamed or copied:** the header shows the new path; the expanded card's first line, inside the
  card above the first hunk, says "Renamed from src/Old/Name.cs" / "Poprzednio: src/Old/Name.cs"
  ("Copied from …" / "Skopiowano z …"), muted `body-sm`, wrapping at `/`.
- **Height:** collapsed card 40 px (wide) or 48 px (two lines); the header keeps that height when
  sticky.

### 5.2 Card body (expanded)

The diff (section 7) or, in place of it, one muted line in the card with its action (section 9's
file states). A collapsed card renders only its header and never mounts the renderer.

### 5.3 Initial expansion

- At most **50 non-record files and at most 3 000 changed lines** (sum of their additions and
  deletions, large files of section 9 left out because they show Load diff): every card starts
  expanded.
- Above either: every card starts collapsed except the first.
- The SpecFlow records group always starts collapsed (open when the commit has only records); its
  cards start collapsed when it opens.
- A large file (section 9) starts expanded or collapsed by the same rule, but its body shows Load
  diff, not the diff.
- The user's toggles are kept while the tab (or pushed screen) lives.

### 5.4 SpecFlow records group

After the last card, the **grouped-list header band** (`OperationalGroupHeader`, the one group
header of the Specifications, Tasks and Overview lists), full width with square corners, its
chevron on the cards' chevron column and its label on their path column: disclosure chevron,
"SpecFlow records" / "Rekordy SpecFlow", count "2" (the picker's records heading uses the same
"label count" form). No tone. Open, its cards (`specification.yaml`, `.execution/**`,
`tasks/index.yaml`, `tasks/<id>/task.yaml`) follow it in the same form as every other card. It
never looks like a link and never navigates. Its files are never fetched while it is closed.

## 6. Jump to file

### 6.1 Surface

- Viewer ≥ 640 px: a `Popover` anchored to the button, the viewer's width minus 24 px, at least
  360 px and at most 720 px (long folder headings stay whole where there is room), at most 60 %
  of the viewport high, its list scrolling inside.
- Viewer < 640 px or a coarse pointer: a bottom sheet (`Drawer side="bottom"`), its heading the
  identity title (whole, wrapping) and "5 files changed", rows at 44 px.

### 6.2 Contents

- **Search** (`TreeSearchBar`, "Find a file" / "Znajdź plik") when the commit has more than 8
  files; focused on open with a fine pointer, not on a phone (the keyboard would cover the list).
  Case-insensitive substring of the full path, and of the old path of a rename.
- **Grouped list**, in the list's order: a folder heading (mono `body-sm` `content-muted`, the
  folder path shortened by the rule of 5.1, full in its tooltip) and its files as rows: status letter,
  file name (`body-md`), trailing `+N −M` (D10). The records follow under the heading "SpecFlow
  records 2" (the group header's form); their rows are listed even while the group is closed in the viewer.
- The row of the card currently at the top of the viewer is marked (`aria-current`, the selected
  row surface).
- No match: `TreeSearchEmpty` "No files match “{{query}}”" / "Żaden plik nie pasuje do „{{query}}”",
  action "Clear search" / "Wyczyść wyszukiwanie".
- The counts in the sheet heading and the viewer never change with the search.

### 6.3 Choosing a file

Closes the picker, opens the records group when needed, expands the card if collapsed, scrolls so
its header sits right under the toolbar, gives its patch the first place in the loading queue and
moves focus to its header: the whole header row shows the selected-row surface for a moment, and
the focus ring (around the whole row) shows for keyboard use only. Keyboard: Up / Down through rows (headings skipped), Enter chooses,
Esc closes and returns focus to the button.

## 7. Renderer

### 7.1 Type and colours

- CodeView's mono font, `text-code-md` size and line height; syntax colours from CodeView's code
  highlight (keyword, type and built-in `content-link`; attribute and property
  `content-link-hover`; string `status-success`; number and literal `status-attention`; comment
  `content-muted` italic; names in the text colour; Markdown as CodeView's). No colour of the
  library's palettes remains in either theme. The code surface is opaque under Glass.
- Added and removed rows: dark, `status-success` 10 % and `status-danger` 10 % over the surface,
  changed words 25 %. Light: pale rows of equal lightness in the two status hues (GitHub's light
  diff is the reference feel), derived from the status tokens by lightness and chroma (rows
  oklch L 0.965, changed words L 0.88–0.89, the changed rows' gutter L 0.93), so added and removed
  rows weigh the same and only the changed words carry a stronger tint. A `+`/`−` marker column
  always shows, so colour never stands alone.

### 7.2 Gutter

- Numbers in `content-secondary` (not `content-muted`) on `surface-subtle`, right-aligned,
  `tabular-nums`; at least 4.5:1 against the gutter in both themes (the mock review measures it).
- Each number column is as wide as the file's largest line number plus 1 ch of padding, never a
  fixed width.
- **Unified, viewer ≥ 640 px:** old and new number columns, then the marker column.
- **Unified, viewer < 640 px:** **one** number column: the new number for added and context rows,
  the old number for removed rows; then the marker column. With three-digit numbers the gutter is
  about 40 px.
- On added and removed rows the gutter carries the row's tint at half its strength, so the row
  reads as one line.

### 7.3 Hunk headers and split

- **Hunk header:** no band. One code-line-high row on the code surface: "@@ -28,7 +28,9 @@" and
  Git's function context in mono `body-sm` `content-muted`; a 1 px `border-subtle` line
  above it except under the file header. It never wraps, with wrap on or off: one line, cut at
  its end with an ellipsis. No hidden-context expansion (O4).
- **Split:** each side has its own gutter; a 1 px `border-default` vertical divider separates old
  (left) from new (right); a side with no line on a row is `surface-subtle` without tint. The
  sides scroll sideways together.

### 7.4 Wrap

- **Off:** a line never breaks; the card's code scrolls sideways (the gutter pinned). Identifiers
  are never broken.
- **On:** a line breaks at whitespace or after `.`, `(`, `,`, `/` or `::` ("options.UseOutbox(" is
  not split inside the name). Only a single identifier longer than the whole line also breaks
  between the words of a camelCase name or after `-` / `_`; anywhere only as a last resort.
  Hunk headers never wrap (7.3). Continuation lines have no number, keep the
  row's tint and hang: they start at the line's own indentation plus 2 ch.

## 8. Loading

The legacy Changes panel's model, with its gaps fixed:

- **Manifest first.** The identity's counts and every card's header come from the manifest of
  the commit; nothing waits for patches.
- **Priority:** (1) an explicit request: a card expanded by the user, Jump to file, Load diff,
  Retry; (2) expanded cards within the viewport and one viewport below; (3) background batches of
  up to 15 paths, in list order, for the remaining expanded cards. Requests within 20 ms join one
  batch. A newer explicit request goes ahead of queued background batches; a set change never
  restarts the queue.
- **Never fetched:** collapsed cards, the closed records group, large files before Load diff,
  binary and other non-text files.
- **Cache** by `sha` + path for the life of the page; a commit is immutable, so there is no stale
  state and no refresh. Retry once on a server error, never on a 4xx.
- **Placeholders:** an expanded card waiting for its patch shows skeleton lines, as many as its
  additions + deletions (at most one viewport), so the scroll does not jump when it arrives;
  content arriving above the viewport never moves what the user reads (scroll anchoring).
- A rendered diff far from the viewport (more than three viewports) may be replaced by a
  placeholder of its measured height; that is not visible to the user.

## 9. States

The identity keeps its place in every state; skeletons have the final height.

### 9.1 Commit states

| State                         | Shows (en)                                                                                                                                                                   | pl                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Manifest loading              | title (from the host) and sha real; counts a skeleton; toolbar real but Jump to file disabled; 5 skeleton card headers                                                       | —                                                                                                                          |
| Commit not in the repository  | `EmptyState` (file-search): "This commit is not in the repository" / "Commit 37ca67b is not in this checkout any more, for example after a rewrite of the branch." No retry. | "Tego commita nie ma w repozytorium" / "Commita 37ca67b nie ma już w tym repozytorium, na przykład po przepisaniu gałęzi." |
| Git or repository unavailable | `EmptyState` (triangle-alert): "The repository cannot be read right now" / the Runtime's reason; **Retry**                                                                   | "Nie można teraz odczytać repozytorium"; **Spróbuj ponownie**                                                              |
| Not allowed                   | `EmptyState` (ban): "You cannot view these changes" / "Viewing repository files needs access to this project's files."                                                       | "Nie możesz przeglądać tych zmian" / "Przeglądanie plików repozytorium wymaga dostępu do plików tego projektu."            |
| Empty commit                  | `EmptyState` (commit): "No files changed" / "Commit 37ca67b records the step without changing any file."                                                                     | "Brak zmienionych plików" / "Commit 37ca67b zapisuje krok bez zmiany żadnego pliku."                                       |
| Only SpecFlow records         | records group open; quiet line under the identity: "Only SpecFlow records changed."                                                                                          | "Zmieniły się tylko rekordy SpecFlow."                                                                                     |

The four use one layout at one position (the pane's `EmptyState`: icon, title, one explanatory
line, Retry only where a retry can help). In these states the toolbar is not shown and the
identity has the sha only, so "0 files" is never said twice.

### 9.2 File states (inside the card, one muted `body-sm` line in place of the diff)

| State                 | en                                                                         | pl                                                             |
| --------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Patch loading         | skeleton lines (section 8)                                                 | —                                                              |
| Patch failed          | `InlineNote` danger "The diff of this file could not be loaded." **Retry** | "Nie udało się wczytać diffu tego pliku." **Spróbuj ponownie** |
| Large file            | "This diff is large: 4 210 lines changed." **Load diff**                   | "Ten diff jest duży: zmieniono 4210 wierszy." **Wczytaj diff** |
| Binary                | "Binary file, no text diff. 12 KB → 14 KB."                                | "Plik binarny, bez diffu tekstowego. 12 KB → 14 KB."           |
| Renamed, content same | one line: "Renamed from src/Old/Name.cs, no content changes."              | "Poprzednio: src/Old/Name.cs, bez zmian w treści."             |
| Mode only             | "Only the file mode changed: 100644 → 100755."                             | "Zmienił się tylko tryb pliku: 100644 → 100755."               |
| Submodule             | "Submodule commit changed: a1b2c3d → e4f5a6b."                             | "Zmienił się commit submodułu: a1b2c3d → e4f5a6b."             |
| Symbolic link         | "Symbolic link target changed: old → new."                                 | "Zmienił się cel dowiązania: old → new."                       |
| Added / deleted       | the whole file as added / removed rows (the large threshold applies)       | —                                                              |

**Large-diff threshold:** a file's manifest additions + deletions above **2 000 lines** or a patch
above **256 KB**. Load diff renders it in full; loaded stays loaded while the tab lives.

Not committed, commit pending or failed, committed without a sha: no entry point (D13).

### 9.3 Stress cases the mock must render

A path of eight folders with 40-character names; a 120-character step title; three `Program.cs`;
a 140-file commit; a 20 000-character minified line (wrap off scrolls; wrap on wraps without
breaking the gutter); a phone at 375 for each.

## 10. Keyboard and accessibility

- The list is a sequence of `section`s, each named by its file, its header a heading (`h3`)
  holding the disclosure button. Tab moves through headers and their actions; a collapsed card's
  body is not in the tab order.
- **Alt+↓ / Alt+↑** move focus to the next / previous file header (scrolling it under the
  toolbar) while focus is in the viewer outside a text field; the Jump to file tooltip names them.
- An expanded card's code is a focusable scroll region named "Diff of src/Identity.Api/Program.cs";
  `+`/`−` markers are text, not only colour.
- Back returns focus to what opened the screen. Errors are passive `InlineNote`s (no live region).

## 11. The hand-off record in the Session conversation

The flat entry at the end of the Turn that finished an attempt (`AttemptHandoffEntry`, for the
latest attempt and earlier ones alike). Its facts and their sources stay those of
[workflow-execution.md, "The hand-off record"](../../product/specflow/ui/workflow-execution.md):
the subject's workflow history only, never the projection, so it reads the same however far the
workflow moved since. Only its composition changes; it replaces that section's layout ("no icons,
no buttons with a border, actions as link-style text at the end of their line").

### 11.1 Structure

The record keeps its current container in the conversation (the bordered entry, no shadow). Inside,
up to three rows on the `ContextNavigationRow` geometry (icon track, text with an optional
secondary line, trailing track), separated by 1 px `border-subtle` dividers:

```text
┌──────────────────────────────────────────────────────────┐
│ ✓  Implementation · Done                              ⋯   │  1 what happened
│    Handed off to Review                                   │
├──────────────────────────────────────────────────────────┤
│ ⊸  37ca67b                              View changes  ›   │  2 the commit
├──────────────────────────────────────────────────────────┤
│ 💬 Review                                              ›   │  3 what's next
│    Claude · Opus 5.5                                      │
└──────────────────────────────────────────────────────────┘
```

1. **What happened** (always): the hand-off mark of Now's Last hand-off (`done` circle-check
   success, `blocking` circle-alert attention, `waiting` clock info) plus a quiet `ended` mark
   (circle-minus, `content-muted`; never a bare circle, which reads as an unchecked option) for an attempt that ended without a result; title "<step> ·
   <result>" in `label-md` on one line where it fits; otherwise "· <result>" moves to a second line
   (step name on the first). Either part is shortened at its end only when it alone is wider than
   the row; the full title is the tooltip (the result as the definition names it; "done" is never said before the
   workflow took it); a secondary line saying where the work went (11.3); and at the end the ⋯
   menu ("More actions" / "Więcej akcji"): **Open the Specification**, **Open the Task** (a Task's
   attempt), and nothing else. A viewer gets the same menu.
2. **The commit** (only `commit.state === 'committed'` with a `sha`): Commit icon, the short sha in
   mono, a secondary line only for the variants below, and trailing "View changes ›" in the link
   colour; the whole row opens the viewer (accessible name "View changes of commit 37ca67b").
3. **What's next** (only when there is something to name, 11.3): an icon for its kind, the next
   step or place as the label, its executor as the secondary line, a chevron only when the row
   opens something.

A row that has nothing to say is omitted with its divider; the record never shows an empty row or
a placeholder. Row 1 is never omitted.

### 11.2 Commit row variants

| `commit`                                   | Row 2                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| committed with `sha`                       | "37ca67b", View changes ›                                                                                                 |
| committed by the owner (`by: 'owner'`)     | "37ca67b", secondary "Committed by you" / "Zapisane w commicie przez Ciebie", View changes ›                              |
| suspended or interrupted, `work: 'commit'` | "37ca67b", secondary "Work in progress, not verified" / "Praca w toku, niezweryfikowana" (attention tone), View changes › |
| suspended or interrupted, records only     | "37ca67b", secondary "Only SpecFlow records" / "Tylko rekordy SpecFlow", View changes ›                                   |
| committed without `sha` (nothing new)      | omitted                                                                                                                   |
| `pending`                                  | omitted (the Composer notice says "Saving the result")                                                                    |
| `failed`                                   | omitted (the Composer notice says "The result was not saved" and leads to the Task's Retry)                               |
| `none`                                     | omitted                                                                                                                   |

### 11.3 State inventory

Every state the record renders today, re-homed; nothing is dropped. "Now" is where today's record
shows it.

| #   | State (history facts)                                                | Today                                                                                                                                                                         | Row 1 mark · title · secondary                                                                             | Row 2                | Row 3                                                                                                 | ⋯                            |
| --- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1   | Handed off, next step's agent ran in another Session                 | "Handed off to: Review", "Reviewer · Claude · Opus 5.5" + Open session                                                                                                        | done · "Implementation · Done" · "Handed off to Review"                                                    | commit               | chat icon, "Review", "Claude · Opus 5.5", › opens that Session                                        | Spec, Task                   |
| 2   | Handed off, next step ran in this Session                            | "Handed off to: Review", "Reviewer · In this session"                                                                                                                         | done · … · "Handed off to Review"                                                                          | commit               | chat icon, "Review", "In this session", no chevron                                                    | Spec, Task                   |
| 3   | Handed off, next step not started                                    | "Handed off to: Review" (latest: + Open the Specification button, Open the Task)                                                                                              | done · … · "Handed off to Review"                                                                          | commit               | omitted (the Composer notice offers the start when one is possible)                                   | Spec, Task                   |
| 4   | Handed back to you (your own attempt of the next step)               | "Handed back to you: Review"                                                                                                                                                  | done · … · "Handed back to you: Review" / "Przekazano Tobie: Review"                                       | commit               | omitted                                                                                               | Spec, Task                   |
| 5   | Handed off to another person                                         | "Handed off to: Review", their name                                                                                                                                           | done · … · "Handed off to Review"                                                                          | commit               | person icon, "Review", their name, no chevron                                                         | Spec, Task                   |
| 6   | Handed off, then the owner returned before the next step started     | blocking · … · "Handed off to Review, then returned" / "Przekazano do: Review, potem cofnięte"                                                                                | blocking · … · "Handed off to Review"                                                                      | commit               | return icon (`undo-2`), "Returned to Implementation" / "Cofnięte do kroku Implementation", no chevron | Spec, Task                   |
| 7   | Returned by the owner during the attempt                             | "Returned to Implementation"                                                                                                                                                  | blocking · "<step> · Attempt N ended" · "Returned to Implementation"                                       | commit               | omitted                                                                                               | Spec, Task                   |
| 8   | A `fail` result handed off (changes requested)                       | as 1–5, result "Changes required"                                                                                                                                             | blocking · "Review · Changes required" · "Handed off to Implementation"                                    | commit               | as 1–5                                                                                                | Spec, Task                   |
| 9   | Result waiting for your confirmation (an earlier attempt's record)   | "… · Done · Waiting for your confirmation"                                                                                                                                    | waiting · "<step> · <result>" · "Waiting for your confirmation" / "Czeka na Twoje potwierdzenie"           | commit               | omitted (Confirm and Reject are the Composer notice's and Now's)                                      | Spec, Task                   |
| 10  | Result rejected                                                      | blocking · "<step> · Result rejected" · "Proposed: <result>" / "Proponowany wynik: <result>"                                                                                  | blocking · "<step> · <result>" · "Result rejected" / "Wynik odrzucony"                                     | commit               | omitted                                                                                               | Spec, Task                   |
| 11  | Completed the workflow                                               | "Task workflow completed" + Open the Specification button, Open the Task link                                                                                                 | done · "<step> · <result>" · "Task workflow completed" (Specification: "Specification workflow completed") | commit               | Specification icon, the Specification's title, "Specification" / "Specyfikacja", › opens it           | Task (a Task's)              |
| 12  | Abandoned the workflow                                               | ended · "<step> · <result>" (e.g. "Abandoned") · "Task workflow abandoned"                                                                                                    | ended · … · "Task workflow abandoned"                                                                      | commit               | as 11                                                                                                 | Task                         |
| 13  | Attempt goes on in another Session                                   | "This attempt goes on in another session." + Open session                                                                                                                     | ended · "<step> · Attempt N ended" · "This attempt goes on in another session."                            | —                    | chat icon, "<step>", its agent ("Claude · Opus 5.5"), › opens that Session                            | Spec, Task                   |
| 14  | Ended without a result (interrupted, abandoned, taken over, unknown) | ended · "<step> · Attempt N ended" · "Ended without a result" / "Zakończona bez wyniku"; suspended: "Suspended before a result" / "Wstrzymana przed wynikiem"                 | ended · "<step> · Attempt N ended" · none                                                                  | commit (WIP variant) | omitted                                                                                               | Spec, Task                   |
| 15  | Latest attempt handed off, nothing waits here                        | adds Open the Specification (button) and Open the Task (link)                                                                                                                 | as 1–5                                                                                                     | commit               | as 1–5                                                                                                | Spec, Task                   |
| 16  | History not read yet                                                 | nothing                                                                                                                                                                       | nothing (a record never says less first and more later)                                                    | —                    | —                                                                                                     | —                            |
| 17  | History read failed or the attempt missing from it                   | ended · "<step> · Attempt N ended" · "History could not be read" / "Nie udało się odczytać historii", or "This attempt is not in the history" / "Tej próby nie ma w historii" | ended · "<step> · Attempt N ended" · none                                                                  | —                    | —                                                                                                     | Spec, Task                   |
| 18  | Archived Specification (history not read)                            | ended · "<step> · Attempt N ended" · "Specification archived" / "Specyfikacja zarchiwizowana"                                                                                 | as 17                                                                                                      | —                    | —                                                                                                     | Spec, Task (archived routes) |

Notes:

- The secondary line of row 1 uses "Handed off to Review" (en, without the colon) and keeps
  "Przekazano do: Review" (pl).
- Rows 1 and 3 name the step twice in state 1 ("Handed off to Review", row 3 "Review"): row 1 says
  where the work went, row 3 who took it and where to follow it. When the next step has not
  started, row 3 is omitted, so only row 1 names it.
- Specification and Task routes leave the record body in every state (they were a button and a
  link in states 11, 12 and 15). In states 11 and 12 the Specification is the way on, so it is
  row 3.

### 11.4 The Composer notice is not this record

`StepOutcomeNotice` above the Composer (saving the result, the result not saved, a result to
confirm with Confirm and Reject, the next step to start with Run agent) keeps its layout: it is
the one place that acts, decided in #316 and #329. When it settles, the same attempt's record
appears in the conversation in the form above. It shows no commit row; a result to confirm reaches
its commit through the Result preview (3.5).

### 11.5 Widths

The record is as wide as the conversation column. At 375 the rows keep one line where they fit;
a long step or result wraps to two lines in row 1 (the full text in the tooltip and accessible
name); row 2's "View changes" never wraps (the sha is 7 characters); row 3's secondary line wraps
to two lines at most. Rows keep 44 px touch targets.

## 12. Future sources

`ChangesViewer` takes a **source** and a host-supplied **identity**; the list, cards, picker,
loading, states and keyboard do not depend on the source.

| Source                    | Identity                                                                    | Freshness                                                      | Later entry points                                                                                      |
| ------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `commit` (now)            | Commit icon, "Implementation · attempt 2", sha                              | immutable by sha                                               | section 3                                                                                               |
| `range` (base → head)     | `GitCompare` icon, "main → feature/x", both shas copyable                   | immutable when both are shas; a ref is resolved once and named | Repository's View incoming commits, the update preview of #264, a Specification's whole branch          |
| `working-tree`            | `FileDiff` icon, "Uncommitted · <branch>", "Read 10:42"                     | live: re-read on focus, with the read time                     | Repository's Working tree **View changes**, the Specification's Changes area (`/specs/:specId/changes`) |
| `commits` (Session total) | Session icon, "All changes of this session", "3 commits" under a disclosure | immutable by its shas                                          | Session Context's Changes section header ("All changes")                                                |
| `turn`                    | needs its own design: no historical file contents are stored per Turn       | —                                                              | a Turn's Work block                                                                                     |

Tab identity is the source key (`commit:<sha>`, `range:<base>..<head>`, …). A full-width host (the
Changes area) uses the same component.

## 13. Data the UI needs

There is no diff read today (`CheckoutGitApi` has state and commit only). The UX depends on these
facts, keyed by commit sha and path; the exact contract belongs in `docs/reference/api/`.

- **Manifest** per commit: the sha and first parent (an empty tree for a root commit); per file
  `path`, `previousPath`, `status` (added, modified, deleted, renamed, copied, type change),
  `additions`, `deletions`, `binary`, `oldMode`/`newMode`, `oldSize`/`newSize`, `kind` (`code` |
  `document` | `specflow-record`, the Engine's existing grouping), `documentType` when registered;
  totals over every file (D8). Errors as codes for: commit not found, Git unavailable, not
  allowed.
- **Patches**: a batch read for a list of paths of one commit, each the unified patch with hunk
  headers, or `tooLarge` with its size unless the read asks for it in full.
- **Hand-off record:** nothing new; the subject's workflow history already has the attempt's
  `work.commit`, `transitionTarget` and the next record.
- Host identity (step title, attempt, subject, work in progress, by owner) comes from the existing
  history items; the viewer reads nothing of the workflow.

## 14. Component and ownership map

| Region                    | Decision                                                                                                                                                                       | Owner                                         | Blocks               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | -------------------- |
| Viewer composition        | product-owned composition, `features/git` capability (viewer, sources, stacks)                                                                                                 | specflow-ui                                   | —                    |
| Toolbar                   | `IconButton` (pressed state for toggles), `Button` for Jump to file; product composition                                                                                       | nevo-ui / specflow-ui                         | —                    |
| File card header          | product composition; middle shortening of a folder path and of a file name keeping its extension (shared helper with the Documents tree's folder labels)                       | specflow-ui `features/git`                    | —                    |
| Records group header      | reuse `OperationalGroupHeader` as is                                                                                                                                           | specflow-ui `shared/operational-list`         | —                    |
| Jump to file              | `Popover` / `Drawer side="bottom"`, `TreeSearchBar`, `TreeSearchEmpty`; the grouped rows are product-owned                                                                     | nevo-ui / specflow-ui                         | —                    |
| Identity                  | `CopyableIdentifier`, typography tokens, Commit icon from `productIcons`                                                                                                       | existing                                      | —                    |
| Diff                      | `@git-diff-view/react` + lowlight behind a `shared/diff-view` wrapper on CodeView tokens (section 7)                                                                           | specflow-ui `shared`                          | —                    |
| States                    | `EmptyState`, `InlineNote`, `Skeleton`, `Button`                                                                                                                               | nevo-ui                                       | —                    |
| Session tab, history push | `defineSecondaryStack` screen `changes` (no file screen any more)                                                                                                              | specflow-ui                                   | —                    |
| Opening wide (O2)         | a Secondary screen asks for the widest presentation when it opens (dynamic split; the Task page's fixed split)                                                                 | nevo-ui `AppWorkspace` (DS extension)         | yes, for D5          |
| Full width                | a Secondary screen hides the Primary while it asks to (the tab strip stays) and restores the previous ratio when it stops asking or leaves                                     | nevo-ui `AppWorkspace` (DS extension)         | yes, for Full width  |
| Screen header from params | a pushed or stacked screen's title (and its Back label) from its params ("Implementation · attempt 2")                                                                         | nevo-ui `defineSecondaryStack` (DS extension) | no (mock workaround) |
| Root tab description      | a stack gives its root tab a full label for the tooltip and accessible name when the shown label is shortened (`ItemTab.description` exists; the root strip does not pass one) | nevo-ui `AppWorkspace` (DS extension)         | no                   |
| Hand-off record rows      | the `ContextNavigationRow` geometry moves from the Session's Context to a shared product row (`shared/`), used by Context and the record                                       | specflow-ui                                   | —                    |
| Hand-off marks            | reuse `LastHandoff`'s `HandoffTone` marks; add the quiet `ended` mark                                                                                                          | specflow-ui `features/tasks`                  | —                    |

Removed from round 1: the tree-row trailing slot and middle-truncation extension, the
`SegmentedControl` disabled option with a reason, the `changes-file` screen.

## 15. Storybook story matrix (mock)

Title `SpecFlow/Screens/Changes viewer (mock)`, fixtures in `*.stories-support.tsx`: the three
`Program.cs` commit (3 code files, 2 records, 5 files +14 −11), a 140-file commit, a file-states
commit and a commit-states set. Interactive stories start in the real Managed Session and Full
Task screens with fake services. "Captures" are the theme screenshots for owner review.

| #   | Story                       | Viewport | Locale | Captures     | Demonstrates                                                                                                                                                                                                                    |
| --- | --------------------------- | -------- | ------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `SessionOpensChanges`       | 1440     | pl     | dark + light | Conversation's hand-off record → **Pokaż zmiany** → tab opened wide: identity, toolbar, all three cards expanded, records group closed; scrolled: sticky toolbar and file header; Context's Changes row activates the same tab. |
| 2   | `SessionFullWidth`          | 1440     | en     | dark + light | Story 1's tab → **Full width**: conversation hidden, Split view appears and is turned on; Wrap lines; Full width again restores the split.                                                                                      |
| 3   | `SessionPhone`              | 375      | pl     | dark + light | Conversation with the hand-off record → viewer (budget of 4.5 measured) → Jump to file sheet → a file → Wrap lines on → Back to the conversation.                                                                               |
| 4   | `TaskHistoryOpensChanges`   | 1440     | pl     | light + dark | Full Task, Task history → **Pokaż zmiany** on "Zacommitowane · 3f9a1c7" pushes the viewer opened wide; Full width; Back returns to the history at its scroll.                                                                   |
| 5   | `TaskPhone`                 | 375      | en     | light        | Task page → history → View changes → viewer → Collapse all → Back labels along the way.                                                                                                                                         |
| 6   | `LargeCommit`               | 1440     | en     | dark         | 140 files: all collapsed but the first; Jump to file with search "Program" → three rows grouped by folder → choose the second → expanded, scrolled, loaded first; a search without match.                                       |
| 7   | `LargeCommitPhone`          | 375      | en     | dark         | Story 6's picker as a bottom sheet, search not focused, choose a file.                                                                                                                                                          |
| 8   | `FileStates`                | 1440     | en     | light        | One list with every file state of 9.2 as cards: renamed only, renamed with changes (note line), binary, mode only, added, deleted, large (Load diff), failed (Retry), submodule, symbolic link.                                 |
| 9   | `Loading`                   | 1440     | en     | dark         | Manifest skeleton, then cards with patch skeletons at their estimated heights; a jump during background loading is served first (loaders held).                                                                                 |
| 10  | `CommitStates`              | 1440     | pl     | light        | Commit not in the repository; Git unavailable with Retry; not allowed; empty commit; only SpecFlow records (group open).                                                                                                        |
| 11  | `PhoneStress`               | 375      | pl     | dark         | Eight-folder paths (two-line headers, middle-shortened), a 120-character title (stacked header and sheet heading), a work-in-progress commit, wrap off and on, a 20 000-character line.                                         |
| 12  | `HandoffGallery`            | 1440     | en     | dark + light | Every state of 11.3 (1–18) and every commit variant of 11.2, each labelled with its number, in the conversation column.                                                                                                         |
| 13  | `HandoffGalleryPhone`       | 375      | pl     | dark + light | Story 12 at 375 in Polish.                                                                                                                                                                                                      |
| 14  | `LastCompletedOpensChanges` | 1440     | en     | dark         | O1 preview: Now's Last completed **View changes ›** → viewer replaces the Secondary; Close returns to Now.                                                                                                                      |

Every capture is checked in both themes for the gutter contrast (7.2), the tints and syntax
colours, and at 375 for the header budget (4.5) before owner review.

## 16. Owner decisions

Decided by the owner (kept): O2 the viewer opens wide; the list-of-diffs model, Jump to file and
progressive loading (round 1 feedback); the hand-off record's three rows with Specification and
Task in ⋯ (round 1 feedback); no counts in the conversation (the sketch's commit row has none).

Still open, each with a recommendation:

1. **O1 View changes in Now.** Should Now's Last completed get **View changes ›** as its first
   link before Session › (and the Last hand-off's commit line where Now shows that), opening like
   View feedback? This amends "one chevron per block" to "one navigating action per kind of
   detail". Recommendation: yes; the latest commit is most often looked at from Now.
2. **O3 Planned-area row.** Replace Session Context's planned "Files / Changes" row with the real
   Changes section (3.2) and drop the placeholder? Browsing the Session's files stays reachable
   from file references. Recommendation: yes.
3. **O4 Hidden context.** Expanding unchanged lines around hunks needs both file versions from the
   Runtime. Recommendation: defer; patches with Git's default 3 lines of context first.
4. **O5 History file rows.** Should each "N changed files" row in Task history open the viewer
   scrolled to that file? With the list model this is a Jump to file on open, cheap to add later.
   Recommendation: not now; one **View changes** per commit.
5. **O8 Row 1's title words.** The sketch says "Implementation completed". Results are configured
   per workflow ("Done", "Changes required", "Approved"), and "completed" is never said before the
   workflow took the result, so row 1 shows "Implementation · Done" with its mark, and the
   secondary line "Handed off to Review". Recommendation: keep "<step> · <result>"; a fixed verb
   would be wrong for "Changes required".
6. **O9 Role in row 3.** Decided for the mock (coordinator, following the owner's sketch): row 3
   reads "Review / Claude · Opus 5.5", without the configured role ("Reviewer"). Owner to confirm
   with the mock.
7. **O6 Polish words.** "Przejdź do pliku" (Jump to file), "Widok obok siebie" (Split view),
   "Zawijaj wiersze" (Wrap lines), "Pełna szerokość" (Full width), "Rekordy SpecFlow" (SpecFlow
   records), "Pokaż zmiany" (View changes), "Zmieniono 5 plików" (5 files changed).
   Recommendation: accept, or give the words you use. The existing commit wordings still say the
   same thing three ways ("Committed · 3f9a1c7" / "Zacommitowane", Now's "Work committed" /
   "Praca zatwierdzona", the attempt notice's "Praca zacommitowana"); the hand-off record no
   longer adds a fourth (its row shows the sha alone). Pick one wording for a later cleanup.
