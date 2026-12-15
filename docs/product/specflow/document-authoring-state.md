---
id: product.specflow.document-authoring-state
type: product
title: Explicit document authoring state
status: current
scope: specflow
areas: [ui, workflow]
tags: [documents, authoring, draft, ready]
summary: >-
  Owner-approved advisory Draft/Ready declarations, creation defaults, sticky saved-content
  semantics, discreet tree glyph and compact document metadata dropdown.
read_when:
  - changing document authoring state or its presentation
related:
  - architecture.runtime.document-manifest-and-registry
  - product.specflow.ui.documents-tree
  - product.specflow.ui.documents-editor-mode
---

# Explicit document authoring state

Owner decisions for #232, accepted through #255 and the 2026-12-03 implementation instruction.

Draft means the author considers the document in progress. Ready is an explicit author declaration
about saved content, not review, completeness, workflow approval or a Git commit. Authorized humans
and agents may explicitly change it; editing alone is no declaration. New registered Specification
text starts Draft; existing absent declarations remain **Not specified / Nie określono**. Tasks,
unclassified files, images and binaries are outside this capability. A text preview such as JSON
may permit authoring changes without permitting content editing.

The state is sticky: saving modified Ready content keeps Ready. External edits and returning to
initial bytes also retain it. Only explicitly selecting Draft retracts Ready. The feature adds
no hard Save, workflow, admission or Specification Close gate.

## First scan and discovery

The tree answers which file to open. Filename has priority: no permanent state text column.
Draft alone uses the neutral document-with-pencil glyph in the existing icon slot, at the same
size, contrast and position as ordinary document glyphs. A tooltip on hover/focus and accessible
row description identify **Draft — author declaration: in progress**. This glyph MUST NOT indicate
unsaved content or an active editing session. Ready and absence deliberately add no cue: an
unmarked file does not imply Ready. Initial-content dots and actual workflow warnings retain
their distinct meanings. The file ellipsis remains for file operations.

Opening the file reveals the full state beside its type in one compact, left-aligned metadata
row with a small gap. Reader and editor use the same layout on desktop and mobile. Do not use
space-between alignment or a visible Author state label. The selector uses the existing compact
ghost Button with its chevron and, for Draft, the same document-with-pencil glyph as the tree.
The trigger has no standing fill or visible border; existing hover, focus and open surface states
communicate interaction. The type uses its own catalogue/format icon and name without a visible
Type prefix, at the same label typography. There is no enclosing card, toolbar or capsule.
Touch hit areas use the existing shared target-size recipe.
Where the existing header shows a type icon, it remains a type icon rather than a status cue.
Type remains explicit in metadata and the tree tooltip. The state value opens the existing small
Menu radio group directly, with **Draft**, **Ready** and the checked current value. The compact
menu aligns to the trigger start edge, with the existing collision handling when space is limited.
The menu has the same compact width in reader and editor, including with unsaved changes.
It contains no explanatory note, heading or saved-content tooltip.
No separate Change button, dialog, badge or extra colour. Unknown legacy state is not a third
selectable option. Selecting the current value is a no-op; Escape/outside dismissal changes nothing.

The existing document header/tab dirty indicator communicates unsaved content, with its
localized accessible name and tooltip. Do not repeat it as a separate line above the editor.
Changing authoring state never saves,
discards or marks the editor buffer saved. Save retains its existing primary header position.

## Refusals and recovery

Show loading/unavailable state truthfully; never substitute Draft/Ready. Read-only and permission
refusals preserve readable state and explain the unavailable action. A stale content or metadata
revision refuses the declaration, preserves the editor buffer and requires inspection and a fresh
explicit choice. An unknown outcome retains the exact request and operation ID, blocks another
declaration, and reconciles that same operation rather than starting a competing request.
Recovery remains available in the tree after closing one or all tabs, and in the mobile document
view even for unsupported document kinds. Switching tabs cannot transfer an error or mutation to a different file. Existing tree/metadata
surfaces refresh from authoritative results; there is no second persisted UI state cache.

No new state filter, bulk action, history view or automatic agent completion policy is included.

## Deployment compatibility

The owner accepted the registry format extension on 2026-12-05. Update Engine, Runtime and CLI
together. Current readers accept older manifests without rewriting them. Older Engine versions
reject manifests containing `authoring`, including documents that receive Draft automatically on
creation. Rolling back after such writes requires separate handling; no compatibility or migration
subsystem is part of this feature.
