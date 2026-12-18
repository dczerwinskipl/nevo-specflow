---
id: design-system.implementation.react.component-tree-and-scrolling
type: engineering
title: Tree panes and scrolling regions
status: current
scope: nevo-ui
read_when:
  - implementing or reviewing tree recipes, shared document-tree panes, docked search, empty search results and scrolling-region semantics
  - adding a scroll container to a Secondary screen, or registering it with (or opting it out of) the workspace scroll memory
summary: >-
  Component contracts for tree recipes, shared document-tree panes, docked search, empty search results, scrolling-region semantics and the scroll memory registration of Secondary scroll containers.
related:
  - design-system.implementation.react.component-guidelines
  - design-system.implementation.react.component-authoring-contract
  - design-system.principles.system-boundary
---

# Tree panes and scrolling regions

General component ownership, accessibility and authoring rules remain in
[React component guidelines](component-guidelines.md). This document owns the component patterns below.

## Tree

Nevo UI has no generic `TreeView` component. A product that renders a hierarchy (for example a
document tree) keeps its data, expansion state, actions, ARIA and ordering, and takes the compact
row geometry from `treeRecipes` (`Nevo UI/Foundations/TreeGuide`). The tree has no guide lines:
hierarchy is carried by one small indent step and the chevron + folder icon + name alignment.
In SpecFlow UI the document trees (the Documents explorer, the documentation reader) render through
one product composition, `src/shared/document-tree` (`TreeLevel`, `TreeFolderRow`,
`TreeDocumentRow`, `TreeSearchField`, `useRovingTree`, and the pane parts of [Tree pane](#tree-pane)). The screens differ only in the row slots:
`menu` (row actions), `editor` (inline rename or create entry), `state` (trailing state label, with
an attention form), `details` and `spokenDetail` (tooltip lines and the text read with the name),
`glyph` (the document's icon), `wrap` (a wrapping instead of a single-line name), and the focus
wiring (`buttonRef`, `focus`). `flat` (a top level without folders) and `lead` (the document that
leads its level above the folders) are structural rules of the tree, not per-screen geometry: any
tree that has that structure gets the same geometry. The screen root provides the `TooltipProvider`.

| Export                                             | Apply to                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `treeRootClassName`                                | the top-level list (no indent)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `treeBranchClassName`                              | the container of an expanded folder's children (indents by `--spacing-tree-indent`, one glyph slot)                                                                                                                                                                                                                                                                                                                                                                                   |
| `treeNodeClassName`                                | each node (row + optional nested branch or hint)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `treeRowClassName`                                 | the row line of a node (item + sibling trailing action); names the `tree-row` group and container                                                                                                                                                                                                                                                                                                                                                                                     |
| `treeItemClassName`                                | the interactive folder row (`button`): one compact control height, hover, `aria-current` selection, global focus ring, disabled, block-axis hit area                                                                                                                                                                                                                                                                                                                                  |
| `treeLeafItemClassName`                            | the interactive leaf item: no glyph slot, its icon aligns with the sibling folders' icons                                                                                                                                                                                                                                                                                                                                                                                             |
| `treeStaticItemClassName`                          | a row item that opens nothing (a `div`, not a disabled button): the item's line, gap and padding without hover, selection or hit area                                                                                                                                                                                                                                                                                                                                                 |
| `treeGlyphSlotClassName`                           | the disclosure chevron slot of folders (leaves do not render it)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `treeItemLabelClassName`                           | the name; wraps long names                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `treeItemLabelTruncateClassName`                   | the name on one line with an ellipsis (keep the full name reachable elsewhere, for example a tooltip shown only when clipped)                                                                                                                                                                                                                                                                                                                                                         |
| `treeRowActionClassName`                           | the trailing action trigger of a row (`IconButton size="sm"`, sibling of the item): revealed on hover, focus-within, open menu and the selected row on fine pointers, always visible on touch; its slot is always laid out, so the label never reflows                                                                                                                                                                                                                                |
| `treeRequiredLabelClassName`, `...MarkerClassName` | a quiet muted "Required" text inside the item before the row action; below `@3xs` row width the text is visually hidden and the workflow icon stands in. It never reorders rows and never selects one                                                                                                                                                                                                                                                                                 |
| `treeStateLabelClassName`, `treeAttention...`      | a trailing state label that never hides (the name truncates instead): muted by default for a standing fact ("Required", "Always first"), `treeSecondaryStateLabelClassName` for a relation to the work at hand ("needed to finish this step"), the attention forms tone the label and the leading glyph (`treeAttentionGlyphClassName`), or, when only the label is in attention (a gate that refuses the action now), the label carries its own `triangle-alert`; never colour alone |
| `treeHintClassName`                                | a quiet inline hint under an opened empty folder (muted, aligned to the folder name column by `--spacing-tree-name-offset`, no icon, not focusable, not a tree item); the product removes it when the folder gets content                                                                                                                                                                                                                                                             |

The product's shared document-state renderer also supports an adaptive disclosure within the
existing `state` contract. Its control is a sibling of the file-opening control and file-actions
menu, never a button nested inside another button. Below `28rem` of the named `tree-row` container
it shows the state's glyph; at or above that width it shows a concise label. This mode preserves
the file-name budget in narrow panels even on wide screens. Keyboard, pointer and touch open the
same full explanation independently of file operations. It uses existing state tones and compact
row geometry with the shared touch-target treatment; the product state policy supplies the meaning,
glyph, summary and explanation. Existing non-disclosure state labels retain their current behavior.

A neutral content marker may decorate the existing document glyph within the file-opening control.
It preserves the type/format icon and glyph-slot geometry and adds no separate button, hit target
or Tab stop. The product policy supplies its meaning; the opened document provides a visible
explanation so touch users do not depend on a tooltip. Workflow disclosures and file-action menus
remain independent of this decoration.

Geometry tokens are derived, not hand-tuned: `--spacing-tree-row-height` is one compact control
height (`--spacing-control-height-compact`); `--spacing-tree-gap` spaces glyph, icon and name;
`--spacing-tree-indent` is one `icon-md` glyph slot, so the third level keeps most of the width;
`--spacing-tree-leaf-offset` = `icon-md` + one gap, used by leaves so their icon aligns with sibling
folder icons; `--spacing-tree-line-inset` is the item's block padding that centres one `icon-md` line
in the row, so glyph, icon and the first line of a wrapping name (`treeItemLabelClassName`) share a
centre.

Target size follows the hit-area policy: the visual row stays compact on every pointer and the item
expands its hit area on the block axis (`hitAreaBlockClassName`), the row action through
`IconButton`'s own hit area (24px, 44px on coarse pointers). On coarse pointers neighbouring hit areas
overlap by a few pixels and the later DOM sibling wins; never grow the row to the touch size.

Ordering is a product concern but follows the explorer convention: folders before files, then
case-insensitive, numeric-aware, locale-aware alphabetical order within each group at every level,
including the root. Importance (for example a workflow-required document) is a quiet marker on the row
and must never promote the row. Selection (`aria-current`) means the opened item only: no row is
selected when nothing is open, and during loading the row of the new target is selected, never a
previous or default one. Products must not add local opacity, outline or selected classes to tree
rows; use `aria-current` for the open document instead of `aria-pressed`.

## Tree pane

The Primary tree pane of Documents (a Specification's files) and of Documentation (the reader) are
two areas of one product (owner, 2026-11-15). They keep their own functions (file filter by name
and type versus hybrid search with proposals; `DocumentsExplorer` and `DocsTreePane` stay separate,
and so do their filtering and search logic), but take one geometry, one search container and one
empty search result from `src/shared/document-tree`. Do not restyle these parts per screen.

**Pane layout (`TreePaneLayout.tsx`).** Both product panes use the shared `TreePane`: a fixed,
transparent header followed by one DS `ScrollArea`. The header contains `TreeSearchBar` and, in
Documentation, the workspace picker and optional Session back link above it. Search is outside
the list viewport, not a sticky overlay inside it. Rows cannot pass behind the field. The native
scrollbar and edge indicators belong to the list, without another frame, surface or nested scroller.

**Pane blocks (`treePane.ts`).** Context blocks use `treePaneContentClassName` (`py-2`, `gap-3`);
each carries its own 8 px inline inset (`treePaneBlockClassName`), while text blocks use
`treePaneTextClassName` (16 px). The list content uses `treeBlockClassName` (`gap-1`) and an 8 px
bottom inset. Documents' Close refusals, read-only line and expected types scroll before its tree
messages. Documentation's fallback, skipped-file disclosure and unavailable-corpus messages also
scroll before the tree or results; expanding diagnostics must not consume the fixed search area.
A part that renders nothing costs no gap; a hidden live region (`sr-only`) is out of the flow.

**Text column.** Two inline edges, measured from the pane's inner edge: the search field's border at
12 px, and the text column at 16 px, where the rows' content (the icon of a document, a flat name),
the tree's notes, the status lines, the result titles and the empty result start.

**Search container (`TreeSearchBar`).** The field row of both panes: `TreeSearchField` (`flex-1`)
plus an optional trailing control (the Documents type filter), `role="search"`, and the same
12 px inset above, below and beside the field (`p-3`). There is no divider, shadow or additional
overlay. Its 36 px control and two 12 px insets make a 60 px row.

Both Documents and Documentation keep the same transparent search row above the viewport.
It has no background, divider, shadow, sentinel, scroll timeline or observer, and scrolling does
not change its treatment. Balanced insets keep the field clear of the panel's rounded top corners.
Native focus scrolling reveals rows within the list's own bounds. There is no sticky overlap or
search-height scroll margin to compensate; returning focus to search preserves the list position.

**Empty search result (`TreeSearchEmpty`).** One variant for a search or filter that leaves nothing
in a tree pane: `EmptyState variant="inline"`, no icon, its text on the text column (block inset
plus the empty state's own `px-2`), a `body-md` medium title, a `body-sm` secondary description and
one `Button variant="secondary" size="sm"` that removes what hides the rows. Texts and the action
stay per screen (Documents: "No matching files", "Change the search or the filters.", Clear
filters; Documentation: "No matching documents", its hint or the proposals line, Clear search). The
bordered `default` and the `pane` variants stay for empty areas (for example the document area),
not for search results.

**Message hierarchy of the tree block.** A tree block can show its primary content and several
messages at once (in Documents: the empty result, "The filters hide 1 missing file.", "1 entry in
the folder could not be read." and "Only the first entries are listed."). Each message is a
status, an attention note or a quiet note; with the primary content they always come in this order:

1. **Status** of the search or filter, right under the search bar: the count and Clear filters
   (Documents), the count, the proposals checkbox and the search's lines (Documentation). Quiet
   (`body-sm`, muted or secondary), no icon.
2. **Attention notes**, before the primary: what the list hides or could not show that the reader
   may need to act on. `InlineNote tone="attention"` (attention icon, secondary text) on the text
   column. In Documents: the filters hide a missing file (a missing file is itself an attention
   row), then the entries the Runtime could not read (a read failure; not a Close refusal, so it
   stays out of the Close Alert). They come before the list so a long list never hides them, and
   they stay in the same place whether the result is a list or empty.
3. **Primary**: the list, the results, or the empty result in their place (`TreeSearchEmpty`, whose
   `body-md` title outweighs every note).
4. **Quiet notes**, after the primary: a known limit that needs no action, `InlineNote` (`info`
   tone, muted icon) on the text column. In Documents: the listing limit, where the list is cut.

Pane-level blocks (Close refusals as an attention `Alert`, the read-only line, expected types,
skipped documents, the reader's picker notices) keep their places in the pane stack above the tree
block; a filter never hides them. A screen does not add a fourth tone or its own note styling.

Measured in Storybook (CSS px at 390 with a coarse pointer; the 1440 values are the same):

| Element             | Documents                                                 | Documentation                                |
| ------------------- | --------------------------------------------------------- | -------------------------------------------- |
| Search bar          | `TreeSearchBar`, 60 high, field border at 12, fixed       | `TreeSearchBar`, 60 high, field at 12, fixed |
| Empty search result | `TreeSearchEmpty`, 100 high, title at 16                  | `TreeSearchEmpty`, 100 high, title at 16     |
| Notes               | attention and quiet `InlineNote`, icon on the text column | status lines on the text column              |

The standalone `Link` layout box (44 px on coarse pointers, see [Target size](component-guidelines.md#target-size)) is
unchanged: a proposal to shrink it to its content height was deferred by the owner (2026-11-15),
and the Documents body back link belongs to the navigation work, not to this rule.

## Scrolling regions

Every scrolling region uses the DS `ScrollArea` (thin scrollbar, edge indicators); never hide scrollbars and
do not nest scrollers. A native scroller that cannot be a `ScrollArea` (for example one whose element the
product measures and pins itself) adds the `scrollbar-subtle` class so it gets the same scrollbar instead of
the platform default. `DrawerBody` is a `ScrollArea` (padding on its content wrapper; the viewport is one
keyboard-focusable Tab stop so content without focusable children stays scrollable). A list that already
contains focusable items (for example a navigation `nav`) wraps its list in `ScrollArea` with
`className="min-h-0 flex-1"` and `tabIndex={-1}` and no `aria-label`, so it adds no Tab stop and no extra
`region` landmark. The AppShell drawer renders the product navigation directly in `DrawerContent` (no `DrawerBody`), so the
product navigation list is the single scroller in both the persistent aside and the drawer.

### Scroll memory registration

A split Secondary tab panel remembers scroll offsets (see
[Secondary navigation, "Root tabs lifecycle"](secondary-navigation.md#root-tabs-lifecycle)), but only
of the scroll containers a screen registers. Nothing scans the DOM: an unregistered container is not
remembered and opens at the top.

- **Main scroller.** `AppWorkspaceBody` registers its scroller as `body` while it owns the scroll
  (`scrollMemoryId` changes the id, `false` opts it out). A screen without `AppWorkspaceBody`
  registers its `ScrollArea` with `scrollMemoryId="<id>"`, or a native scroller with
  `useWorkspaceScrollMemory(elementOrRef, '<id>')`.
- **Nested scrollers** (a file list beside the text, a guidance column, a code block with a height
  cap) are remembered only when they register an id of their own. Otherwise they declare
  `scrollMemoryId={false}`, `useWorkspaceScrollMemory(..., false)` or spread `scrollMemoryOptOut`.
- **Ids** are chosen by the screen and stay stable across remounts; the panel key (tab id and stack
  entry) already separates tabs and entries. A duplicate id in one panel warns in development and
  the last registration wins.
- **Own panel only.** The panel element carries its registry's identity
  (`scrollMemoryPanelAttributes(registry)`). A container registers only when the nearest marked panel
  around it is that registry's own panel. A container in a portal, or one laid out in another panel
  nested inside or around it, is not registered and gets no attribute.
- **Screens that restore their own position** (a reading position, an editor anchor, an entry-based
  history position) opt the container out, so it is never restored twice. A screen that restores it
  only on some mounts (a list brought to a focused entry, a file opened at a line) registers with
  `{ restore: false }` or opts out on those mounts.
- **Once per id.** Only the first registration of an id with ready content in a panel mount
  restores; a later one under the same id (another view of the screen, such as source versus
  rendered, or a re-registration) opens where it is and only records. One view's offset never jumps
  into another. A restore torn down while it still waits for content (new readiness, a StrictMode
  remount) is taken over by the next registration of the id.
- **Readiness.** The restore follows the content: it is applied as soon as the registered container
  can hold the offset, watching the container and its children grow (`ResizeObserver`). Content that
  arrives in pieces declares `ready: false` (`scrollMemoryReady` on `ScrollArea` and
  `AppWorkspaceBody`) until it is complete. A wheel, touch, key or pointer press in the panel cancels
  every waiting restore. A 10 s limit is only a safety net for content that stays shorter than before.
- **Coverage.** Stories of Secondary screens call `expectScrollMemoryCoverage(panel)` from
  `@nevo/ui/testing` once the screen shows overflowing content (`secondaryScrollMemoryPanel()` finds
  the panel): every vertical scroller with overflowing content must be registered or opted out. This
  test-only scan is the prevention for a forgotten registration; ESLint keeps `@nevo/ui/testing` out
  of production code.
  `SecondaryScrollMemory.contract.stories.tsx` is the reference.
