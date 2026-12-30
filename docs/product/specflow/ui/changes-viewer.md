---
id: product.specflow.ui.changes-viewer
type: product
title: Changes viewer
status: current
scope: specflow
areas: [ui, workflow]
tags:
  [
    diff,
    changes,
    commit,
    attempt,
    uncommitted,
    conflict,
    jump-to-file,
    load-diff,
    progressive-loading,
    secondary,
  ]
read_when:
  - changing the Changes viewer of an agent attempt commit or a branch commit, or one of its entry points
  - changing how a commit's file diffs are listed, rendered, loaded or cached in the UI
  - adding a new source of changes (a Session's commits), or changing how a range, the uncommitted files or a conflict is shown
summary: >
  The Changes viewer of an agent attempt commit, or of a commit of the Specification's branch,
  compared with its first parent, or of a pinned range of the branch against its integration branch
  (Branch changes, Incoming changes), of the uncommitted files (with the time they were read and
  Refresh) and of the conflict of a merge (each version under its name): where it opens (Session root
  tab "Changes · sha7", pushed over Task, Activity and the Branch page's commit history, replacing the
  Secondary from Now, beside the Branch page), the pane's one compact toolbar row (narrow panes
  move actions into ⋯), the phone controls (files pill and actions in the header and the floating
  row), the list of collapsible file diffs with hairline separation, Jump to file, the SpecFlow
  records group, Load diff for large files,
  commit and file states, progressive loading, cache identity, scroll anchoring and wrap rules.
related:
  - product.specflow.ui.full-session
  - product.specflow.ui.workflow-execution
  - reference.api.specification-documents
  - design-system.implementation.react.workspace-dynamic-split
  - design-system.implementation.react.secondary-navigation
  - ideas.specflow-ui.changes-viewer
---

# Changes viewer

The Changes viewer shows what one commit changed, compared with its first parent (the empty tree
for a root commit; a merge commit's first parent): every changed file as a collapsible diff in one
scrolling list. It reads the commit through the
[commit changes and patches reads](../../../reference/api/specification-documents.md), which serve
the commits that an agent attempt of the Specification or one of its Tasks recorded, and, to a user
who may read the project's repository (`repository.view`), every commit of the Specification's
branch ([ADR 0039](../../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).

The viewer is offered only for an attempt whose commit is `committed` with a `sha`, in the project
Runtime (the demo has no commit of an attempt), and on the Branch page's commit history only where the
Runtime says the user may read its commits, in the demo too. No entry point is rendered without a
commit to read, so the viewer never opens onto nothing. A commit is immutable: the viewer never refreshes and has no stale state.

It also shows a **range** (the branch's own changes, or the integration branch's incoming changes,
from their merge base), the **uncommitted files** and the **conflict** of a merge
([Sources](#sources)). Only the uncommitted files can change while they are read.

The viewer reads nothing of the workflow. The host gives it the commit and how to name it: the
attempt that made it (step title, attempt number, whether the commit holds work in progress), or,
for a commit of the branch's history, the commit's subject and the Task its SpecFlow record
names.

## Where the viewer opens

Every entry point is the same text action, **View changes ›** ("Pokaż zmiany ›"), except Session
Context, whose row opens the viewer itself, the Session's next-step notice, where it is a link of
the notice's link row ("View changes"), and a history's changed file, whose name opens the viewer at
that file.

| Entry point                                                                                                                             | Opens                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The Session conversation's hand-off record (its commit row) and next-step notice, Session Context's Changes section, the Result preview | a root tab of the Session's Secondary; without a split it is pushed over the conversation |
| Task history and Activity history ("Committed · sha7", and a file of the attempt's "N changed files")                                   | pushed onto the history's stack; Back returns to the history                              |
| The Branch page's commit history (each entry's commit line)                                                                             | pushed over the history; Back returns to the history                                      |
| Now: Last completed, Last hand-off, the agent's result waiting for confirmation                                                         | replaces the Secondary, as the Feedback view does; Back or Close returns to Now           |
| The Branch page: a file, a commit, a pull request, **All changes** or another of its rows                                               | beside the page; on a phone as a screen over it, whose Back returns to it                 |

Where each entry point sits is owned by its screen: Session Context's Changes section by
[Full Session](full-session.md#context); the hand-off record, the Result preview, Now and the
histories by [Manual workflow execution](workflow-execution.md#the-attempts-changes); the commit
history by [the Branch page](specification-repository.md#commit-history).

- **One tab per commit.** A root tab's identity is the commit (`commit:<sha>`): opening the same
  commit again activates its tab. The tab reads "Changes · 37ca67b" ("Zmiany · 37ca67b"); a pushed
  screen's header in a pane reads "Changes" with the Commit icon. On a phone the header holds the
  viewer's controls instead (see [Phone layout](#phone-layout)). The viewer's identity names the
  attempt in every layout, so the header never repeats it.
- **Opens wide.** The Secondary takes its widest share when the viewer opens (the dynamic and the
  fixed split alike).
- **Full width** in the toolbar hides the Primary while the viewer is shown; pressed again, another
  tab, Back or Close restores the split. It is offered only where the workspace splits. The app
  navigation is not collapsed. The workspace mechanics are the design system's:
  [Workspace dynamic split](../../../design-system/implementation/react/workspace-dynamic-split.md#44-screen-presentation-requests-open-wide-and-primary-hidden).
- **Opened at a file.** A history's changed file opens the viewer at that file, as
  [choosing it in Jump to file](#jump-to-file) does: the records group opens when needed, the file
  is expanded, its patch read first, its header scrolled under the toolbar and focused. This happens
  once per open: the same viewer shown again (its tab activated, Back to it) or its manifest read
  again stays where the owner left it. A list kept from before may lack a file that is new: the viewer
  goes to it when the read under way brings it, unless the owner scrolled or chose another file
  meanwhile. A file the commit does not change opens the viewer at its top.
- **Open current version** in a file's ⋯ menu opens the file in the Session's file viewer. It is
  offered only from a Session host, and never for a deleted file.

## Sources

The host opens the viewer on a source; the viewer has one layout for all of them.

- **Commit** (`commit:<sha>`): one commit against its first parent, as above.
- **Range** (`range:<base>..<head>`): `base` → `head`, as `git diff <base> <head>` reads it. The
  [Branch page](specification-repository.md#the-changes-beside-the-page) uses it for the changes of the
  branch (the merge base → the branch's head), of the new commits in the integration branch (the same
  merge base → its head), of the commits of a list together and of a pull request. Both commits are
  **pinned** by the host: a diff never mixes two states of a branch, and every patch request names
  the same two commits as its manifest. The Runtime serves a
  range only to a user with `repository.view` on the project, and only where `head` is the
  branch's or the integration branch's and `base` is a common ancestor of both
  ([ADR 0039](../../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).
  A host names a range by its direction, by the integration branch ("Changes against main" /
  "Zmiany względem main") or by the pull request it is ("Changes in #80" / "Zmiany w #80").
- **Uncommitted files** (`worktree:<specId>`): the files of the checkout against its last commit,
  staged or not, new ones too. See [Uncommitted files](#uncommitted-files).
- **Conflict** (`conflict:<specId>:<head>..<tip>`): what merging `tip` into `head` would leave in the files
  that the branch comparison names, before anything is merged. See [Conflicts](#conflicts).

A host can **limit** any source to some of its files: the files of a merge, or the files of a range
that are not integrated yet. The files pill, the counts and Jump to file are then those of these
files. One file chosen in the host's list is no limit: the viewer shows its whole set and goes to
that file. The files of a merge are all shown, in conflict or outside it, also the ones that are the
same as in the last commit: each has to be answered for. Otherwise a file without changes is left out.
When no file of the list is left, it reads "This file is no longer on the list"
([States](#states)).

A host can also put something of its own **under each open file**, and is told there whether the diff of that
file is on the screen. The Branch page has the [answers about the files of a merge](specification-repository.md#checks-and-review)
there. Such a host also gives each file a mark for its row in [Jump to file](#jump-to-file), and one line about
all of them.

### Uncommitted files

The host opens them only for a user who has `repository.view-worktree` besides `repository.view` and may
see every Specification of the checkout
([ADR 0039](../../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).

- **As of 22:14 · Refresh** ("Stan z 22:14 · Odśwież"; the day too when it was not today) says when
  the list was read, on the left of the toolbar and on a phone after the counts. The list is read
  when the viewer opens and on Refresh, never by itself: what the owner reads does not move or
  change under them. When it cannot be read again it stays, and the line says "As of 22:14, not
  refreshed" ("Stan z 22:14, nie odświeżono"). In a narrow toolbar the time stands alone beside
  Refresh ("22:14"), with the attention icon after a failed refresh; the whole line is its tooltip
  and spoken text. Under 440 px of viewer width the row leaves the counts to Jump to file, and under
  380 px Full width moves into ⋯, so that the clock stays whole; of a list read before today the day
  is cut first.
- **A file that changed after the list was read** says so on its card alone: "This file changed
  after the list was read." with **Refresh**. The others keep their diffs. Each patch is asked for
  the content the list was read with, so a list and a diff from two moments are never mixed.
- **After Refresh** only the files whose content changed are read again. Another commit made
  meanwhile reads the whole list again by itself, because every diff has another base then. The
  owner's expanded and collapsed cards stay as they were, and so do the file being read, its place
  and the focus. Whether the cards start expanded was decided when the list was first shown (Initial
  expansion): a list that grows past the limits does not collapse, one that shrinks below them does
  not expand, and a file that is new on the list starts by the same decision.
- **A file the Runtime lists and does not open** (behind a linked folder, or with a name that is not
  UTF-8) says "The diff of this file is not available."; nothing is known of its change.
- **A repository inside the checkout** is one entry with its folder's name: "This is another Git
  repository. Its files are not listed here."

### Conflicts

- **Each version stands under its name:** "Your branch", what is merged ("main") and, where Git
  writes it, "Merge base" take the place of Git's marker lines, as headings in the interface's font.
  Both versions are text of the file, not additions: no tint, no `+`, no counts. What the merge
  changed around the conflict keeps its tint.
- **Always unified**, without Split view: the versions follow each other in the file.
- **The files of a merge that waits** in the checkout are the uncommitted files under the conflict's
  name, in one list whatever their state. One that holds both versions reads as above; one that is
  resolved, or that Git left in one version, is an ordinary diff with its counts and Split view. One
  that the merge left as it was says "This file is the same as in the last commit." The merge's page
  follows the merge itself, so the toolbar has no time and no Refresh there.
- **A conflict before the merge** has no line counts, sizes or statuses until its files are read:
  every file reads as modified. When a branch moves meanwhile, the file says "The branch changed
  after the conflict was checked." with **Refresh**, and the host reads the comparison again.

## Identity and toolbar

In a pane (tablet and desktop alike) the viewer is headed by **one compact toolbar row**, sticky at
its top, 44 px on every pointer:

- **Left:** the attempt ("Implementation · attempt 2" / "Implementation · próba 2"), or a branch
  commit's subject, with "Task: …" muted when its SpecFlow record names a Task; it truncates
  first, with the whole title as its tooltip. A work-in-progress commit adds the attention icon
  ("Work in progress, not verified" as its tooltip and spoken name); a host that does not name the
  Task adds "Task: …", muted (the Specification's Now passes it for a Task's result in Last
  completed). Where no tab names the commit (the viewer is pushed onto a Task or
  Activity history, replaces Now, or is a Session's only root tab, so the screen header reads just
  "Changes"), the short sha follows the title, muted and monospaced; it truncates and disappears
  before the title does.
- **Right:** the **files pill** ("5 files" / "5 plików" with the list icon and a chevron, the same
  control as on a phone), which opens [Jump to file](#jump-to-file); the commit's `+14 −11` in the
  success and danger tones; a subtle separator; Split view (only while the viewer is at least
  1 100 px wide), Wrap lines and Collapse all / Expand all; Full width where the workspace splits;
  then **⋯**. The counts cover every file of the commit, SpecFlow records included, so the row,
  Jump to file and the list always add up. The buttons are the Documents screen's tool buttons
  (small ghost icon buttons, their words as accessible name and tooltip, a toggle that is on on
  the selected surface); touch targets reach 44 px by the design system's hit area.
- **⋯** holds **Copy commit id** (the full sha) and is headed by the attempt and the short sha. Under a
  root-tab strip the row leaves the sha out: the viewer's tab already reads "Changes · 37ca67b".
- **By the viewer's own width**, never the window's: the diff actions (Split, Wrap, Collapse all)
  stay in the row while the title keeps at least 120 px beside everything else (from about 470 px
  of viewer width with Full width shown, about 440 px without it). Below that they move into ⋯ as
  its first items (Split and Wrap as checked items), and the row never wraps; the pill and the
  counts always stay (but see [Uncommitted files](#uncommitted-files)).
- **A range** reads its title ("Branch changes" / "Zmiany brancha", "Incoming changes" /
  "Przychodzące zmiany") with the compare icon, then "base 3c1a2b4 → feature/x" ("baza …") muted,
  which truncates before the title; its tooltip names both commits in full and "base" says it is
  the merge base with the integration branch. ⋯ holds **Copy base commit id** and **Copy head
  commit id**. In a row of its own (a phone, the range-level states) it has no icon, as no other title there, and reads "base 3c1a2b4 →
  feature/x a1a1a1a" with both commits copyable. A root tab reads the title alone; a pushed
  screen's header shows the compare icon.
- **In a pane whose header names what is open** (the Branch page) the row leaves the title out, as it
  does where a Session's tab names it, and keeps the facts: a commit's short sha with who made it and
  when, a range's base and branch (not for a pull request), when the uncommitted files were read. On
  a phone the header has the controls, so the title is the list's first line, as everywhere.
- **The uncommitted files and a conflict** have no commit id: ⋯ is shown only when the diff actions
  are in it.
- **Inset:** the row, the file headers' chevrons and the SpecFlow records group start on one 16 px
  inset, the body inset of the sibling screens. The diff itself runs edge to edge.
- **Separation:** the toolbar is part of the surface, with no border or band of its own. Only once
  content scrolls under it does it become an opaque bar with the scroll edge's shadow below it.
- **Identity in a row of its own:** on a phone (see [Phone layout](#phone-layout)) and in the
  commit-level states, the attempt, the short sha as a copyable identifier and `+14 −11` form the
  identity above the list, with no toolbar in it; the number of files is on the Jump to file pill.
  The first file starts 8 px under it, whatever the source.
- **Remembered per device:** Split view; Wrap lines separately for wide and narrow layouts (the
  Documents source editor's rule), off on wide and on on narrow by default. When the viewer narrows
  below 1 100 px Split leaves and the diff shows unified; the remembered Split comes back with the
  width. Unified is the start everywhere; the owner's choice, once made, holds in every host.

## Phone layout

On a stacked (phone) layout the viewer has no toolbar of its own. Its controls follow the Documents
screen's mobile header and floating navigation, with the same components and Glass groups:

- **Before scrolling:** the screen's header shows Back, the files pill ("6 files" / "6 plików",
  with the list icon and a chevron) and, at the end, Wrap lines and Collapse all / Expand all. The
  identity follows under the header.
- **After scrolling:** once the header has scrolled away, the floating navigation row takes its
  place at the top of the viewport: Back, the files pill and the actions, each in its own Glass
  group. No space is reserved for it; the content scrolls under it and stays visible between the
  groups.
- **Under a tab strip:** every phone entry point pushes the viewer, so a phone never shows the
  Secondary's tab strip. A desktop window narrowed to the stacked layout while the Secondary holds
  two root tabs (Context and this one) does: the header shows the tabs, so the pill and the actions
  are the list's first row, above the identity, until the floating row takes over.
- **Files pill** opens Jump to file as a bottom sheet (see [Jump to file](#jump-to-file)). Split
  view and Full width are not offered.
- The error and empty states show Back alone in the header.

## The list of file diffs

The list holds one section per changed file that is not a SpecFlow record, in tree order (depth
first, the folders of a level before its files, by name), then the **SpecFlow records** group.
Sections are separated by a hairline, never drawn as cards. The viewer has one vertical scroll; each
diff scrolls sideways on its own with its line numbers pinned. In a pane the viewer scrolls itself;
on a stacked (phone) layout it is part of the page, which scrolls with the screen's header collapsing
into the floating navigation.

- **File header** (in a pane, sticky under the toolbar while its file is on screen; on a phone it
  scrolls with its diff, nothing sticks under the floating row; 40 px, 48 px on two
  lines, the chevron and the status letter centred on both, each in a column of its own, the folder
  and the name starting together after them): the disclosure chevron, the status letter (A, M, D, R, C, T in their tones, the word as
  tooltip and spoken name), the path, trailing `+N −M` (a zero side left out), then the per-file
  actions on the same row. From 640 px: one line, the folder muted and the file name strong, then
  **Copy path** and ⋯. Below 640 px: the folder on a line of its own above the name, and only ⋯.
- **Path shortening**, one rule for headers and Jump to file's folder headings, never inside a
  word: whole folders leave from the middle first, then the first folder; a last folder that alone
  does not fit loses words from its left at `.`, `-` or `_`; a file name that does not fit is
  shortened in its middle at word boundaries with its extension kept. The full path is the header's
  tooltip and accessible name, Copy path's value and the first line of the ⋯ menu.
- **Renamed or copied:** the header shows the new path; the expanded diff starts with "Renamed from
  src/Old/Name.cs" ("Copied from …").
- **Initial expansion:** every section starts expanded while the commit has at most 50 non-record
  files and at most 3 000 changed lines in them (large files left out, they show Load diff);
  otherwise only the first. This is decided when the list is first shown and kept, as the owner's
  toggles are, while the tab or screen lives, for the uncommitted files and a conflict of each
  Specification apart. When the one file that started expanded leaves the list, the first one is
  expanded in its place.
- **SpecFlow records group:** the grouped-list header band with "SpecFlow records" and its count. It
  starts closed, and open only when the commit changed nothing else (a quiet line then says "Only
  SpecFlow records changed."). Its files are never read while it is closed.

## One row of a file

A file is drawn by one component wherever files are listed: the header of its diff, Jump to file, the
lists of the [Branch page](specification-repository.md) and the files of a merge. The row has the status
letter, the path and `+N −M` where the counts are known.

- **The path** follows [path shortening](#the-list-of-file-diffs). Under a folder heading the row has the
  name alone.
- **Height:** 32 px on one line. On touch 44 px, and 48 px with the folder on a line of its own above
  the name. The header of a diff keeps its own height.
- **What it does** depends on the place: a diff's header opens and closes the diff, any other row goes to
  the file. A row that opens a screen over the page ends with a chevron on touch.
- **State:** a list can put a state of the file at the end of the row, as a merge does ("To resolve",
  "Reviewed"). In Jump to file the state is the icon alone, after the counts, with its words as the name and
  the tooltip.

Choosing a file goes to it among the others of its set, as [Jump to file](#jump-to-file) does, and never
hides them.

## Jump to file

- The **files pill** opens it. In a pane from 640 px with a fine pointer a popover anchored to the
  pill's end and kept over the viewer, its list scrolling inside; below 640 px or with a coarse
  pointer, and on a phone, a bottom sheet. The pill's tooltip names the keyboard moves.
- The bottom sheet is titled "Changed files" ("Zmienione pliki") with "6 files · +183 −8" ("6
  plików · +183 −8") under the title; rows at 44 px.
- **In a merge** the line also says how far the review is ("38 files · +114 −38 · Reviewed: 12 of 38"); the
  popover has that alone, under the search. Each row ends with the state of its file.
- **Find a file** when the commit has more than 8 files: a case-insensitive substring of the full
  path and of a rename's old path. It is focused on open with a fine pointer only. No match shows
  "No files match “{query}”" with **Clear search**. The counts never change with the search.
- Rows are grouped by folder in the list's order (status letter, file name, `+N −M`); the records
  follow under "SpecFlow records N", listed even while their group is closed. The file at the top of
  the viewer is marked as current.
- **Choosing a file** closes the picker, opens the records group when needed, expands the file,
  scrolls its header under the toolbar (on a phone, fully visible below the floating row; the first
  file leaves the list at its beginning, with the heading in sight, and so does one that is seen whole from
  there in a list too short to scroll it up; the last files stop where the page ends, and come up as the
  diffs around them are read, until the reader moves), reads its patch first and moves focus to the header, which
  shows the selected-row surface for a moment. Up and Down move through rows, Home and End go to the
  first and the last (in the search field they stay with its text), Enter chooses, Esc closes and
  returns focus to the button. Only the rows near the visible part are mounted; the search and the
  keys cover all of them, and each row says its place among the rows it shows.

## Diff presentation

- **Unified** always; **Split** only from 1 100 px of viewer width (at 1440 that means Full width).
  Split gives each side its own gutter and a vertical divider; a side without a line has no tint.
- **Gutter:** numbers in the secondary content colour, as wide as the file's largest line number.
  From 640 px unified has old and new number columns; below it one column (the new number, the old
  one for removed rows). A `+`/`−` marker column always shows, so colour never stands alone.
- **Colours:** CodeView's mono font and syntax colours; added and removed rows tinted from the
  status tokens, changed words stronger. The code surface is opaque under Glass.
- **Hunk headers:** one code-line-high row ("@@ -28,7 +28,9 @@" and Git's function context), muted,
  never wrapped: cut with an ellipsis. Hidden context cannot be expanded; patches carry Git's default
  three lines of context.
- **Wrap off:** a line never breaks; the diff scrolls sideways.
- **Wrap on:** a line breaks at whitespace or after `.`, `(`, `,`, `/` or `::`, never inside a name
  (`options.UseOutbox(` breaks after the dot or the parenthesis). Only a run longer than the whole
  line also breaks between camelCase words or after `-` or `_`, and anywhere only as a last resort.
  Continuation lines have no number, keep the row's tint and hang at the line's indentation plus
  2 ch. The break opportunities are never part of copied text.

## Large files and Load diff

- A file over **2 000 changed lines** (from the manifest) shows "This diff is large: 4 210 lines
  changed." with **Load diff** instead of its diff, and nothing is read before the press.
- A file whose patch is over **256 KiB** answers as too large in its batch and shows "This diff is
  larger than 262.1 kB." with **Load diff**.
- **Load diff** reads that file alone, in full, up to a hard cap of **16 MiB**. Past it the file
  says "This diff is too large to show here (more than 16.8 MB)." with no action. The read stops at
  the limit, so the size is the limit and always said as "more than". Sizes are shown in decimal
  units (kB, MB), so the binary caps read 262.1 kB and 16.8 MB.
- A loaded file stays loaded while the tab or screen lives.

## States

The identity keeps its place in every state.

**Commit states** replace the list, in one layout (the pane's empty state: icon, title, one line,
Retry only where it can help). The toolbar is not shown and the identity shows the sha alone.

| State                        | Shows                                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Manifest loading             | the toolbar row (a phone: the identity) with a skeleton for the counts, the files pill disabled; five skeleton file headers |
| Commit not in the repository | "This commit is not in the repository", the sha "is not in this checkout any more, for example after a rewrite"; no Retry   |
| Repository unavailable       | "The repository cannot be read right now" and why (Git off, checkout unavailable, Git timed out, other); **Retry**          |
| Not allowed                  | "You cannot view these changes": viewing repository files needs access to the project's files                               |
| Empty commit                 | "No files changed": the commit records the step without changing any file                                                   |

A range has the same states in its own words: "These changes are not in the repository" when the
Runtime refuses the range (no Retry; the range is not in this checkout any more, for example after
a rewrite of a branch; opening the comparison again pins the current commits), and "No files
changed" with "No file differs between `<base>` and `<head>`" when the two commits have the same
files. With nothing uncommitted the viewer says "No uncommitted files" and points to a commit or
the changes of the whole branch; one uncommitted file that is gone says that it was committed or
its changes undone.

**File states** are one muted line in place of the diff:

| State                                        | Shows                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Patch loading                                | skeleton lines in the gutter band at the height the diff is expected to take (at most one viewport)     |
| Patch failed                                 | "The diff of this file could not be loaded." and **Retry**                                              |
| Patch missing                                | "The diff of this file is not available."                                                               |
| Changed after the list was read              | "This file changed after the list was read." and **Refresh** (uncommitted files only)                   |
| Large, larger than 256 KiB, more than 16 MiB | as in [Large files and Load diff](#large-files-and-load-diff)                                           |
| Hidden file                                  | "Hidden file.": a sensitive or `.nevoignore`d path on either side; no counts, never read                |
| The same as in the last commit               | "This file is the same as in the last commit." (a merge's files only)                                   |
| Binary                                       | "Binary file, no text diff." with the sizes when known ("12 kB → 14 kB")                                |
| Renamed or copied, content the same          | "Renamed from src/Old/Name.cs, no content changes." ("Copied from …")                                   |
| Mode only                                    | "Only the file mode changed: 100644 → 100755."                                                          |
| Not opened, a repository inside              | "The diff of this file is not available.", "This is another Git repository. …" (uncommitted files only) |
| Submodule, symbolic link                     | "Submodule commit changed: a1b2c3d → e4f5a6b.", "Symbolic link target changed: …"                       |
| Empty file, no content change                | "Empty file, no content.", "No content changes."                                                        |

Files without a text diff (binary, a symbolic link's or a submodule's own change, a rename or a
mode change without content changes) are answered from the manifest and never read. A type change
(a file that became a symbolic link or a submodule, or back) is read like a text change: its diff
shows the removed lines and then the new target or commit, as one hunk.

A hidden file is one whose path, or previous path of a rename or copy, the Session file viewer
refuses: the built-in sensitive file rules (`.env`, keys, `secrets.json`, `.nevo/local`, …) and
the `.nevoignore` of the checkout root. The Runtime lists it with its paths and status alone and
answers a patch request for either of its paths as it answers a path the commit does not change.

## Loading

The manifest comes first: the identity's counts and every file header come from it, and nothing
waits for patches. Patches load progressively, in three priorities:

1. **Explicit:** a file expanded by the owner, Jump to file, Load diff or Retry reads at once.
2. **Viewport:** an expanded file within one viewport above or below the viewport reads when it gets
   there.
3. **Background:** the remaining expanded files are read in list order, one chunk of up to 15 files
   at a time, the next chunk chosen only after the previous one settled. An explicit read always
   leaves ahead of the next chunk, and a new set of expanded files is taken up without restarting.

Reads asked for within 20 ms join one request of up to 15 files. Collapsed files, the files of the
closed records group, large files before Load diff and files without a text diff are never read.

- **Only the files near the viewport are mounted.** Whatever the number of files, the list holds
  the cards within one viewport above and below what is shown (up to about three while scrolling),
  and one empty element stands for each run of the others at their height, so the scroll bar and the
  list's length are those of the whole list. A card that was mounted keeps its measured height for
  the same layout (mode, Wrap, width); another one counts with the height it is expected to take.
  The cards for a scroll position are mounted before that scroll is painted: the reader never sees
  an empty stretch. Within a mounted card the diff renders once it comes within one viewport and
  goes once it is more than three away; its patch stays cached, and rendered again in the same
  layout it gets back its sideways scroll.
- **What the reader uses stays mounted.** A card that holds the focus or a part of the selection
  stays, with the card before and after it, however far the list scrolls, so Tab goes on from it.
  Jump to file and Alt+↓ / Alt+↑ reach any file, mounted or not.
- **Search is Jump to file's**, over every file of the manifest. The browser's own find (Ctrl+F)
  finds only the mounted headers and the rendered diffs, and Select all selects only those. A
  screen reader's navigation by headings reaches only the mounted file headers too: Alt+↓ / Alt+↑
  and Jump to file reach every file.
- **Cache identity:** a patch is kept per repository, local diff settings (the manifest's read
  key), commit and path (a full read apart from a batched one), so two Specifications of one
  repository share a commit's patches and two repositories never do; a range is keyed by both of
  its commits (`<base>..<head>`), and an uncommitted file by its content, status and modes. A manifest is kept per Specification and commit (or range) and is read again each time the viewer opens, the cached one shown
  meanwhile: changed local diff settings give it a new read key, whose patches are read again;
  under the same key the cached patches stay. What the list read stays cached while it is open, its card
  mounted or not, and for five minutes after it closes.
- **Reads nobody waits for are cancelled:** when the viewer closes or shows another source, its
  requests on their way are aborted and those not sent yet are dropped, unless another viewer waits
  for one of their files. A file so cancelled is unread, not failed. Scrolling past a file does not
  cancel its read, a Load diff included.
- **Retry:** a server or network failure is retried once, a refusal (4xx) never. After that the file
  is read again only when it is asked for (Retry, expanding it, choosing it in Jump to file), on
  Refresh and when the viewer opens again; scrolling back to it shows the same failure.
- **Scroll anchoring:** what the reader looks at stays in place while files above the list's top
  (under the toolbar, or on a phone the floating row) change height (a skeleton replaced by its
  diff, a far diff rendered), in every browser alike: a file brought under the toolbar stays there
  while the files before it load. The viewer's own correction replaces the browser's scroll
  anchoring on the list. A file across that top is followed by the line the reader last scrolled
  to: a change above that line moves the list with it, a change below it does not. A skeleton line
  replaced by its diff cannot be followed; that file is then not corrected for. Expand all, Collapse
  all, Wrap lines, Split view and a new width keep the file at that top there in the same way.

## Keyboard and accessibility

- The files are a list named "Files", the SpecFlow records a list of their own; each item is named by
  its file and says its place in the whole list ("12 of 1 200"), mounted neighbours or not. A header
  is a heading holding the disclosure button. A collapsed file's body is not in the tab order.
- **Alt+↓ / Alt+↑** move focus to the next or previous file header (scrolled under the toolbar)
  while focus is in the viewer outside a text field; Jump to file's tooltip names them.
- An expanded diff whose lines overflow is a focusable scroll region named "Diff of <path>", so the
  arrow keys scroll it sideways.
- The focus ring follows keyboard use only. Errors are passive notes, without a live region. Back
  returns focus to the View changes that opened the viewer.

## Where it is implemented

The viewer is the `features/git/changes/` capability of `@nevo/specflow-ui`, its renderer
(`@git-diff-view/react` with lowlight) included under `features/git/changes/diff/`. The renderer is
not in `shared/`: only this feature renders diffs, and code moves to `shared/` when a second feature
needs it ([code organization](../../../engineering/shared/code-organization.md)). The window of
mounted rows is `shared/windowed-list/` (`useListWindow` for cards of any height, `WindowedRows` for
rows of a known height with headings); it knows nothing of changes. The View
changes action is the viewer's (`features/git/changes/ViewChangesAction.tsx`); the entry points are
the workflow's, under `features/tasks/`, the commit history's, under
`features/git/branch-update/`, and the Branch page's, under `features/git/repository/`.

Open items (more sources, hidden context, known limitations) are in the
[Changes viewer idea note](../../../ideas/specflow-ui/changes-viewer.md).
